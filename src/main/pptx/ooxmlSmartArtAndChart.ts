import {
  BezierPathData,
  ChartKind,
  ChartObject,
  ContainerObject,
  createChartObject,
  createContainerObject,
  createDefaultMaterial,
  createDefaultTransform,
  createId,
  createMathObject,
  createShapeObject,
  createTextObject,
  DEFAULT_CHART_PALETTE,
  FillSpec,
  MathObject,
  SceneObject,
  ShapeObject,
  TextObject,
} from '@shared/schema/project';
import { PptxSmartArtSummary } from '@shared/schema/pptxReport';
import {
  findChild,
  findChildren,
  findDescendant,
  findDescendants,
  getAttr,
  getFloatAttr,
  getIntAttr,
  XmlNode,
} from './ooxmlXml';
import {
  OoxmlColorContext,
  resolveColorFromContainer,
  resolveFillFromSpPrAndStyle,
  resolveOoxmlGeometry,
  resolveStrokeFromSpPrAndStyle,
  resolveThemeFontFamily,
} from './ooxmlThemeAndStyle';

// ============================================================================
// 1. OMML Math (<a14:m> / <m:oMath>) -> Clean LaTeX Converter
// ============================================================================

const UNICODE_MATH_MAP: Array<[RegExp, string]> = [
  [/√\s*(\d+|[a-zA-Z])/g, '\\sqrt{$1}'],
  [/√/g, '\\sqrt{}'],
  [/×/g, ' \\times '],
  [/÷/g, ' \\div '],
  [/±/g, ' \\pm '],
  [/∓/g, ' \\mp '],
  [/≤|≦/g, ' \\le '],
  [/≥|≧/g, ' \\ge '],
  [/≠/g, ' \\ne '],
  [/≈|≒/g, ' \\approx '],
  [/≡/g, ' \\equiv '],
  [/∞/g, '\\infty '],
  [/π/g, '\\pi '],
  [/θ/g, '\\theta '],
  [/α/g, '\\alpha '],
  [/β/g, '\\beta '],
  [/γ/g, '\\gamma '],
  [/δ/g, '\\delta '],
  [/Δ/g, '\\Delta '],
  [/λ/g, '\\lambda '],
  [/μ/g, '\\mu '],
  [/σ/g, '\\sigma '],
  [/Σ/g, '\\Sigma '],
  [/ω/g, '\\omega '],
  [/Ω/g, '\\Omega '],
  [/ϕ|φ/g, '\\phi '],
  [/∂/g, '\\partial '],
  [/∇/g, '\\nabla '],
  [/∈/g, ' \\in '],
  [/∉/g, ' \\notin '],
  [/⊂/g, ' \\subset '],
  [/⊆/g, ' \\subseteq '],
  [/∪/g, ' \\cup '],
  [/∩/g, ' \\cap '],
  [/∀/g, '\\forall '],
  [/∃/g, '\\exists '],
  [/→/g, ' \\to '],
  [/←/g, ' \\leftarrow '],
  [/⇒/g, ' \\Rightarrow '],
  [/⇔/g, ' \\Leftrightarrow '],
  [/⋅|・/g, ' \\cdot '],
  [/°/g, '^{\\circ}'],
];

const KNOWN_MATH_FUNCTIONS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'arcsin',
  'arccos',
  'arctan',
  'sinh',
  'cosh',
  'tanh',
  'log',
  'ln',
  'exp',
  'lim',
  'max',
  'min',
  'sup',
  'inf',
  'det',
  'gcd',
]);

function normalizeMathTextRun(raw: string): string {
  if (!raw) return '';
  let text = raw.replace(/\u00a0/g, ' ');
  for (const [pattern, replacement] of UNICODE_MATH_MAP) {
    text = text.replace(pattern, replacement);
  }
  return text;
}

function escapeDelimiter(ch: string): string {
  if (!ch) return '.';
  if (ch === '{') return '\\{';
  if (ch === '}') return '\\}';
  if (ch === '‖') return '\\|';
  if (ch === '⟨' || ch === '<') return '\\langle ';
  if (ch === '⟩' || ch === '>') return '\\rangle ';
  if (ch === '⌊') return '\\lfloor ';
  if (ch === '⌋') return '\\rfloor ';
  if (ch === '⌈') return '\\lceil ';
  if (ch === '⌉') return '\\rceil ';
  return ch;
}

