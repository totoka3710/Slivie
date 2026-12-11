import { easeOutCubic } from '@shared/math/easing';
import {
  ChartKind,
  ChartObject,
  DEFAULT_CHART_PALETTE,
} from '@shared/schema/project';

export interface BoxPlotStats {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  whiskerLow: number;
  whiskerHigh: number;
  outliers: number[];
}

export const CHART_KIND_META: Array<{ id: ChartKind; label: string }> = [
  { id: 'bar_vertical', label: '縦棒グラフ (Vertical Bar)' },
  { id: 'bar_horizontal', label: '横棒グラフ (Horizontal Bar)' },
  { id: 'bar_stacked', label: '積み上げ棒 (Stacked Bar)' },
  { id: 'bar_stacked_100', label: '100%積み上げ棒 (100% Stacked)' },
  { id: 'line', label: '折れ線グラフ (Line)' },
  { id: 'pie', label: '円グラフ (Pie)' },
  { id: 'band', label: '帯グラフ (100% Band)' },
  { id: 'boxplot', label: '箱ひげ図 (Box Plot)' },
  { id: 'scatter', label: '散布図 (Scatter)' },
];

// ============================================================================
// Excel TSV / RFC-4180 CSV Table Parser & Serializer
// ============================================================================

function parseCellValue(raw: string, isHeaderRow: boolean, colIdx: number): string | number {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (isHeaderRow) return trimmed;
  // Parse formatted numbers (strip thousands commas, preserve category strings like "Q1" or "2026 Q1")
  const cleaned = trimmed.replace(/,/g, '');
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(cleaned)) {
    const num = Number(cleaned);
    if (Number.isFinite(num)) {
      return num;
    }
  }
  // Keep string label (especially col 0 categories)
  return colIdx >= 0 ? trimmed : trimmed;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"' && cur.length === 0) {
        inQuotes = true;
      } else if (ch === delimiter) {
        cells.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
  }
  cells.push(cur);
  return cells;
}

/**
 * Parses clipboard text pasted from Excel (TSV) or CSV into a rectangular 2D table
 * of strings and numbers. Automatically detects tab vs comma delimiter.
 */
export function parseTabularText(raw: string): Array<Array<string | number>> {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const rawLines = normalized.split('\n').filter((l) => l.trim().length > 0);
  if (rawLines.length === 0) return [];

  // Prefer tab if any line contains a tab (Excel default copy format)
  const hasTabs = rawLines.some((l) => l.includes('\t'));
  const delimiter = hasTabs ? '\t' : ',';

  const parsedRows = rawLines.map((line, rowIdx) =>
    splitCsvLine(line, delimiter).map((cell, colIdx) =>
      parseCellValue(cell, rowIdx === 0, colIdx),
    ),
  );

  const maxCols = Math.max(1, ...parsedRows.map((r) => r.length));
  return parsedRows.map((row) => {
    const padded = [...row];
    while (padded.length < maxCols) padded.push('');
    return padded;
  });
}

export function serializeTableToTsv(
  tableData: Array<Array<string | number>>,
): string {
  return tableData.map((row) => row.map((c) => String(c ?? '')).join('\t')).join('\n');
}

export function serializeTableToCsv(
  tableData: Array<Array<string | number>>,
): string {
  return tableData
    .map((row) =>
      row
        .map((c) => {
          const s = String(c ?? '');
          if (s.includes(',') || s.includes('"') || s.includes('\n')) {
            return `"${s.replace(/"/g, '""')}"`;
          }
          return s;
        })
        .join(','),
    )
    .join('\n');
}

// ============================================================================
// Statistics & Per-Element Staggered Animation Math
// ============================================================================

function quantileSorted(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
}

/**
 * Computes exact Tukey Box Plot summary statistics (min, Q1, median, Q3, max,
 * 1.5*IQR whiskers, and outliers) from an array of numeric observations.
 */
