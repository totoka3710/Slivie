import { Prism } from './prismInit';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-glsl';
import 'prismjs/components/prism-markup';

import { CodeObject } from '@shared/schema/project';
import { parseHighlightLineSpec } from './TextRenderer';

export interface CodeTokenSpan {
  text: string;
  tokenType: string;
}

export interface CodeThemePalette {
  name: string;
  background: string;
  gutterBg: string;
  gutterText: string;
  highlightBand: string;
  highlightAccent: string;
  plain: string;
  comment: string;
  keyword: string;
  string: string;
  number: string;
  function: string;
  operator: string;
  punctuation: string;
  className: string;
  property: string;
  boolean: string;
  builtin: string;
}

export const SUPPORTED_CODE_LANGUAGES: Array<{ id: string; label: string }> = [
  { id: 'typescript', label: 'TypeScript' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'python', label: 'Python' },
  { id: 'rust', label: 'Rust' },
  { id: 'go', label: 'Go' },
  { id: 'cpp', label: 'C++' },
  { id: 'c', label: 'C' },
  { id: 'java', label: 'Java' },
  { id: 'glsl', label: 'GLSL' },
  { id: 'json', label: 'JSON' },
  { id: 'css', label: 'CSS' },
  { id: 'markup', label: 'HTML / XML' },
  { id: 'bash', label: 'Bash / Shell' },
  { id: 'sql', label: 'SQL' },
  { id: 'plaintext', label: 'Plain Text' },
];

export const CODE_THEMES: Record<CodeObject['theme'], CodeThemePalette> = {
  'dark-plus': {
    name: 'VS Code Dark+',
    background: '#1e1e1e',
    gutterBg: 'rgba(255, 255, 255, 0.03)',
    gutterText: '#6e7681',
    highlightBand: 'rgba(56, 189, 248, 0.16)',
    highlightAccent: '#38bdf8',
    plain: '#d4d4d4',
    comment: '#6a9955',
    keyword: '#569cd6',
    string: '#ce9178',
    number: '#b5cea8',
    function: '#dcdcaa',
    operator: '#d4d4d4',
    punctuation: '#9ca3af',
    className: '#4ec9b0',
    property: '#9cdcfe',
    boolean: '#569cd6',
    builtin: '#4ec9b0',
  },
  'github-light': {
    name: 'GitHub Light',
    background: '#f8fafc',
    gutterBg: 'rgba(15, 23, 42, 0.04)',
    gutterText: '#94a3b8',
    highlightBand: 'rgba(2, 132, 199, 0.14)',
    highlightAccent: '#0284c7',
    plain: '#1f2328',
    comment: '#6e7781',
    keyword: '#cf222e',
    string: '#0a3069',
    number: '#0550ae',
    function: '#8250df',
    operator: '#cf222e',
    punctuation: '#57606a',
    className: '#953800',
    property: '#0550ae',
    boolean: '#0550ae',
    builtin: '#953800',
  },
  monokai: {
    name: 'Monokai',
    background: '#272822',
    gutterBg: 'rgba(255, 255, 255, 0.04)',
    gutterText: '#75715e',
    highlightBand: 'rgba(166, 226, 46, 0.16)',
    highlightAccent: '#a6e22e',
    plain: '#f8f8f2',
    comment: '#75715e',
    keyword: '#f92672',
    string: '#e6db74',
    number: '#ae81ff',
    function: '#a6e22e',
    operator: '#f92672',
    punctuation: '#cfcfc2',
    className: '#66d9ef',
    property: '#fd971f',
    boolean: '#ae81ff',
    builtin: '#66d9ef',
  },
  nord: {
    name: 'Nord',
    background: '#2e3440',
    gutterBg: 'rgba(216, 222, 233, 0.04)',
    gutterText: '#616e88',
    highlightBand: 'rgba(136, 192, 208, 0.18)',
    highlightAccent: '#88c0d0',
    plain: '#d8dee9',
    comment: '#616e88',
    keyword: '#81a1c1',
    string: '#a3be8c',
    number: '#b48ead',
    function: '#88c0d0',
    operator: '#81a1c1',
    punctuation: '#eceff4',
    className: '#8fbcbb',
    property: '#d8dee9',
    boolean: '#81a1c1',
    builtin: '#8fbcbb',
  },
  dracula: {
    name: 'Dracula',
    background: '#282a36',
    gutterBg: 'rgba(248, 248, 242, 0.04)',
    gutterText: '#6272a4',
    highlightBand: 'rgba(189, 147, 249, 0.18)',
    highlightAccent: '#bd93f9',
    plain: '#f8f8f2',
    comment: '#6272a4',
    keyword: '#ff79c6',
    string: '#f1fa8c',
    number: '#bd93f9',
    function: '#50fa7b',
    operator: '#ff79c6',
    punctuation: '#f8f8f2',
    className: '#8be9fd',
    property: '#8be9fd',
    boolean: '#bd93f9',
    builtin: '#8be9fd',
  },
};