export function convertOmmlNodeToLatex(node: XmlNode | undefined): string {
  if (!node) return '';

  switch (node.localName) {
    case 'm':
    case 'oMathPara': {
      const oMaths = findChildren(node, 'oMath');
      if (oMaths.length > 1) {
        return `\\begin{aligned}${oMaths.map((m) => convertOmmlNodeToLatex(m)).join(' \\\\ ')}\\end{aligned}`;
      }
      return node.children
        .filter((c) => c.localName !== 'oMathParaPr')
        .map((c) => convertOmmlNodeToLatex(c))
        .join('');
    }

    case 'oMath':
    case 'e':
    case 'num':
    case 'den':
    case 'deg':
    case 'sub':
    case 'sup':
    case 'fName':
    case 'lim':
      return node.children
        .map((c) => convertOmmlNodeToLatex(c))
        .join('')
        .replace(/\\sqrt\{\}\s*(\d+|[a-zA-Z])/g, '\\sqrt{$1}');

    case 'r': {
      const tNodes = findChildren(node, 't');
      const raw = tNodes.map((t) => t.text).join('');
      return normalizeMathTextRun(raw);
    }

    case 't':
      return normalizeMathTextRun(node.text);

    case 'f': {
      const fPr = findChild(node, 'fPr');
      const fType = getAttr(findChild(fPr, 'type'), 'val') ?? 'bar';
      const num = convertOmmlNodeToLatex(findChild(node, 'num'));
      const den = convertOmmlNodeToLatex(findChild(node, 'den'));
      if (fType === 'noBar') {
        return `\\binom{${num}}{${den}}`;
      }
      if (fType === 'lin') {
        return `{${num}}/{${den}}`;
      }
      return `\\frac{${num}}{${den}}`;
    }

    case 'rad': {
      const radPr = findChild(node, 'radPr');
      const degHide = getAttr(findChild(radPr, 'degHide'), 'val');
      const deg = convertOmmlNodeToLatex(findChild(node, 'deg')).trim();
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      if (deg && degHide !== '1' && degHide !== 'true') {
        return `\\sqrt[${deg}]{${expr}}`;
      }
      return `\\sqrt{${expr}}`;
    }

    case 'sSup': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      const sup = convertOmmlNodeToLatex(findChild(node, 'sup'));
      return `{${expr}}^{${sup}}`;
    }

    case 'sSub': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      const sub = convertOmmlNodeToLatex(findChild(node, 'sub'));
      return `{${expr}}_{${sub}}`;
    }

    case 'sSubSup': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      const sub = convertOmmlNodeToLatex(findChild(node, 'sub'));
      const sup = convertOmmlNodeToLatex(findChild(node, 'sup'));
      return `{${expr}}_{${sub}}^{${sup}}`;
    }

    case 'sPre': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      const sub = convertOmmlNodeToLatex(findChild(node, 'sub'));
      const sup = convertOmmlNodeToLatex(findChild(node, 'sup'));
      return `{}_{${sub}}^{${sup}}{${expr}}`;
    }

    case 'd': {
      const dPr = findChild(node, 'dPr');
      const begNode = findChild(dPr, 'begChr');
      const endNode = findChild(dPr, 'endChr');
      const sepNode = findChild(dPr, 'sepChr');
      const beg = begNode ? (getAttr(begNode, 'val') ?? '') : '(';
      const end = endNode ? (getAttr(endNode, 'val') ?? '') : ')';
      const sep = sepNode ? (getAttr(sepNode, 'val') ?? '|') : '|';
      const parts = findChildren(node, 'e').map((e) => convertOmmlNodeToLatex(e));
      return `\\left${escapeDelimiter(beg)}${parts.join(` ${sep} `)}\\right${escapeDelimiter(end)}`;
    }

    case 'nary': {
      const naryPr = findChild(node, 'naryPr');
      const chr = getAttr(findChild(naryPr, 'chr'), 'val') ?? '∫';
      const subHide = getAttr(findChild(naryPr, 'subHide'), 'val');
      const supHide = getAttr(findChild(naryPr, 'supHide'), 'val');
      const sub = convertOmmlNodeToLatex(findChild(node, 'sub')).trim();
      const sup = convertOmmlNodeToLatex(findChild(node, 'sup')).trim();
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));

      let op = '\\int';
      if (chr === '∑') op = '\\sum';
      else if (chr === '∏') op = '\\prod';
      else if (chr === '∬') op = '\\iint';
      else if (chr === '∮') op = '\\oint';
      else if (chr === '⋃') op = '\\bigcup';
      else if (chr === '⋂') op = '\\bigcap';

      let limits = '';
      if (sub && subHide !== '1') limits += `_{${sub}}`;
      if (sup && supHide !== '1') limits += `^{${sup}}`;
      return `${op}${limits} {${expr}}`;
    }

    case 'acc': {
      const accPr = findChild(node, 'accPr');
      const chr = getAttr(findChild(accPr, 'chr'), 'val') ?? '\u0302';
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      if (chr === '\u20d7' || chr === '→') return `\\vec{${expr}}`;
      if (chr === '\u0304' || chr === '¯') return `\\bar{${expr}}`;
      if (chr === '\u0303' || chr === '~') return `\\tilde{${expr}}`;
      if (chr === '\u0307') return `\\dot{${expr}}`;
      if (chr === '\u0308') return `\\ddot{${expr}}`;
      return `\\hat{${expr}}`;
    }

    case 'bar': {
      const barPr = findChild(node, 'barPr');
      const pos = getAttr(findChild(barPr, 'pos'), 'val') ?? 'top';
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      return pos === 'bot' ? `\\underline{${expr}}` : `\\overline{${expr}}`;
    }

    case 'limLow': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e')).trim();
      const lim = convertOmmlNodeToLatex(findChild(node, 'lim')).trim();
      if (expr === 'lim' || expr === '\\lim') {
        return `\\lim_{${lim}}`;
      }
      return `\\underset{${lim}}{${expr}}`;
    }

    case 'limUpp': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e')).trim();
      const lim = convertOmmlNodeToLatex(findChild(node, 'lim')).trim();
      return `\\overset{${lim}}{${expr}}`;
    }

    case 'func': {
      const rawFn = convertOmmlNodeToLatex(findChild(node, 'fName')).trim();
      const cleanFn = rawFn.replace(/^\\/, '');
      const fnLatex = KNOWN_MATH_FUNCTIONS.has(cleanFn) ? `\\${cleanFn}` : rawFn;
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      return `${fnLatex}\\,{${expr}}`;
    }

    case 'eqArr': {
      const rows = findChildren(node, 'e').map((e) => convertOmmlNodeToLatex(e));
      return `\\begin{aligned}${rows.join(' \\\\ ')}\\end{aligned}`;
    }

    case 'box':
    case 'borderBox': {
      const expr = convertOmmlNodeToLatex(findChild(node, 'e'));
      return node.localName === 'borderBox' ? `\\boxed{${expr}}` : expr;
    }

    default: {
      if (node.tag === 'm:m' || (node.prefix === 'm' && node.localName === 'm')) {
        const rows = findChildren(node, 'mr').map((mr) =>
          findChildren(mr, 'e')
            .map((e) => convertOmmlNodeToLatex(e))
            .join(' & '),
        );
        return `\\begin{pmatrix}${rows.join(' \\\\ ')}\\end{pmatrix}`;
      }
      // Ignore property blocks (*Pr)
      if (node.localName.endsWith('Pr')) {
        return '';
      }
      return node.children.map((c) => convertOmmlNodeToLatex(c)).join('');
    }
  }
}

export function extractShapeMathObject(params: {
  txBodyNode: XmlNode | undefined;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rz: number;
  defaultColor: string;
  defaultFontSizePx: number;
  ctx: OoxmlColorContext;
  ptToPx: (pt: number) => number;
}): MathObject | null {
  const {
    txBodyNode,
    name,
    x,
    y,
    width,
    height,
    rz,
    defaultColor,
    defaultFontSizePx,
    ctx,
    ptToPx,
  } = params;
  if (!txBodyNode) return null;

  const oMathNodes = findDescendants(txBodyNode, 'oMathPara');
  const directOMaths =
    oMathNodes.length > 0 ? oMathNodes : findDescendants(txBodyNode, 'oMath');
  if (directOMaths.length === 0) return null;

  // Check if there is substantial non-math prose outside <a14:m>/<m:oMath>
  let nonMathChars = '';
  for (const p of findChildren(txBodyNode, 'p')) {
    for (const child of p.children) {
      if (child.localName === 'r') {
        const t = findChild(child, 't');
        if (t?.text) nonMathChars += t.text.trim();
      }
    }
  }

  const latexLines: string[] = [];
  for (const p of findChildren(txBodyNode, 'p')) {
    const lineParts: string[] = [];
    for (const child of p.children) {
      if (child.localName === 'r') {
        const t = findChild(child, 't')?.text ?? '';
        if (t.trim()) lineParts.push(`\\text{${t.trim()}}`);
      } else if (
        child.localName === 'm' ||
        child.localName === 'oMathPara' ||
        child.localName === 'oMath'
      ) {
        const ltx = convertOmmlNodeToLatex(child).trim();
        if (ltx) lineParts.push(ltx);
      }
    }
    if (lineParts.length > 0) {
      latexLines.push(lineParts.join(' '));
    }
  }

  const finalLatex =
    latexLines.length > 1
      ? `\\begin{aligned}${latexLines.join(' \\\\ ')}\\end{aligned}`
      : (latexLines[0] ?? '');

  if (!finalLatex || nonMathChars.length > 48) {
    return null;
  }

  // Extract font size & color from first math run <a:rPr> if specified
  let fontSize = defaultFontSizePx;
  let color = defaultColor;
  const firstRPr = findDescendant(txBodyNode, 'rPr');
  if (firstRPr) {
    const sz = getIntAttr(firstRPr, 'sz', 0);
    if (sz > 0) {
      fontSize = Math.max(12, Math.round(ptToPx(sz / 100)));
    }
    const solid = findChild(firstRPr, 'solidFill');
    const resolvedCol = resolveColorFromContainer(solid, ctx);
    if (resolvedCol) {
      color = resolvedCol.hex;
    }
  }

  const mathObj = createMathObject({
    name: name || 'Equation',
    latex: finalLatex,
    x,
    y,
    width: Math.max(24, width),
    height: Math.max(24, height),
    fontSize,
    color,
  });
  mathObj.transform.rz = rz;
  mathObj.padding = 4;
  return mathObj;
}

// ============================================================================
// 2. OOXML Chart (ppt/charts/chart*.xml) -> Slivie ChartObject Converter
// ============================================================================

function extractPlainTextFromRich(node: XmlNode | undefined): string {
  if (!node) return '';
  const ts = findDescendants(node, 't');
  if (ts.length > 0) {
    return ts.map((t) => t.text).join('').trim();
  }
  const v = findDescendant(node, 'v');
  return v?.text?.trim() ?? '';
}

function extractCachedStringPoints(container: XmlNode | undefined): string[] {
  if (!container) return [];
  const cache =
    findDescendant(container, 'strCache') ??
    findDescendant(container, 'strLit') ??
    findDescendant(container, 'numCache') ??
    findDescendant(container, 'numLit');
  if (!cache) return [];

  const pts = findChildren(cache, 'pt');
  if (pts.length === 0) return [];
  const maxIdx = pts.reduce(
    (acc, pt, i) => Math.max(acc, getIntAttr(pt, 'idx', i)),
    0,
  );
  const out = new Array<string>(maxIdx + 1).fill('');
  pts.forEach((pt, i) => {
    const idx = getIntAttr(pt, 'idx', i);
    const v = findChild(pt, 'v')?.text ?? '';
    out[idx] = v.trim();
  });
  return out;
}