export function computeBoxPlotStats(values: number[]): BoxPlotStats | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;

  const min = clean[0];
  const max = clean[clean.length - 1];
  const q1 = quantileSorted(clean, 0.25);
  const median = quantileSorted(clean, 0.5);
  const q3 = quantileSorted(clean, 0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;

  let whiskerLow = q1;
  let whiskerHigh = q3;
  const outliers: number[] = [];

  for (const v of clean) {
    if (v < lowFence || v > highFence) {
      outliers.push(v);
    } else {
      if (v < whiskerLow) whiskerLow = v;
      if (v > whiskerHigh) whiskerHigh = v;
    }
  }
  if (outliers.length === clean.length) {
    whiskerLow = min;
    whiskerHigh = max;
  }

  return { min, q1, median, q3, max, whiskerLow, whiskerHigh, outliers };
}

/**
 * Evaluates staggered individual element progress u_i in [0, 1] for chart animations.
 */
export function computeChartElementProgress(
  elementIndex: number,
  totalElements: number,
  revealProgress: number,
  elementStagger: number,
): number {
  const globalP = Math.max(0, Math.min(1, revealProgress));
  if (globalP >= 1 - 1e-5) return 1;
  if (globalP <= 1e-5) return 0;

  const stagger = Math.max(0, Math.min(0.9, elementStagger));
  const denom = Math.max(1, totalElements - 1);
  const start = totalElements > 1 ? (elementIndex / denom) * stagger : 0;
  const span = Math.max(0.06, 1 - stagger);
  const localU = Math.max(0, Math.min(1, (globalP - start) / span));
  return easeOutCubic(localU);
}

// ============================================================================
// Parsed Chart Dataset & Cache Key
// ============================================================================