function resolveTokenColor(
  palette: CodeThemePalette,
  tokenType: string,
): string {
  switch (tokenType) {
    case 'comment':
    case 'prolog':
    case 'doctype':
    case 'cdata':
      return palette.comment;
    case 'keyword':
    case 'atrule':
    case 'important':
    case 'tag':
      return palette.keyword;
    case 'string':
    case 'char':
    case 'attr-value':
    case 'template-string':
    case 'regex':
      return palette.string;
    case 'number':
    case 'constant':
    case 'symbol':
      return palette.number;
    case 'function':
    case 'method':
      return palette.function;
    case 'operator':
    case 'arrow':
      return palette.operator;
    case 'punctuation':
      return palette.punctuation;
    case 'class-name':
    case 'maybe-class-name':
    case 'namespace':
      return palette.className;
    case 'property':
    case 'attr-name':
    case 'variable':
    case 'parameter':
      return palette.property;
    case 'boolean':
      return palette.boolean;
    case 'builtin':
    case 'selector':
      return palette.builtin;
    default:
      return palette.plain;
  }
}

function flattenPrismTokens(
  tokens: Array<string | Prism.Token>,
  inheritedType: string,
  out: CodeTokenSpan[],
): void {
  for (const tok of tokens) {
    if (typeof tok === 'string') {
      out.push({ text: tok, tokenType: inheritedType });
    } else if (Array.isArray(tok.content)) {
      flattenPrismTokens(tok.content, tok.type || inheritedType, out);
    } else if (typeof tok.content === 'string') {
      out.push({ text: tok.content, tokenType: tok.type || inheritedType });
    } else if (tok.content) {
      flattenPrismTokens([tok.content], tok.type || inheritedType, out);
    }
  }
}

/**
 * Synchronously tokenizes source code into line-by-line syntax spans using offline PrismJS grammars.
 */
export function tokenizeCodeLines(
  code: string,
  language: string,
): CodeTokenSpan[][] {
  const normalizedLang = language.toLowerCase().trim();
  const grammar =
    normalizedLang === 'plaintext' || normalizedLang === 'text'
      ? undefined
      : Prism.languages[normalizedLang] ??
        (normalizedLang === 'ts'
          ? Prism.languages.typescript
          : normalizedLang === 'js'
            ? Prism.languages.javascript
            : normalizedLang === 'py'
              ? Prism.languages.python
              : normalizedLang === 'html'
                ? Prism.languages.markup
                : undefined);

  const flat: CodeTokenSpan[] = [];
  if (grammar) {
    const rawTokens = Prism.tokenize(code, grammar);
    flattenPrismTokens(rawTokens, 'plain', flat);
  } else {
    flat.push({ text: code, tokenType: 'plain' });
  }

  const lines: CodeTokenSpan[][] = [[]];
  for (const span of flat) {
    const parts = span.text.split(/\r?\n/);
    parts.forEach((part, idx) => {
      if (idx > 0) {
        lines.push([]);
      }
      if (part.length > 0) {
        lines[lines.length - 1].push({
          text: part,
          tokenType: span.tokenType,
        });
      }
    });
  }

  return lines;
}

export function buildCodeCacheKey(
  obj: CodeObject,
  qualityScale: number,
): string {
  return [
    Math.round(obj.transform.width),
    Math.round(obj.transform.height),
    qualityScale.toFixed(2),
    obj.code,
    obj.language,
    obj.theme,
    obj.showLineNumbers ? 1 : 0,
    obj.fontSize.toFixed(2),
    obj.highlightLines,
    obj.dimOpacity.toFixed(3),
    obj.dimBlur.toFixed(2),
    obj.padding ?? 24,
  ].join('|');
}