function extractCachedNumericPoints(container: XmlNode | undefined): number[] {
  if (!container) return [];
  const cache =
    findDescendant(container, 'numCache') ?? findDescendant(container, 'numLit');
  if (!cache) return [];
  const pts = findChildren(cache, 'pt');
  if (pts.length === 0) return [];
  const maxIdx = pts.reduce(
    (acc, pt, i) => Math.max(acc, getIntAttr(pt, 'idx', i)),
    0,
  );
  const out = new Array<number>(maxIdx + 1).fill(0);
  pts.forEach((pt, i) => {
    const idx = getIntAttr(pt, 'idx', i);
    const raw = Number.parseFloat(findChild(pt, 'v')?.text ?? '0');
    out[idx] = Number.isFinite(raw) ? raw : 0;
  });
  return out;
}

export function parseOoxmlChartToSlivieChart(params: {
  chartDoc: XmlNode;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  ctx: OoxmlColorContext;
}): { chart: ChartObject; approximatedFrom?: string } {
  const { chartDoc, name, x, y, width, height, ctx } = params;
  const chartSpace = findChild(chartDoc, 'chartSpace') ?? chartDoc;
  const chartNode = findChild(chartSpace, 'chart');
  const plotArea = findChild(chartNode, 'plotArea');

  let chartType: ChartKind = 'bar_vertical';
  let primaryChartEl: XmlNode | undefined;
  let approximatedFrom: string | undefined;

  if (plotArea) {
    for (const child of plotArea.children) {
      if (child.localName === 'barChart' || child.localName === 'bar3DChart') {
        primaryChartEl = child;
        const barDir = getAttr(findChild(child, 'barDir'), 'val') ?? 'col';
        const grouping =
          getAttr(findChild(child, 'grouping'), 'val') ?? 'clustered';
        if (grouping === 'percentStacked') {
          chartType = barDir === 'bar' ? 'band' : 'bar_stacked_100';
        } else if (grouping === 'stacked') {
          chartType = 'bar_stacked';
        } else {
          chartType = barDir === 'bar' ? 'bar_horizontal' : 'bar_vertical';
        }
        if (child.localName === 'bar3DChart') {
          approximatedFrom = 'c:bar3DChart';
        }
        break;
      }
      if (
        child.localName === 'lineChart' ||
        child.localName === 'line3DChart' ||
        child.localName === 'areaChart' ||
        child.localName === 'area3DChart'
      ) {
        primaryChartEl = child;
        chartType = 'line';
        if (child.localName !== 'lineChart') {
          approximatedFrom = `c:${child.localName}`;
        }
        break;
      }
      if (
        child.localName === 'pieChart' ||
        child.localName === 'pie3DChart' ||
        child.localName === 'doughnutChart'
      ) {
        primaryChartEl = child;
        chartType = 'pie';
        if (child.localName !== 'pieChart') {
          approximatedFrom = `c:${child.localName}`;
        }
        break;
      }
      if (
        child.localName === 'scatterChart' ||
        child.localName === 'bubbleChart'
      ) {
        primaryChartEl = child;
        chartType = 'scatter';
        if (child.localName === 'bubbleChart') {
          approximatedFrom = 'c:bubbleChart';
        }
        break;
      }
      if (child.localName === 'boxWhiskerChart') {
        primaryChartEl = child;
        chartType = 'boxplot';
        break;
      }
      if (child.localName.endsWith('Chart')) {
        primaryChartEl = child;
        chartType = 'bar_vertical';
        approximatedFrom = `c:${child.localName}`;
        break;
      }
    }
  }

  const seriesNodes = findChildren(primaryChartEl, 'ser');
  const palette: string[] = [];
  let categories: string[] = [];
  const seriesNames: string[] = [];
  const seriesValues: number[][] = [];

  if (chartType === 'scatter' && seriesNodes.length > 0) {
    seriesNodes.forEach((ser, sIdx) => {
      const sName =
        extractPlainTextFromRich(findChild(ser, 'tx')) || `Series ${sIdx + 1}`;
      seriesNames.push(sName);
      const xVals = extractCachedNumericPoints(findChild(ser, 'xVal'));
      const yVals = extractCachedNumericPoints(findChild(ser, 'yVal'));
      if (sIdx === 0) {
        categories = xVals.map((v) => String(v));
      }
      seriesValues.push(yVals);

      const spPr = findChild(ser, 'spPr');
      const col = resolveColorFromContainer(findChild(spPr, 'solidFill'), ctx);
      palette.push(
        col?.hex ?? DEFAULT_CHART_PALETTE[sIdx % DEFAULT_CHART_PALETTE.length],
      );
    });
  } else {
    seriesNodes.forEach((ser, sIdx) => {
      const sName =
        extractPlainTextFromRich(findChild(ser, 'tx')) || `Series ${sIdx + 1}`;
      seriesNames.push(sName);

      const cats = extractCachedStringPoints(findChild(ser, 'cat'));
      if (cats.length > categories.length) {
        categories = cats;
      }
      const vals = extractCachedNumericPoints(findChild(ser, 'val'));
      seriesValues.push(vals);

      const spPr = findChild(ser, 'spPr');
      const col = resolveColorFromContainer(findChild(spPr, 'solidFill'), ctx);
      palette.push(
        col?.hex ?? DEFAULT_CHART_PALETTE[sIdx % DEFAULT_CHART_PALETTE.length],
      );
    });
  }

  const rowCount = Math.max(
    categories.length,
    ...seriesValues.map((v) => v.length),
  );

  let tableData: Array<Array<string | number>> = [];
  if (rowCount >= 1 && seriesNames.length >= 1) {
    const header: Array<string | number> = ['Category', ...seriesNames];
    tableData.push(header);
    for (let r = 0; r < rowCount; r++) {
      const catLabel: string | number =
        chartType === 'scatter'
          ? Number.parseFloat(categories[r] ?? String(r + 1)) || r + 1
          : categories[r] || `Item ${r + 1}`;
      const row: Array<string | number> = [catLabel];
      for (let s = 0; s < seriesValues.length; s++) {
        row.push(seriesValues[s][r] ?? 0);
      }
      tableData.push(row);
    }
    if (tableData.length < 2) {
      tableData.push(['Item 1', ...seriesNames.map(() => 0)]);
    }
  } else {
    tableData = [
      ['Category', 'Value'],
      ['A', 50],
      ['B', 50],
    ];
  }

  const titleNode = findChild(chartNode, 'title');
  const titleText = extractPlainTextFromRich(titleNode);
  const hasLegend = Boolean(findChild(chartNode, 'legend'));

  // Text color from chart title or theme opposite of background
  let textColor = '#f1f5f9';
  const titleFill = findDescendant(titleNode, 'solidFill');
  const titleCol = resolveColorFromContainer(titleFill, ctx);
  if (titleCol) {
    textColor = titleCol.hex;
  } else {
    const tx1Key = ctx.clrMap['tx1'] ?? 'dk1';
    textColor = ctx.theme.colors[tx1Key] ?? '#f1f5f9';
  }

  const chartObj = createChartObject({
    name: name || 'Imported Chart',
    chartType,
    tableData,
    x,
    y,
    width: Math.max(60, width),
    height: Math.max(60, height),
    glassEnabled: false,
  });

  chartObj.title = titleText;
  chartObj.showLegend = hasLegend;
  chartObj.textColor = textColor;
  if (palette.length > 0) {
    chartObj.palette = palette;
  }

  // Respect chartSpace spPr background fill (often transparent <a:noFill/> in PowerPoint)
  const chartSpPr = findChild(chartSpace, 'spPr');
  if (chartSpPr) {
    chartObj.material.fill = resolveFillFromSpPrAndStyle(
      chartSpPr,
      undefined,
      ctx,
    );
    chartObj.material.stroke = {
      enabled: false,
      color: '#334155',
      width: 0,
      trimStart: 0,
      trimEnd: 1,
      trimOffset: 0,
    };
  } else {
    chartObj.material.fill = { type: 'none' };
    chartObj.material.stroke.enabled = false;
  }

  return { chart: chartObj, approximatedFrom };
}