function toFiniteNumber(cell: string | number | undefined): number {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : 0;
  if (typeof cell === 'string') {
    const n = Number(cell.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

interface ParsedChartTable {
  categories: string[];
  seriesNames: string[];
  values: number[][]; // values[rowIdx][seriesIdx]
}

function extractCategorySeriesTable(
  tableData: Array<Array<string | number>>,
): ParsedChartTable {
  if (tableData.length < 2 || (tableData[0]?.length ?? 0) < 2) {
    return {
      categories: ['A', 'B'],
      seriesNames: ['Series 1'],
      values: [[10], [20]],
    };
  }
  const header = tableData[0];
  const seriesCount = Math.max(1, header.length - 1);
  const seriesNames = Array.from({ length: seriesCount }, (_, s) =>
    String(header[s + 1] ?? `Series ${s + 1}`),
  );
  const dataRows = tableData.slice(1);
  const categories = dataRows.map((r, i) => String(r[0] ?? `Row ${i + 1}`));
  const values = dataRows.map((r) =>
    Array.from({ length: seriesCount }, (_, s) => toFiniteNumber(r[s + 1])),
  );
  return { categories, seriesNames, values };
}

function getColor(palette: string[], index: number): string {
  const p = palette.length > 0 ? palette : DEFAULT_CHART_PALETTE;
  return p[((index % p.length) + p.length) % p.length];
}

function formatAxisTick(v: number, isPercent = false): string {
  if (isPercent) return `${Math.round(v)}%`;
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (Math.abs(v - Math.round(v)) < 1e-4) return String(Math.round(v));
  return v.toFixed(1);
}

export function buildChartCacheKey(
  obj: ChartObject,
  qualityScale: number,
): string {
  return [
    Math.round(obj.transform.width),
    Math.round(obj.transform.height),
    qualityScale.toFixed(2),
    obj.chartType,
    obj.title ?? '',
    obj.textColor ?? '#f1f5f9',
    obj.showLegend ? 1 : 0,
    obj.showGrid ? 1 : 0,
    obj.showValues ? 1 : 0,
    obj.revealProgress.toFixed(4),
    obj.elementStagger.toFixed(3),
    obj.revealStyle,
    obj.palette.join(','),
    JSON.stringify(obj.tableData),
  ].join('|');
}

// ============================================================================
// High-DPI Vector Chart Canvas2D Renderer (All 9 Specification Chart Types)
// ============================================================================

export function renderChartObjectToCanvas(
  obj: ChartObject,
  qualityScale: number,
): HTMLCanvasElement | null {
  const w = Math.max(64, obj.transform.width);
  const h = Math.max(64, obj.transform.height);
  const dpr = Math.min(2.0, Math.max(0.5, qualityScale * 1.25));
  const scale = Math.min(dpr, 2048 / Math.max(w, h));
  const texW = Math.max(32, Math.round(w * scale));
  const texH = Math.max(32, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const textColor = obj.textColor ?? '#f1f5f9';
  const mutedColor = 'rgba(148, 163, 184, 0.85)';
  const gridColor = 'rgba(148, 163, 184, 0.22)';
  const axisColor = 'rgba(148, 163, 184, 0.55)';
  const parsed = extractCategorySeriesTable(obj.tableData);

  ctx.save();
  ctx.scale(texW / w, texH / h);

  // Title
  const padX = 28;
  let topCursor = 24;
  if (obj.title && obj.title.trim().length > 0) {
    ctx.fillStyle = textColor;
    ctx.font = '700 20px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(obj.title.trim(), padX, topCursor);
    topCursor += 30;
  }

  // Legend
  const legendItems =
    obj.chartType === 'pie' ? parsed.categories : parsed.seriesNames;
  if (obj.showLegend && legendItems.length > 0) {
    ctx.font = '600 12.5px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    let lx = padX;
    const ly = topCursor + 8;
    for (let i = 0; i < legendItems.length; i++) {
      const label = legendItems[i];
      const itemW = 18 + ctx.measureText(label).width + 16;
      if (lx + itemW > w - padX && lx > padX) break;
      ctx.fillStyle = getColor(obj.palette, i);
      ctx.beginPath();
      ctx.roundRect(lx, ly - 5, 11, 11, 3);
      ctx.fill();
      ctx.fillStyle = textColor;
      ctx.fillText(label, lx + 16, ly + 0.5);
      lx += itemW;
    }
    topCursor += 26;
  }

  const plotLeft =
    obj.chartType === 'bar_horizontal' || obj.chartType === 'band'
      ? Math.min(130, w * 0.22)
      : obj.chartType === 'pie'
        ? padX
        : 64;
  const plotRight = w - padX;
  const plotTop = topCursor + 10;
  const plotBottom = obj.chartType === 'pie' ? h - 24 : h - 46;
  const plotW = Math.max(20, plotRight - plotLeft);
  const plotH = Math.max(20, plotBottom - plotTop);

  const reveal = Math.max(0, Math.min(1, obj.revealProgress));
  const stagger = obj.elementStagger;
  const style = obj.revealStyle;

  const drawVerticalGridAndYAxis = (
    minVal: number,
    maxVal: number,
    isPercent = false,
  ): void => {
    const ticks = 5;
    ctx.font = '500 11.5px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= ticks; i++) {
      const frac = i / ticks;
      const y = plotBottom - frac * plotH;
      const val = minVal + (maxVal - minVal) * frac;
      if (obj.showGrid && i > 0) {
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(plotLeft, y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
      }
      ctx.fillStyle = mutedColor;
      ctx.fillText(formatAxisTick(val, isPercent), plotLeft - 8, y);
    }
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(plotLeft, plotTop);
    ctx.lineTo(plotLeft, plotBottom);
    ctx.lineTo(plotRight, plotBottom);
    ctx.stroke();
  };

  const drawHorizontalGridAndXAxis = (
    minVal: number,
    maxVal: number,
    isPercent = false,
  ): void => {
    const ticks = 5;
    ctx.font = '500 11.5px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= ticks; i++) {
      const frac = i / ticks;
      const x = plotLeft + frac * plotW;
      const val = minVal + (maxVal - minVal) * frac;
      if (obj.showGrid && i > 0) {
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, plotTop);
        ctx.lineTo(x, plotBottom);
        ctx.stroke();
      }
      ctx.fillStyle = mutedColor;
      ctx.fillText(formatAxisTick(val, isPercent), x, plotBottom + 8);
    }
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(plotLeft, plotTop);
    ctx.lineTo(plotLeft, plotBottom);
    ctx.lineTo(plotRight, plotBottom);
    ctx.stroke();
  };

  const drawAnimatedRect = (
    x: number,
    y: number,
    rw: number,
    rh: number,
    color: string,
    u: number,
    direction: 'up' | 'right',
    radius = 4,
  ): void => {
    if (u <= 0.002 || rw <= 0.2 || rh <= 0.2) return;
    ctx.save();
    let dx = x;
    let dy = y;
    let dw = rw;
    let dh = rh;
    if (style === 'fade') {
      ctx.globalAlpha = u;
    } else if (style === 'sweep') {
      ctx.globalAlpha = Math.min(1, u * 1.4);
      if (direction === 'up') {
        dh = rh * u;
        dy = y + (rh - dh);
      } else {
        dw = rw * u;
      }
    } else {
      // 'grow'
      if (direction === 'up') {
        dh = rh * u;
        dy = y + (rh - dh);
      } else {
        dw = rw * u;
      }
    }
    ctx.fillStyle = color;
    const r = Math.min(radius, dw * 0.5, dh * 0.5);
    ctx.beginPath();
    ctx.roundRect(dx, dy, dw, dh, r);
    ctx.fill();
    ctx.restore();
  };

  // ==========================================================================
  // Dispatch across ALL 9 Specification Chart Types
  // ==========================================================================

  if (obj.chartType === 'bar_vertical') {
    const catCount = parsed.categories.length;
    const serCount = parsed.seriesNames.length;
    const flatMax = Math.max(
      1,
      ...parsed.values.flatMap((r) => r.map((v) => Math.max(0, v))),
    );
    const maxY = flatMax * 1.12;
    drawVerticalGridAndYAxis(0, maxY, false);

    const groupW = plotW / Math.max(1, catCount);
    const innerPad = groupW * 0.14;
    const barGap = 4;
    const barW = Math.max(
      4,
      (groupW - innerPad * 2 - barGap * (serCount - 1)) / Math.max(1, serCount),
    );
    const totalEls = catCount * serCount;

    for (let c = 0; c < catCount; c++) {
      const gx = plotLeft + c * groupW;
      for (let s = 0; s < serCount; s++) {
        const val = Math.max(0, parsed.values[c][s]);
        const bh = (val / maxY) * plotH;
        const bx = gx + innerPad + s * (barW + barGap);
        const by = plotBottom - bh;
        const idx = c * serCount + s;
        const u = computeChartElementProgress(idx, totalEls, reveal, stagger);
        drawAnimatedRect(bx, by, barW, bh, getColor(obj.palette, s), u, 'up');

        if (obj.showValues && u > 0.7) {
          ctx.fillStyle = textColor;
          ctx.font = '600 10.5px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(String(val), bx + barW * 0.5, by - 3);
        }
      }

      ctx.fillStyle = mutedColor;
      ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(parsed.categories[c], gx + groupW * 0.5, plotBottom + 10);
    }
  } else if (obj.chartType === 'bar_horizontal') {
    const catCount = parsed.categories.length;
    const serCount = parsed.seriesNames.length;
    const flatMax = Math.max(
      1,
      ...parsed.values.flatMap((r) => r.map((v) => Math.max(0, v))),
    );
    const maxX = flatMax * 1.12;
    drawHorizontalGridAndXAxis(0, maxX, false);

    const groupH = plotH / Math.max(1, catCount);
    const innerPad = groupH * 0.15;
    const barGap = 3;
    const barH = Math.max(
      4,
      (groupH - innerPad * 2 - barGap * (serCount - 1)) / Math.max(1, serCount),
    );
    const totalEls = catCount * serCount;

    for (let c = 0; c < catCount; c++) {
      const gy = plotTop + c * groupH;
      for (let s = 0; s < serCount; s++) {
        const val = Math.max(0, parsed.values[c][s]);
        const bw = (val / maxX) * plotW;
        const by = gy + innerPad + s * (barH + barGap);
        const idx = c * serCount + s;
        const u = computeChartElementProgress(idx, totalEls, reveal, stagger);
        drawAnimatedRect(
          plotLeft,
          by,
          bw,
          barH,
          getColor(obj.palette, s),
          u,
          'right',
        );
      }
      ctx.fillStyle = mutedColor;
      ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(parsed.categories[c], plotLeft - 10, gy + groupH * 0.5);
    }
  } else if (
    obj.chartType === 'bar_stacked' ||
    obj.chartType === 'bar_stacked_100'
  ) {
    const is100 = obj.chartType === 'bar_stacked_100';
    const catCount = parsed.categories.length;
    const serCount = parsed.seriesNames.length;
    const rowSums = parsed.values.map((r) =>
      r.reduce((acc, v) => acc + Math.max(0, v), 0),
    );
    const maxY = is100 ? 100 : Math.max(1, ...rowSums) * 1.12;
    drawVerticalGridAndYAxis(0, maxY, is100);

    const slotW = plotW / Math.max(1, catCount);
    const barW = Math.max(10, slotW * 0.58);
    const totalEls = catCount * serCount;

    for (let c = 0; c < catCount; c++) {
      const bx = plotLeft + c * slotW + (slotW - barW) * 0.5;
      const sum = Math.max(1e-6, rowSums[c]);
      let accY = plotBottom;

      for (let s = 0; s < serCount; s++) {
        const raw = Math.max(0, parsed.values[c][s]);
        const normVal = is100 ? (raw / sum) * 100 : raw;
        const segH = (normVal / maxY) * plotH;
        const segY = accY - segH;
        const idx = c * serCount + s;
        const u = computeChartElementProgress(idx, totalEls, reveal, stagger);
        drawAnimatedRect(
          bx,
          segY,
          barW,
          segH,
          getColor(obj.palette, s),
          u,
          'up',
          s === serCount - 1 ? 5 : 1,
        );
        accY -= segH;
      }

      ctx.fillStyle = mutedColor;
      ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(
        parsed.categories[c],
        plotLeft + (c + 0.5) * slotW,
        plotBottom + 10,
      );
    }
  } else if (obj.chartType === 'line') {
    const catCount = parsed.categories.length;
    const serCount = parsed.seriesNames.length;
    const allVals = parsed.values.flat();
    const minV = Math.min(0, ...allVals);
    const maxV = Math.max(1, ...allVals) * 1.12;
    drawVerticalGridAndYAxis(minV, maxV, false);

    const stepX = catCount > 1 ? plotW / (catCount - 1) : plotW;

    for (let s = 0; s < serCount; s++) {
      const color = getColor(obj.palette, s);
      const pts = parsed.values.map((row, c) => {
        const val = row[s];
        const x = catCount > 1 ? plotLeft + c * stepX : plotLeft + plotW * 0.5;
        const y =
          plotBottom - ((val - minV) / Math.max(1e-5, maxV - minV)) * plotH;
        return { x, y, val };
      });

      const serU = computeChartElementProgress(s, serCount, reveal, stagger);
      if (serU > 0.002 && pts.length > 0) {
        ctx.save();
        if (style === 'fade') {
          ctx.globalAlpha = serU;
        } else {
          // Progressive left-to-right clip sweep for line stroke
          ctx.beginPath();
          ctx.rect(
            plotLeft - 10,
            plotTop - 10,
            (plotW + 20) * serU,
            plotH + 20,
          );
          ctx.clip();
        }

        // Subtle gradient wash under curve
        if (pts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, plotBottom);
          for (const pt of pts) ctx.lineTo(pt.x, pt.y);
          ctx.lineTo(pts[pts.length - 1].x, plotBottom);
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.globalAlpha *= 0.14;
          ctx.fill();
          ctx.globalAlpha = style === 'fade' ? serU : 1;
        }

        ctx.strokeStyle = color;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        pts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();

        // Data points
        for (let c = 0; c < pts.length; c++) {
          const pt = pts[c];
          const ptU = computeChartElementProgress(
            s * catCount + c,
            serCount * catCount,
            reveal,
            stagger,
          );
          const rad = style === 'grow' ? 5.5 * ptU : 5.5;
          if (rad > 0.5) {
            ctx.fillStyle = '#0f172a';
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, rad + 1.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, rad, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
    }

    for (let c = 0; c < catCount; c++) {
      const x = catCount > 1 ? plotLeft + c * stepX : plotLeft + plotW * 0.5;
      ctx.fillStyle = mutedColor;
      ctx.font = '500 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(parsed.categories[c], x, plotBottom + 10);
    }
  } else if (obj.chartType === 'pie') {
    const sliceVals = parsed.values.map((r) => Math.max(0, r[0] ?? 0));
    const total = Math.max(
      1e-6,
      sliceVals.reduce((a, b) => a + b, 0),
    );
    const cx = plotLeft + plotW * 0.5;
    const cy = plotTop + plotH * 0.5;
    const maxR = Math.max(24, Math.min(plotW, plotH) * 0.44);

    let startAngle = -Math.PI / 2;
    for (let i = 0; i < sliceVals.length; i++) {
      const frac = sliceVals[i] / total;
      const fullSweep = frac * Math.PI * 2;
      const u = computeChartElementProgress(
        i,
        sliceVals.length,
        reveal,
        stagger,
      );

      if (u > 0.005 && fullSweep > 1e-4) {
        ctx.save();
        let sweep = fullSweep;
        let rad = maxR;
        if (style === 'fade') {
          ctx.globalAlpha = u;
        } else if (style === 'sweep') {
          sweep = fullSweep * u;
        } else {
          // grow: sweep + subtle radial pop
          sweep = fullSweep * u;
          rad = maxR * (0.4 + 0.6 * u);
        }

        ctx.fillStyle = getColor(obj.palette, i);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, rad, startAngle, startAngle + sweep);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(15, 23, 42, 0.7)';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Inline percentage label when slice is large enough
        if (frac >= 0.06 && u > 0.65) {
          const midA = startAngle + sweep * 0.5;
          const lx = cx + Math.cos(midA) * rad * 0.66;
          const ly = cy + Math.sin(midA) * rad * 0.66;
          ctx.fillStyle = '#0b0e14';
          ctx.font = '700 12.5px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${Math.round(frac * 100)}%`, lx, ly);
        }
        ctx.restore();
      }
      startAngle += fullSweep;
    }
  } else if (obj.chartType === 'band') {
    // 帯グラフ (100% horizontal composition bands per row)
    const catCount = parsed.categories.length;
    const serCount = parsed.seriesNames.length;
    drawHorizontalGridAndXAxis(0, 100, true);

    const rowSlotH = plotH / Math.max(1, catCount);
    const bandH = Math.max(18, Math.min(54, rowSlotH * 0.62));
    const totalEls = catCount * serCount;

    for (let c = 0; c < catCount; c++) {
      const by = plotTop + c * rowSlotH + (rowSlotH - bandH) * 0.5;
      const sum = Math.max(
        1e-6,
        parsed.values[c].reduce((a, b) => a + Math.max(0, b), 0),
      );
      let cursorX = plotLeft;

      for (let s = 0; s < serCount; s++) {
        const raw = Math.max(0, parsed.values[c][s]);
        const pct = (raw / sum) * 100;
        const segW = (pct / 100) * plotW;
        const idx = c * serCount + s;
        const u = computeChartElementProgress(idx, totalEls, reveal, stagger);

        drawAnimatedRect(
          cursorX,
          by,
          segW,
          bandH,
          getColor(obj.palette, s),
          u,
          'right',
          s === 0 || s === serCount - 1 ? 4 : 0,
        );

        if (segW >= 34 && u > 0.6) {
          ctx.fillStyle = '#0b0e14';
          ctx.font = '700 11.5px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${Math.round(pct)}%`, cursorX + segW * 0.5, by + bandH * 0.5);
        }
        cursorX += segW;
      }

      ctx.fillStyle = mutedColor;
      ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(parsed.categories[c], plotLeft - 10, by + bandH * 0.5);
    }
  } else if (obj.chartType === 'boxplot') {
    // 箱ひげ図 (Each series column provides observations for its box-and-whisker distribution)
    const serCount = parsed.seriesNames.length;
    const seriesStats: Array<BoxPlotStats | null> = [];
    let globalMin = Infinity;
    let globalMax = -Infinity;

    for (let s = 0; s < serCount; s++) {
      const colVals = parsed.values.map((row) => row[s]);
      const st = computeBoxPlotStats(colVals);
      seriesStats.push(st);
      if (st) {
        globalMin = Math.min(globalMin, st.min);
        globalMax = Math.max(globalMax, st.max);
      }
    }

    if (!Number.isFinite(globalMin) || !Number.isFinite(globalMax)) {
      globalMin = 0;
      globalMax = 100;
    }
    const padSpan = Math.max(1, (globalMax - globalMin) * 0.14);
    const minY = Math.floor(globalMin - padSpan);
    const maxY = Math.ceil(globalMax + padSpan);
    drawVerticalGridAndYAxis(minY, maxY, false);

    const valToY = (v: number): number =>
      plotBottom - ((v - minY) / Math.max(1e-5, maxY - minY)) * plotH;
    const slotW = plotW / Math.max(1, serCount);
    const boxW = Math.max(18, Math.min(72, slotW * 0.48));

    for (let s = 0; s < serCount; s++) {
      const st = seriesStats[s];
      const cx = plotLeft + (s + 0.5) * slotW;
      const color = getColor(obj.palette, s);
      const u = computeChartElementProgress(s, serCount, reveal, stagger);

      if (st && u > 0.005) {
        const yMed = valToY(st.median);
        const lerpMed = (targetY: number): number =>
          style === 'fade' ? targetY : yMed + (targetY - yMed) * u;

        const yQ1 = lerpMed(valToY(st.q1));
        const yQ3 = lerpMed(valToY(st.q3));
        const yLow = lerpMed(valToY(st.whiskerLow));
        const yHigh = lerpMed(valToY(st.whiskerHigh));

        ctx.save();
        if (style === 'fade') ctx.globalAlpha = u;

        // Vertical whisker stem
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx, yHigh);
        ctx.lineTo(cx, yQ3);
        ctx.moveTo(cx, yQ1);
        ctx.lineTo(cx, yLow);
        ctx.stroke();

        // Whisker caps
        const capHalf = boxW * 0.34;
        ctx.beginPath();
        ctx.moveTo(cx - capHalf, yHigh);
        ctx.lineTo(cx + capHalf, yHigh);
        ctx.moveTo(cx - capHalf, yLow);
        ctx.lineTo(cx + capHalf, yLow);
        ctx.stroke();

        // IQR Box (Q1..Q3)
        const boxTop = Math.min(yQ3, yQ1);
        const boxH = Math.max(2, Math.abs(yQ1 - yQ3));
        ctx.fillStyle = color;
        ctx.globalAlpha *= 0.32;
        ctx.beginPath();
        ctx.roundRect(cx - boxW * 0.5, boxTop, boxW, boxH, 4);
        ctx.fill();
        ctx.globalAlpha = style === 'fade' ? u : 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Median line
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx - boxW * 0.5, yMed);
        ctx.lineTo(cx + boxW * 0.5, yMed);
        ctx.stroke();

        // Outliers
        for (const outVal of st.outliers) {
          const oy = lerpMed(valToY(outVal));
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(cx, oy, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        ctx.restore();
      }

      ctx.fillStyle = mutedColor;
      ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(parsed.seriesNames[s], cx, plotBottom + 10);
    }
  } else if (obj.chartType === 'scatter') {
    // 散布図 (Col 0 = numeric X, Cols 1..N = numeric Y series)
    const dataRows = obj.tableData.slice(1);
    const serCount = parsed.seriesNames.length;
    const xs = dataRows.map((r, i) => {
      const n = toFiniteNumber(r[0]);
      return Number.isFinite(n) ? n : i + 1;
    });
    const ys = parsed.values.flat();
    const minX = Math.min(0, ...xs);
    const maxX = Math.max(1, ...xs) * 1.08;
    const minY = Math.min(0, ...ys);
    const maxY = Math.max(1, ...ys) * 1.12;

    drawVerticalGridAndYAxis(minY, maxY, false);
    drawHorizontalGridAndXAxis(minX, maxX, false);

    const totalPts = dataRows.length * serCount;
    for (let s = 0; s < serCount; s++) {
      const color = getColor(obj.palette, s);
      for (let r = 0; r < dataRows.length; r++) {
        const xv = xs[r];
        const yv = parsed.values[r][s];
        const px =
          plotLeft + ((xv - minX) / Math.max(1e-5, maxX - minX)) * plotW;
        const py =
          plotBottom - ((yv - minY) / Math.max(1e-5, maxY - minY)) * plotH;
        const idx = r * serCount + s;
        const u = computeChartElementProgress(idx, totalPts, reveal, stagger);
        if (u <= 0.005) continue;

        ctx.save();
        if (style === 'fade') {
          ctx.globalAlpha = u;
        }
        const radius = style === 'fade' ? 7 : 7 * u;
        // Soft halo
        ctx.fillStyle = color;
        ctx.globalAlpha *= 0.25;
        ctx.beginPath();
        ctx.arc(px, py, radius + 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = style === 'fade' ? u : 0.95;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  ctx.restore();
  return canvas;
}