/**
 * Renders a CodeObject with offline Prism syntax highlighting, optional line numbers,
 * selectable color theme, and specific-line dimming + blur highlight animation.
 */
export function renderCodeObjectToCanvas(
  obj: CodeObject,
  qualityScale: number,
): HTMLCanvasElement | null {
  const w = Math.max(32, obj.transform.width);
  const h = Math.max(32, obj.transform.height);
  const dpr = Math.min(2.0, Math.max(0.5, qualityScale * 1.25));
  const scale = Math.min(dpr, 2048 / Math.max(w, h));
  const texW = Math.max(16, Math.round(w * scale));
  const texH = Math.max(16, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = texW;
  canvas.height = texH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const palette = CODE_THEMES[obj.theme] ?? CODE_THEMES['dark-plus'];
  const lines = tokenizeCodeLines(obj.code, obj.language);
  const highlighted = parseHighlightLineSpec(obj.highlightLines, lines.length);
  const hasHighlight = highlighted.size > 0;

  const pad = obj.padding ?? 24;
  const fontSize = Math.max(9, obj.fontSize);
  const lineH = fontSize * 1.55;
  const headerBarH = 34;

  ctx.save();
  ctx.scale(texW / w, texH / h);

  // Subtle top code chrome bar (language pill + mac-style minimal dots)
  ctx.fillStyle = palette.gutterBg;
  ctx.fillRect(0, 0, w, headerBarH);
  const dotColors = ['#ef4444', '#f59e0b', '#22c55e'];
  dotColors.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.globalAlpha = 0.78;
    ctx.beginPath();
    ctx.arc(pad + i * 16, headerBarH * 0.5, 4.5, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = palette.gutterText;
  ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `${obj.language.toUpperCase()} · ${palette.name}`,
    w - pad,
    headerBarH * 0.5,
  );

  ctx.font = `500 ${fontSize}px "Cascadia Code", "Fira Code", Consolas, ui-monospace, monospace`;
  ctx.textBaseline = 'middle';

  const digitCols = Math.max(2, String(lines.length).length);
  const gutterW = obj.showLineNumbers
    ? Math.max(36, digitCols * fontSize * 0.68 + 18)
    : 0;
  const codeLeft = pad + gutterW + (obj.showLineNumbers ? 12 : 0);
  const startY = headerBarH + Math.max(14, pad * 0.6) + lineH * 0.5;

  if (obj.showLineNumbers) {
    ctx.fillStyle = palette.gutterBg;
    ctx.fillRect(0, headerBarH, pad + gutterW + 4, h - headerBarH);
  }

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const y = startY + i * lineH;
    if (y - lineH > h) break;

    const isFocused = !hasHighlight || highlighted.has(lineNum);
    const isDimmed = hasHighlight && !isFocused;

    // Highlighted line band & accent bar
    if (hasHighlight && isFocused) {
      ctx.fillStyle = palette.highlightBand;
      ctx.fillRect(0, y - lineH * 0.5, w, lineH);
      ctx.fillStyle = palette.highlightAccent;
      ctx.fillRect(0, y - lineH * 0.5, 4, lineH);
    }

    ctx.save();
    if (isDimmed) {
      ctx.globalAlpha = Math.max(0, Math.min(1, obj.dimOpacity));
      if (obj.dimBlur > 0.05) {
        ctx.filter = `blur(${(obj.dimBlur * (texW / w)).toFixed(2)}px)`;
      }
    }

    // Optional Line Number
    if (obj.showLineNumbers) {
      ctx.fillStyle =
        hasHighlight && isFocused ? palette.highlightAccent : palette.gutterText;
      ctx.textAlign = 'right';
      ctx.fillText(String(lineNum), pad + gutterW - 4, y);
    }

    // Syntax Tokens
    ctx.textAlign = 'left';
    let x = codeLeft;
    for (const span of lines[i]) {
      ctx.fillStyle = resolveTokenColor(palette, span.tokenType);
      ctx.fillText(span.text, x, y);
      x += ctx.measureText(span.text).width;
      if (x > w - pad * 0.4) break;
    }

    ctx.restore();
  }

  ctx.restore();
  return canvas;
}