// ============================================================================
// 3. SmartArt (ppt/diagrams/) Decomposer -> Individual Editable Slivie Objects
// ============================================================================

export interface ExtractedTypography {
  text: string;
  fontSizePx: number;
  fontWeight: number;
  color: string;
  fontFamily: string;
  textAlign: 'left' | 'center' | 'right';
  paddingPx: number;
}

export function extractTypographyFromTxBody(params: {
  txBody: XmlNode | undefined;
  ctx: OoxmlColorContext;
  ptToPx: (pt: number) => number;
  emuToPx: (emu: number) => number;
  defaultFontSizePt?: number;
  defaultColor?: string;
  defaultAlign?: 'left' | 'center' | 'right';
  styleFontRef?: XmlNode;
}): ExtractedTypography {
  const {
    txBody,
    ctx,
    ptToPx,
    emuToPx,
    defaultFontSizePt = 18,
    defaultColor,
    defaultAlign = 'left',
    styleFontRef,
  } = params;

  const fallbackTxKey = ctx.clrMap['tx1'] ?? 'dk1';
  let resolvedColor =
    defaultColor ?? ctx.theme.colors[fallbackTxKey] ?? '#000000';
  if (!defaultColor && styleFontRef) {
    const refCol = resolveColorFromContainer(styleFontRef, ctx);
    if (refCol) resolvedColor = refCol.hex;
  }

  let fontSizePt = defaultFontSizePt;
  let fontWeight = 400;
  let fontFamily = resolveThemeFontFamily(undefined, ctx.theme);
  let textAlign: 'left' | 'center' | 'right' = defaultAlign;
  let foundExplicitStyle = false;

  const bodyPr = findChild(txBody, 'bodyPr');
  const lIns = getIntAttr(bodyPr, 'lIns', 91440);
  const rIns = getIntAttr(bodyPr, 'rIns', 91440);
  const paddingPx = Math.max(0, Math.min(28, Math.round(emuToPx((lIns + rIns) * 0.5))));

  const paragraphs: string[] = [];

  for (const p of findChildren(txBody, 'p')) {
    const pPr = findChild(p, 'pPr');
    const algn = getAttr(pPr, 'algn');
    if (!foundExplicitStyle && algn) {
      if (algn === 'ctr') textAlign = 'center';
      else if (algn === 'r') textAlign = 'right';
      else if (algn === 'l') textAlign = 'left';
    }

    const buChar = getAttr(findChild(pPr, 'buChar'), 'char');
    const hasAutoNum = Boolean(findChild(pPr, 'buAutoNum'));
    const buNone = Boolean(findChild(pPr, 'buNone'));

    let lineText = '';
    for (const child of p.children) {
      if (child.localName === 'r' || child.localName === 'fld') {
        const rPr = findChild(child, 'rPr');
        const t = findChild(child, 't')?.text ?? '';
        lineText += t;

        if (rPr && t.trim().length > 0 && !foundExplicitStyle) {
          foundExplicitStyle = true;
          const sz = getIntAttr(rPr, 'sz', 0);
          if (sz > 0) fontSizePt = sz / 100;
          const b = getAttr(rPr, 'b');
          if (b === '1' || b === 'true') fontWeight = 700;
          const solid = findChild(rPr, 'solidFill');
          const runCol = resolveColorFromContainer(solid, ctx);
          if (runCol) resolvedColor = runCol.hex;
          const eaFace = getAttr(findChild(rPr, 'ea'), 'typeface');
          const latFace = getAttr(findChild(rPr, 'latin'), 'typeface');
          fontFamily = resolveThemeFontFamily(eaFace ?? latFace, ctx.theme);
        }
      } else if (child.localName === 'br') {
        lineText += '\n';
      } else if (
        child.localName === 'm' ||
        child.localName === 'oMathPara' ||
        child.localName === 'oMath'
      ) {
        lineText += convertOmmlNodeToLatex(child);
      }
    }

    if (!foundExplicitStyle) {
      const defRPr =
        findChild(pPr, 'defRPr') ?? findChild(p, 'endParaRPr');
      if (defRPr) {
        const sz = getIntAttr(defRPr, 'sz', 0);
        if (sz > 0) fontSizePt = sz / 100;
        const b = getAttr(defRPr, 'b');
        if (b === '1' || b === 'true') fontWeight = 700;
        const solid = findChild(defRPr, 'solidFill');
        const defCol = resolveColorFromContainer(solid, ctx);
        if (defCol) resolvedColor = defCol.hex;
      }
    }

    if (lineText.trim().length > 0 && !buNone) {
      if (buChar) {
        lineText = `${buChar} ${lineText}`;
      } else if (hasAutoNum) {
        lineText = `${paragraphs.length + 1}. ${lineText}`;
      }
    }

    paragraphs.push(lineText);
  }

  // Trim trailing empty paragraphs while preserving intentional inner blank lines
  while (paragraphs.length > 1 && paragraphs[paragraphs.length - 1] === '') {
    paragraphs.pop();
  }

  return {
    text: paragraphs.join('\n'),
    fontSizePx: Math.max(10, Math.min(360, Math.round(ptToPx(fontSizePt)))),
    fontWeight,
    color: resolvedColor,
    fontFamily,
    textAlign,
    paddingPx,
  };
}

interface RawDiagramShapeItem {
  name: string;
  xEmu: number;
  yEmu: number;
  cxEmu: number;
  cyEmu: number;
  rotDeg: number;
  flipH: boolean;
  flipV: boolean;
  spPr: XmlNode | undefined;
  style: XmlNode | undefined;
  txBody: XmlNode | undefined;
}

function collectDspShapes(
  spTreeNode: XmlNode,
  offsetX = 0,
  offsetY = 0,
  scaleX = 1,
  scaleY = 1,
  out: RawDiagramShapeItem[] = [],
): RawDiagramShapeItem[] {
  for (const child of spTreeNode.children) {
    if (child.localName === 'sp') {
      const nvSpPr = findChild(child, 'nvSpPr');
      const cNvPr = findChild(nvSpPr, 'cNvPr');
      if (cNvPr?.attrs['hidden'] === '1') continue;
      const name = cNvPr?.attrs['name'] ?? 'SmartArt Node';
      const spPr = findChild(child, 'spPr');
      const xfrm = findChild(spPr, 'xfrm');
      const off = findChild(xfrm, 'off');
      const ext = findChild(xfrm, 'ext');
      if (!off || !ext) continue;

      const cx = getFloatAttr(ext, 'cx', 0) * scaleX;
      const cy = getFloatAttr(ext, 'cy', 0) * scaleY;
      if (cx <= 0 && cy <= 0) continue;

      const x = offsetX + getFloatAttr(off, 'x', 0) * scaleX;
      const y = offsetY + getFloatAttr(off, 'y', 0) * scaleY;
      const rot = getIntAttr(xfrm, 'rot', 0) / 60000;
      const flipH = xfrm?.attrs['flipH'] === '1' || xfrm?.attrs['flipH'] === 'true';
      const flipV = xfrm?.attrs['flipV'] === '1' || xfrm?.attrs['flipV'] === 'true';

      out.push({
        name,
        xEmu: x,
        yEmu: y,
        cxEmu: cx,
        cyEmu: cy,
        rotDeg: rot,
        flipH,
        flipV,
        spPr,
        style: findChild(child, 'style'),
        txBody: findChild(child, 'txBody'),
      });
    } else if (child.localName === 'grpSp') {
      const grpSpPr = findChild(child, 'grpSpPr');
      const xfrm = findChild(grpSpPr, 'xfrm');
      const off = findChild(xfrm, 'off');
      const ext = findChild(xfrm, 'ext');
      const chOff = findChild(xfrm, 'chOff');
      const chExt = findChild(xfrm, 'chExt');

      let nextScaleX = scaleX;
      let nextScaleY = scaleY;
      let nextOffX = offsetX;
      let nextOffY = offsetY;

      if (off && ext && chOff && chExt) {
        const gCx = getFloatAttr(ext, 'cx', 0);
        const gCy = getFloatAttr(ext, 'cy', 0);
        const cCx = getFloatAttr(chExt, 'cx', 0);
        const cCy = getFloatAttr(chExt, 'cy', 0);
        if (gCx > 0 && cCx > 0 && gCy > 0 && cCy > 0) {
          const sx = gCx / cCx;
          const sy = gCy / cCy;
          nextOffX =
            offsetX +
            (getFloatAttr(off, 'x', 0) - getFloatAttr(chOff, 'x', 0) * sx) *
              scaleX;
          nextOffY =
            offsetY +
            (getFloatAttr(off, 'y', 0) - getFloatAttr(chOff, 'y', 0) * sy) *
              scaleY;
          nextScaleX = scaleX * sx;
          nextScaleY = scaleY * sy;
        }
      }
      collectDspShapes(child, nextOffX, nextOffY, nextScaleX, nextScaleY, out);
    }
  }
  return out;
}

function buildPyramidTierPath(
  topHalfRatio: number,
  bottomHalfRatio: number,
): BezierPathData {
  return {
    closed: true,
    vertices: [
      { x: -topHalfRatio, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: topHalfRatio, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: bottomHalfRatio, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: -bottomHalfRatio, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
    ],
  };
}

function buildChevronNodePath(isFirst: boolean): BezierPathData {
  const d = 0.18;
  if (isFirst) {
    return {
      closed: true,
      vertices: [
        { x: -0.5, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: 0.5 - d, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: 0.5, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: 0.5 - d, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
        { x: -0.5, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      ],
    };
  }
  return {
    closed: true,
    vertices: [
      { x: -0.5, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: 0.5 - d, y: -0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: 0.5, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: 0.5 - d, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: -0.5, y: 0.5, inX: 0, inY: 0, outX: 0, outY: 0 },
      { x: -0.5 + d, y: 0, inX: 0, inY: 0, outX: 0, outY: 0 },
    ],
  };
}

function createLineConnectorShape(params: {
  name: string;
  parentId: string;
  parentCenterX: number;
  parentCenterY: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  thickness?: number;
  withArrowHead?: boolean;
}): ShapeObject {
  const {
    name,
    parentId,
    parentCenterX,
    parentCenterY,
    x1,
    y1,
    x2,
    y2,
    color,
    thickness = 4,
    withArrowHead = false,
  } = params;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.max(8, Math.hypot(dx, dy));
  const cx = (x1 + x2) * 0.5 - parentCenterX;
  const cy = (y1 + y2) * 0.5 - parentCenterY;
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

  const shape = createShapeObject({
    name,
    primitive: withArrowHead ? 'arrow' : 'line',
    x: cx,
    y: cy,
    width: withArrowHead ? Math.max(18, len) : len + thickness,
    height: withArrowHead ? Math.max(16, thickness * 4.2) : thickness,
    color,
    glassEnabled: false,
    parentId,
  });
  shape.transform.rz = angleDeg;
  return shape;
}

export function decomposeSmartArtDiagram(params: {
  diagramName: string;
  slideNumber: number;
  timelineTime: number;
  frameXEmu: number;
  frameYEmu: number;
  frameCxEmu: number;
  frameCyEmu: number;
  drawingDoc?: XmlNode;
  dataDoc?: XmlNode;
  layoutDoc?: XmlNode;
  colorsDoc?: XmlNode;
  ctx: OoxmlColorContext;
  emuToPx: (emu: number) => number;
  ptToPx: (pt: number) => number;
}): {
  objects: SceneObject[];
  summary: PptxSmartArtSummary;
} {
  const {
    diagramName,
    slideNumber,
    timelineTime,
    frameXEmu,
    frameYEmu,
    frameCxEmu,
    frameCyEmu,
    drawingDoc,
    dataDoc,
    layoutDoc,
    ctx,
    emuToPx,
    ptToPx,
  } = params;

  const frameLeftPx = emuToPx(frameXEmu);
  const frameTopPx = emuToPx(frameYEmu);
  const frameWidthPx = Math.max(60, emuToPx(frameCxEmu));
  const frameHeightPx = Math.max(60, emuToPx(frameCyEmu));
  const frameCenterX = frameLeftPx + frameWidthPx * 0.5;
  const frameCenterY = frameTopPx + frameHeightPx * 0.5;

  const container: ContainerObject = createContainerObject({
    name: `${diagramName} (SmartArt)`,
    primitive: 'rect',
    x: frameCenterX,
    y: frameCenterY,
    width: frameWidthPx,
    height: frameHeightPx,
    cornerRadius: 0,
    clipContent: false,
    glassEnabled: false,
  });
  container.material.fill = { type: 'none' };
  container.material.stroke.enabled = false;

  const emitted: SceneObject[] = [container];
  let generatedShapeCount = 0;
  let generatedTextCount = 0;
  let generatedConnectorCount = 0;

  // --------------------------------------------------------------------------
  // Mode 1: Pre-laid-out SmartArt shapes from ppt/diagrams/drawing*.xml
  // --------------------------------------------------------------------------
  const dspDrawingRoot = drawingDoc
    ? (findChild(drawingDoc, 'drawing') ?? drawingDoc)
    : undefined;
  const dspSpTree = findChild(dspDrawingRoot, 'spTree');

  if (dspSpTree) {
    const rawItems = collectDspShapes(dspSpTree);
    if (rawItems.length > 0) {
      // Determine whether dsp:spTree coordinates are local [0..frameCx] or slide-absolute [frameX..frameX+frameCx]
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const it of rawItems) {
        minX = Math.min(minX, it.xEmu);
        minY = Math.min(minY, it.yEmu);
        maxX = Math.max(maxX, it.xEmu + it.cxEmu);
        maxY = Math.max(maxY, it.yEmu + it.cyEmu);
      }

      const looksLocal =
        (Math.abs(frameXEmu) > 50000 || Math.abs(frameYEmu) > 50000) &&
        minX >= -frameCxEmu * 0.15 &&
        maxX <= frameCxEmu * 1.25 &&
        minY >= -frameCyEmu * 0.15 &&
        maxY <= frameCyEmu * 1.25 &&
        Math.hypot(minX - frameXEmu, minY - frameYEmu) >
          Math.hypot(minX, minY) + 25000;

      const shiftXEmu = looksLocal ? frameXEmu : 0;
      const shiftYEmu = looksLocal ? frameYEmu : 0;

      for (const item of rawItems) {
        const absLeftPx = emuToPx(item.xEmu + shiftXEmu);
        const absTopPx = emuToPx(item.yEmu + shiftYEmu);
        const wPx = Math.max(4, emuToPx(item.cxEmu));
        const hPx = Math.max(4, emuToPx(item.cyEmu));
        const absCenterX = absLeftPx + wPx * 0.5;
        const absCenterY = absTopPx + hPx * 0.5;
        const relX = absCenterX - frameCenterX;
        const relY = absCenterY - frameCenterY;

        const fill = resolveFillFromSpPrAndStyle(item.spPr, item.style, ctx);
        const stroke = resolveStrokeFromSpPrAndStyle(
          item.spPr,
          item.style,
          ctx,
          emuToPx,
        );
        const geom = resolveOoxmlGeometry({
          spPrNode: item.spPr,
          widthPx: wPx,
          heightPx: hPx,
          widthEmu: item.cxEmu,
          heightEmu: item.cyEmu,
        });

        const typo = extractTypographyFromTxBody({
          txBody: item.txBody,
          ctx,
          ptToPx,
          emuToPx,
          defaultFontSizePt: 16,
          defaultAlign: 'center',
          styleFontRef: findChild(item.style, 'fontRef'),
        });

        const hasVisibleShape = fill.type !== 'none' || stroke.enabled;
        const hasText = typo.text.trim().length > 0;

        if (geom.isLineLike || geom.primitive === 'arrow') {
          if (geom.isLineLike) {
            const x1 = item.flipH ? absLeftPx + wPx : absLeftPx;
            const y1 = item.flipV ? absTopPx + hPx : absTopPx;
            const x2 = item.flipH ? absLeftPx : absLeftPx + wPx;
            const y2 = item.flipV ? absTopPx : absTopPx + hPx;
            const lineCol = stroke.enabled
              ? stroke.color
              : fill.type === 'solid'
                ? fill.color
                : '#64748b';
            const lineObj = createLineConnectorShape({
              name: item.name,
              parentId: container.id,
              parentCenterX: frameCenterX,
              parentCenterY: frameCenterY,
              x1,
              y1,
              x2,
              y2,
              color: lineCol,
              thickness: Math.max(2, stroke.width || 3),
            });
            emitted.push(lineObj);
          } else {
            const arrowShape = createShapeObject({
              name: item.name,
              primitive: 'arrow',
              x: relX,
              y: relY,
              width: wPx,
              height: hPx,
              parentId: container.id,
            });
            arrowShape.transform.rz = item.rotDeg;
            arrowShape.material.fill =
              fill.type !== 'none'
                ? fill
                : { type: 'solid', color: stroke.color || '#64748b', opacity: 1 };
            arrowShape.material.stroke = stroke;
            emitted.push(arrowShape);
          }
          generatedConnectorCount++;
          continue;
        }

        if (hasVisibleShape) {
          const shapeObj: ShapeObject = {
            id: createId('obj'),
            name: item.name,
            type: 'shape',
            primitive: geom.primitive,
            cornerRadius: geom.cornerRadius,
            sides: geom.sides,
            innerRadius: geom.innerRadius,
            ...(geom.bezierPath ? { bezierPath: geom.bezierPath } : {}),
            morphProgress: 0,
            parentId: container.id,
            space: 'world',
            visible: true,
            locked: false,
            clipContent: false,
            render3d: {
              backfaceMode: 'mirror',
              autoFlipCoplanarOrder: true,
            },
            transform: createDefaultTransform({
              x: relX,
              y: relY,
              width: wPx,
              height: hPx,
              rz: item.rotDeg,
            }),
            material: {
              ...createDefaultMaterial('#3b82f6', 1, false),
              fill,
              stroke,
            },
            scriptEffects: [],
          };
          emitted.push(shapeObj);
          generatedShapeCount++;

          if (hasText) {
            const txtObj: TextObject = createTextObject({
              name: `${item.name} Label`,
              content: typo.text,
              x: 0,
              y: 0,
              width: wPx,
              height: hPx,
              fontSize: typo.fontSizePx,
              color: typo.color,
              parentId: shapeObj.id,
            });
            txtObj.fontWeight = typo.fontWeight;
            txtObj.fontFamily = typo.fontFamily;
            txtObj.textAlign = typo.textAlign;
            txtObj.padding = Math.min(16, typo.paddingPx);
            txtObj.cornerRadius = 0;
            txtObj.material.fill = { type: 'none' };
            txtObj.material.stroke.enabled = false;
            emitted.push(txtObj);
            generatedTextCount++;
          }
        } else if (hasText) {
          const txtObj: TextObject = createTextObject({
            name: item.name,
            content: typo.text,
            x: relX,
            y: relY,
            width: wPx,
            height: hPx,
            fontSize: typo.fontSizePx,
            color: typo.color,
            parentId: container.id,
          });
          txtObj.transform.rz = item.rotDeg;
          txtObj.fontWeight = typo.fontWeight;
          txtObj.fontFamily = typo.fontFamily;
          txtObj.textAlign = typo.textAlign;
          txtObj.padding = Math.min(16, typo.paddingPx);
          txtObj.cornerRadius = 0;
          txtObj.material.fill = { type: 'none' };
          txtObj.material.stroke.enabled = false;
          emitted.push(txtObj);
          generatedTextCount++;
        }
      }

      if (emitted.length > 1) {
        return {
          objects: emitted,
          summary: {
            slideNumber,
            timelineTime,
            diagramName,
            sourceMode: 'drawingXml',
            generatedShapeCount,
            generatedTextCount,
            generatedConnectorCount,
          },
        };
      }
    }
  }

  // --------------------------------------------------------------------------
  // Mode 2: Algorithmic Decomposition from ppt/diagrams/data*.xml + layout*.xml
  // --------------------------------------------------------------------------
  const dataRoot = dataDoc
    ? (findChild(dataDoc, 'dataModel') ?? dataDoc)
    : undefined;
  const ptLst = findChild(dataRoot, 'ptLst');
  const cxnLst = findChild(dataRoot, 'cxnLst');

  interface DgmPoint {
    modelId: string;
    ptType: string;
    text: string;
    customFill: FillSpec | null;
    childrenIds: string[];
    parentModelId: string | null;
  }

  const ptMap = new Map<string, DgmPoint>();
  const orderedNodes: DgmPoint[] = [];
  let docModelId: string | null = null;

  for (const pt of findChildren(ptLst, 'pt')) {
    const modelId = getAttr(pt, 'modelId') ?? createId('dgmpt');
    const ptType = getAttr(pt, 'type') ?? 'node';
    if (ptType === 'doc') {
      docModelId = modelId;
    }
    const tNode = findChild(pt, 't');
    const typo = extractTypographyFromTxBody({
      txBody: tNode,
      ctx,
      ptToPx,
      emuToPx,
      defaultFontSizePt: 18,
      defaultAlign: 'center',
    });
    const spPr = findChild(pt, 'spPr');
    const fill = spPr
      ? resolveFillFromSpPrAndStyle(spPr, undefined, ctx)
      : null;

    const entry: DgmPoint = {
      modelId,
      ptType,
      text: typo.text.trim(),
      customFill: fill && fill.type !== 'none' ? fill : null,
      childrenIds: [],
      parentModelId: null,
    };
    ptMap.set(modelId, entry);
    if (ptType === 'node' || ptType === 'asst') {
      orderedNodes.push(entry);
    }
  }

  for (const cxn of findChildren(cxnLst, 'cxn')) {
    const cType = getAttr(cxn, 'type') ?? 'parOf';
    const srcId = getAttr(cxn, 'srcId');
    const destId = getAttr(cxn, 'destId');
    if (cType === 'parOf' && srcId && destId) {
      const parentPt = ptMap.get(srcId);
      const childPt = ptMap.get(destId);
      if (parentPt && childPt && (childPt.ptType === 'node' || childPt.ptType === 'asst')) {
        parentPt.childrenIds.push(destId);
        childPt.parentModelId = srcId;
      }
    }
  }

  // Filter content nodes (prefer non-empty nodes, or all 'node' items if empty placeholders)
  const contentNodes =
    orderedNodes.filter((n) => n.text.length > 0).length > 0
      ? orderedNodes.filter((n) => n.text.length > 0)
      : orderedNodes;

  if (contentNodes.length === 0) {
    contentNodes.push({
      modelId: 'fallback_1',
      ptType: 'node',
      text: diagramName || 'SmartArt',
      customFill: null,
      childrenIds: [],
      parentModelId: null,
    });
  }

  // Determine layout archetype from layoutDoc
  const layoutText = layoutDoc ? JSON.stringify(layoutDoc.attrs) : '';
  const layoutRoot = layoutDoc ? (layoutDoc.children[0] ?? layoutDoc) : undefined;
  const uniqueId = (getAttr(layoutRoot, 'uniqueId') ?? layoutText).toLowerCase();
  const algNodes = findDescendants(layoutDoc, 'alg').map(
    (a) => (getAttr(a, 'type') ?? '').toLowerCase(),
  );

  const hasDeepTree = contentNodes.some(
    (n) =>
      n.parentModelId !== null &&
      n.parentModelId !== docModelId &&
      ptMap.get(n.parentModelId)?.ptType === 'node',
  );

  let archetype: 'cycle' | 'pyramid' | 'hierarchy' | 'matrix' | 'chevron' | 'process' | 'list' =
    'process';
  if (uniqueId.includes('cycle') || uniqueId.includes('radial') || algNodes.includes('cyc')) {
    archetype = 'cycle';
  } else if (uniqueId.includes('pyra') || algNodes.includes('pyra')) {
    archetype = 'pyramid';
  } else if (
    uniqueId.includes('org') ||
    uniqueId.includes('hier') ||
    algNodes.includes('hierchild') ||
    algNodes.includes('hierroot') ||
    hasDeepTree
  ) {
    archetype = 'hierarchy';
  } else if (uniqueId.includes('matrix')) {
    archetype = 'matrix';
  } else if (uniqueId.includes('chevron')) {
    archetype = 'chevron';
  } else if (uniqueId.includes('list') || uniqueId.includes('vlist')) {
    archetype = 'list';
  }

  const accentPalette = [
    ctx.theme.colors['accent1'] ?? '#3b82f6',
    ctx.theme.colors['accent2'] ?? '#f97316',
    ctx.theme.colors['accent3'] ?? '#10b981',
    ctx.theme.colors['accent4'] ?? '#0ea5e9',
    ctx.theme.colors['accent5'] ?? '#8b5cf6',
    ctx.theme.colors['accent6'] ?? '#22c55e',
  ];

  const emitCardWithText = (opts: {
    index: number;
    node: DgmPoint;
    absCenterX: number;
    absCenterY: number;
    w: number;
    h: number;
    primitive?: 'roundedRect' | 'ellipse' | 'custom';
    bezierPath?: BezierPathData;
  }): void => {
    const color = accentPalette[opts.index % accentPalette.length];
    const relX = opts.absCenterX - frameCenterX;
    const relY = opts.absCenterY - frameCenterY;
    const prim = opts.primitive ?? 'roundedRect';

    const shape: ShapeObject = {
      id: createId('obj'),
      name: `${diagramName} Shape ${opts.index + 1}`,
      type: 'shape',
      primitive: prim,
      cornerRadius: prim === 'roundedRect' ? Math.min(20, Math.min(opts.w, opts.h) * 0.18) : 0,
      sides: 6,
      innerRadius: 0.46,
      ...(opts.bezierPath ? { bezierPath: opts.bezierPath } : {}),
      morphProgress: 0,
      parentId: container.id,
      space: 'world',
      visible: true,
      locked: false,
      clipContent: false,
      render3d: {
        backfaceMode: 'mirror',
        autoFlipCoplanarOrder: true,
      },
      transform: createDefaultTransform({
        x: relX,
        y: relY,
        width: Math.max(24, opts.w),
        height: Math.max(24, opts.h),
      }),
      material: {
        ...createDefaultMaterial(color, 1, false),
        fill: opts.node.customFill ?? { type: 'solid', color, opacity: 0.94 },
        stroke: {
          enabled: true,
          color: '#ffffff',
          width: 2,
          trimStart: 0,
          trimEnd: 1,
          trimOffset: 0,
        },
      },
      scriptEffects: [],
    };
    emitted.push(shape);
    generatedShapeCount++;

    if (opts.node.text) {
      const autoFont = Math.max(
        14,
        Math.min(
          36,
          Math.round(Math.min(opts.h * 0.28, (opts.w * 0.85) / Math.max(3, opts.node.text.length * 0.65))),
        ),
      );
      const txt = createTextObject({
        name: `${diagramName} Text ${opts.index + 1}`,
        content: opts.node.text,
        x: 0,
        y: 0,
        width: Math.max(24, opts.w),
        height: Math.max(24, opts.h),
        fontSize: autoFont,
        color: '#ffffff',
        parentId: shape.id,
      });
      txt.textAlign = 'center';
      txt.padding = 10;
      txt.material.fill = { type: 'none' };
      txt.material.stroke.enabled = false;
      emitted.push(txt);
      generatedTextCount++;
    }
  };

  const count = contentNodes.length;

  if (archetype === 'cycle') {
    const radius = Math.min(frameWidthPx, frameHeightPx) * 0.34;
    const nodeW = Math.max(90, Math.min(240, (Math.min(frameWidthPx, frameHeightPx) * 0.78) / Math.max(2, count * 0.6)));
    const nodeH = nodeW * 0.72;
    const centers: Array<{ x: number; y: number }> = [];

    for (let i = 0; i < count; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / count;
      const cx = frameCenterX + Math.cos(ang) * radius;
      const cy = frameCenterY + Math.sin(ang) * radius;
      centers.push({ x: cx, y: cy });
      emitCardWithText({
        index: i,
        node: contentNodes[i],
        absCenterX: cx,
        absCenterY: cy,
        w: nodeW,
        h: nodeH,
        primitive: 'ellipse',
      });
    }

    if (count >= 2) {
      for (let i = 0; i < count; i++) {
        const a = centers[i];
        const b = centers[(i + 1) % count];
        const vx = b.x - a.x;
        const vy = b.y - a.y;
        const dist = Math.max(1, Math.hypot(vx, vy));
        const trim = Math.min(dist * 0.32, nodeW * 0.56);
        const conn = createLineConnectorShape({
          name: `${diagramName} Arrow ${i + 1}`,
          parentId: container.id,
          parentCenterX: frameCenterX,
          parentCenterY: frameCenterY,
          x1: a.x + (vx / dist) * trim,
          y1: a.y + (vy / dist) * trim,
          x2: b.x - (vx / dist) * trim,
          y2: b.y - (vy / dist) * trim,
          color: accentPalette[i % accentPalette.length],
          thickness: 5,
          withArrowHead: true,
        });
        emitted.push(conn);
        generatedConnectorCount++;
      }
    }
  } else if (archetype === 'pyramid') {
    const gap = 8;
    const tierH = Math.max(32, (frameHeightPx - gap * (count - 1)) / count);
    for (let i = 0; i < count; i++) {
      const topRatio = 0.08 + (0.42 * i) / count;
      const botRatio = 0.08 + (0.42 * (i + 1)) / count;
      const cy = frameTopPx + i * (tierH + gap) + tierH * 0.5;
      emitCardWithText({
        index: i,
        node: contentNodes[i],
        absCenterX: frameCenterX,
        absCenterY: cy,
        w: frameWidthPx * 0.92,
        h: tierH,
        primitive: 'custom',
        bezierPath: buildPyramidTierPath(topRatio, botRatio),
      });
    }
  } else if (archetype === 'hierarchy') {
    // Group contentNodes by tree depth
    const depthByModelId = new Map<string, number>();
    const computeDepth = (pt: DgmPoint, seen = new Set<string>()): number => {
      if (depthByModelId.has(pt.modelId)) return depthByModelId.get(pt.modelId)!;
      if (
        !pt.parentModelId ||
        pt.parentModelId === docModelId ||
        seen.has(pt.modelId)
      ) {
        depthByModelId.set(pt.modelId, 0);
        return 0;
      }
      seen.add(pt.modelId);
      const parent = ptMap.get(pt.parentModelId);
      const d = parent && parent.ptType === 'node' ? computeDepth(parent, seen) + 1 : 0;
      depthByModelId.set(pt.modelId, d);
      return d;
    };

    const levels: DgmPoint[][] = [];
    for (const n of contentNodes) {
      const d = computeDepth(n);
      while (levels.length <= d) levels.push([]);
      levels[d].push(n);
    }

    const levelCount = Math.max(1, levels.length);
    const levelSpanY = frameHeightPx / levelCount;
    const posByModelId = new Map<string, { x: number; y: number; h: number }>();
    let runningIdx = 0;

    levels.forEach((lvlNodes, lvl) => {
      const cols = Math.max(1, lvlNodes.length);
      const colSpanX = frameWidthPx / cols;
      const boxW = Math.min(280, colSpanX * 0.82);
      const boxH = Math.min(110, levelSpanY * 0.62);
      const cy = frameTopPx + (lvl + 0.5) * levelSpanY;

      lvlNodes.forEach((n, cIdx) => {
        const cx = frameLeftPx + (cIdx + 0.5) * colSpanX;
        posByModelId.set(n.modelId, { x: cx, y: cy, h: boxH });
        emitCardWithText({
          index: runningIdx++,
          node: n,
          absCenterX: cx,
          absCenterY: cy,
          w: boxW,
          h: boxH,
        });
      });
    });

    for (const n of contentNodes) {
      if (!n.parentModelId) continue;
      const pPos = posByModelId.get(n.parentModelId);
      const cPos = posByModelId.get(n.modelId);
      if (pPos && cPos) {
        const conn = createLineConnectorShape({
          name: `${diagramName} Link`,
          parentId: container.id,
          parentCenterX: frameCenterX,
          parentCenterY: frameCenterY,
          x1: pPos.x,
          y1: pPos.y + pPos.h * 0.5,
          x2: cPos.x,
          y2: cPos.y - cPos.h * 0.5,
          color: '#94a3b8',
          thickness: 4,
        });
        emitted.push(conn);
        generatedConnectorCount++;
      }
    }
  } else if (archetype === 'matrix' || archetype === 'list') {
    const cols = archetype === 'matrix' ? 2 : count > 4 ? 2 : 1;
    const rows = Math.max(1, Math.ceil(count / cols));
    const cellW = frameWidthPx / cols;
    const cellH = frameHeightPx / rows;
    for (let i = 0; i < count; i++) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      emitCardWithText({
        index: i,
        node: contentNodes[i],
        absCenterX: frameLeftPx + (c + 0.5) * cellW,
        absCenterY: frameTopPx + (r + 0.5) * cellH,
        w: cellW * 0.88,
        h: cellH * 0.8,
      });
    }
  } else {
    // Horizontal Process / Chevron sequence with directional arrow connectors
    const gapRatio = archetype === 'chevron' ? 0.04 : 0.16;
    const unitW = frameWidthPx / (count + (count - 1) * gapRatio);
    const gapW = unitW * gapRatio;
    const boxH = Math.min(frameHeightPx * 0.68, 220);

    for (let i = 0; i < count; i++) {
      const cx = frameLeftPx + i * (unitW + gapW) + unitW * 0.5;
      emitCardWithText({
        index: i,
        node: contentNodes[i],
        absCenterX: cx,
        absCenterY: frameCenterY,
        w: unitW,
        h: boxH,
        primitive: archetype === 'chevron' ? 'custom' : 'roundedRect',
        bezierPath:
          archetype === 'chevron' ? buildChevronNodePath(i === 0) : undefined,
      });

      if (i < count - 1 && archetype !== 'chevron') {
        const nextCx = frameLeftPx + (i + 1) * (unitW + gapW) + unitW * 0.5;
        const conn = createLineConnectorShape({
          name: `${diagramName} Step Arrow ${i + 1}`,
          parentId: container.id,
          parentCenterX: frameCenterX,
          parentCenterY: frameCenterY,
          x1: cx + unitW * 0.52,
          y1: frameCenterY,
          x2: nextCx - unitW * 0.52,
          y2: frameCenterY,
          color: accentPalette[i % accentPalette.length],
          thickness: 5,
          withArrowHead: true,
        });
        emitted.push(conn);
        generatedConnectorCount++;
      }
    }
  }

  return {
    objects: emitted,
    summary: {
      slideNumber,
      timelineTime,
      diagramName,
      sourceMode: 'dataModelLayout',
      generatedShapeCount,
      generatedTextCount,
      generatedConnectorCount,
    },
  };
}

// ============================================================================
// 4. OOXML Table (<a:tbl>) -> Positioned Cell Objects under Container
// ============================================================================

export function decomposeOoxmlTable(params: {
  tblNode: XmlNode;
  tableName: string;
  frameXEmu: number;
  frameYEmu: number;
  frameCxEmu: number;
  frameCyEmu: number;
  ctx: OoxmlColorContext;
  emuToPx: (emu: number) => number;
  ptToPx: (pt: number) => number;
}): SceneObject[] {
  const {
    tblNode,
    tableName,
    frameXEmu,
    frameYEmu,
    frameCxEmu,
    frameCyEmu,
    ctx,
    emuToPx,
    ptToPx,
  } = params;

  const leftPx = emuToPx(frameXEmu);
  const topPx = emuToPx(frameYEmu);
  const totalW = Math.max(40, emuToPx(frameCxEmu));
  const totalH = Math.max(40, emuToPx(frameCyEmu));
  const centerX = leftPx + totalW * 0.5;
  const centerY = topPx + totalH * 0.5;

  const container = createContainerObject({
    name: `${tableName} (Table)`,
    primitive: 'rect',
    x: centerX,
    y: centerY,
    width: totalW,
    height: totalH,
    cornerRadius: 0,
    clipContent: false,
    glassEnabled: false,
  });
  container.material.fill = { type: 'none' };
  container.material.stroke.enabled = false;

  const out: SceneObject[] = [container];
  const tblGrid = findChild(tblNode, 'tblGrid');
  const colWidthsPx = findChildren(tblGrid, 'gridCol').map((gc) =>
    Math.max(12, emuToPx(getFloatAttr(gc, 'w', 1000000))),
  );
  const trNodes = findChildren(tblNode, 'tr');
  if (colWidthsPx.length === 0 || trNodes.length === 0) return out;

  let curY = topPx;
  trNodes.forEach((tr, rIdx) => {
    const rowH = Math.max(16, emuToPx(getFloatAttr(tr, 'h', 370840)));
    const tcs = findChildren(tr, 'tc');
    let curX = leftPx;

    tcs.forEach((tc, cIdx) => {
      const colW = colWidthsPx[cIdx] ?? totalW / Math.max(1, tcs.length);
      const hMerge = tc.attrs['hMerge'] === '1' || tc.attrs['hMerge'] === 'true';
      const vMerge = tc.attrs['vMerge'] === '1' || tc.attrs['vMerge'] === 'true';
      if (hMerge || vMerge) {
        curX += colW;
        return;
      }

      const gridSpan = Math.max(1, getIntAttr(tc, 'gridSpan', 1));
      let spanW = 0;
      for (let k = 0; k < gridSpan; k++) {
        spanW += colWidthsPx[cIdx + k] ?? colW;
      }

      const tcPr = findChild(tc, 'tcPr');
      const txBody = findChild(tc, 'txBody');
      const typo = extractTypographyFromTxBody({
        txBody,
        ctx,
        ptToPx,
        emuToPx,
        defaultFontSizePt: 15,
        defaultColor: rIdx === 0 ? '#ffffff' : undefined,
        defaultAlign: 'center',
      });

      let fill = resolveFillFromSpPrAndStyle(tcPr, undefined, ctx);
      if (fill.type === 'none') {
        const accent = ctx.theme.colors['accent1'] ?? '#1e3a8a';
        fill =
          rIdx === 0
            ? { type: 'solid', color: accent, opacity: 0.92 }
            : {
                type: 'solid',
                color: rIdx % 2 === 1 ? '#e2e8f0' : '#f8fafc',
                opacity: 0.92,
              };
      }

      const cellObj = createTextObject({
        name: `${tableName} R${rIdx + 1}C${cIdx + 1}`,
        content: typo.text,
        x: curX + spanW * 0.5 - centerX,
        y: curY + rowH * 0.5 - centerY,
        width: Math.max(12, spanW),
        height: Math.max(12, rowH),
        fontSize: typo.fontSizePx,
        color: typo.color,
        parentId: container.id,
      });
      cellObj.fontWeight = rIdx === 0 ? 700 : typo.fontWeight;
      cellObj.fontFamily = typo.fontFamily;
      cellObj.textAlign = typo.textAlign;
      cellObj.padding = 6;
      cellObj.cornerRadius = 0;
      cellObj.material.fill = fill;
      cellObj.material.stroke = {
        enabled: true,
        color: '#94a3b8',
        width: 1,
        trimStart: 0,
        trimEnd: 1,
        trimOffset: 0,
      };
      out.push(cellObj);
      curX += colW;
    });

    curY += rowH;
  });

  return out;
}
