import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChartKind,
  createAnimationClip,
  createChartObject,
  createCodeObject,
  createDefaultProject,
  createMathObject,
  createShapeObject,
  createTextObject,
  getDefaultChartTableData,
  ShapeObject,
} from '@shared/schema/project';
import {
  computeBezierPathPixelArea,
  createMorphPresetPath,
  deleteVertexFromBezierPath,
  evalCubicPoint,
  extractTrimmedStrokeContours,
  insertVertexOnBezierSegment,
  interpolateBezierPaths,
  performBooleanOperation,
  primitiveToBezierPath,
  resolveShapeBezierPath,
  toggleBezierVertexSmooth,
  updateBezierVertexInPath,
} from '@renderer/engine/vector/VectorEngine';
import { computeSignedDistanceField } from '@renderer/engine/vector/VectorShapeRasterizer';
import {
  computePerCharAnimState,
  interpolateTextStrings,
  parseHighlightLineSpec,
  resolveDisplayedText,
} from '@renderer/engine/webgl/renderers/TextRenderer';
import { compileLatexToSvg } from '@renderer/engine/webgl/renderers/MathLatexRenderer';
import {
  CODE_THEMES,
  tokenizeCodeLines,
} from '@renderer/engine/webgl/renderers/CodeBlockRenderer';
import {
  CHART_KIND_META,
  computeBoxPlotStats,
  computeChartElementProgress,
  parseTabularText,
  serializeTableToCsv,
  serializeTableToTsv,
} from '@renderer/engine/webgl/renderers/ChartRenderer';
import { evaluateProjectAtTime } from '@renderer/engine/evaluator/TimelineEvaluator';
import { useProjectStore } from '@renderer/store/projectStore';
import {
  openProjectFromFile,
  saveSlvToFile,
  saveSlvzPackageToFile,
} from '@main/projectIO';

describe('Phase 4A: Vector Geometry, All 5 Boolean Ops, Stroke Trim, Path Morph, Text, LaTeX Math, Code & 9 Charts', () => {
  it('converts primitives to Bezier paths, edits vertices/handles accurately, computes exact Euclidean SDF, trims strokes by arc length, and morphs paths smoothly', () => {
    // 1. Primitive conversions
    const rectPath = primitiveToBezierPath({
      primitive: 'rect',
      width: 200,
      height: 200,
    });
    expect(rectPath.closed).toBe(true);
    expect(rectPath.vertices).toHaveLength(4);

    const circlePath = primitiveToBezierPath({
      primitive: 'ellipse',
      width: 200,
      height: 200,
    });
    expect(circlePath.vertices).toHaveLength(4);
    const circleArea = computeBezierPathPixelArea(circlePath, 200, 200);
    // Exact circle radius 100 -> pi * 100^2 ≈ 31415.9
    expect(Math.abs(circleArea - Math.PI * 10000)).toBeLessThan(80);

    // 2. de Casteljau segment subdivision preserves exact curve geometry
    const v0 = circlePath.vertices[0];
    const v1 = circlePath.vertices[1];
    const expectedMid = evalCubicPoint(
      v0.x,
      v0.y,
      v0.x + v0.outX,
      v0.y + v0.outY,
      v1.x + v1.inX,
      v1.y + v1.inY,
      v1.x,
      v1.y,
      0.5,
    );
    const subdivided = insertVertexOnBezierSegment(circlePath, 0, 0.5);
    expect(subdivided.vertices).toHaveLength(5);
    expect(subdivided.vertices[1].x).toBeCloseTo(expectedMid.x, 5);
    expect(subdivided.vertices[1].y).toBeCloseTo(expectedMid.y, 5);
    const subdividedArea = computeBezierPathPixelArea(subdivided, 200, 200);
    expect(Math.abs(subdividedArea - circleArea)).toBeLessThan(1.0);

    // 3. Handle mirroring, smooth toggle, and vertex deletion
    const updatedHandle = updateBezierVertexInPath(
      subdivided,
      1,
      { outX: 0.12, outY: -0.04 },
      { mirrorOppositeHandle: true },
    );
    expect(updatedHandle.vertices[1].inX).toBeCloseTo(-0.12, 6);
    expect(updatedHandle.vertices[1].inY).toBeCloseTo(0.04, 6);

    const sharp = toggleBezierVertexSmooth(updatedHandle, 1);
    expect(sharp.vertices[1].inX).toBe(0);
    expect(sharp.vertices[1].outX).toBe(0);

    const smoothedAgain = toggleBezierVertexSmooth(sharp, 1);
    expect(
      Math.hypot(smoothedAgain.vertices[1].outX, smoothedAgain.vertices[1].outY),
    ).toBeGreaterThan(0.01);

    const deleted = deleteVertexFromBezierPath(smoothedAgain, 1);
    expect(deleted.vertices).toHaveLength(4);

    // 4. Exact Euclidean Signed Distance Field verification on a centered 20x20 square in 64x64 grid
    const size = 64;
    const mask = new Uint8Array(size * size);
    for (let y = 22; y < 42; y++) {
      for (let x = 22; x < 42; x++) {
        mask[y * size + x] = 255;
      }
    }
    const sdf = computeSignedDistanceField(mask, size, size);
    // Center pixel (32, 32) is strictly inside (~10px from edge -> negative!)
    expect(sdf[32 * size + 32]).toBeLessThan(-8);
    // Corner pixel (2, 2) is strictly outside (~28px from edge -> positive!)
    expect(sdf[2 * size + 2]).toBeGreaterThan(20);

    // 5. Arc-length stroke trimming (trimStart / trimEnd / trimOffset including seam wrap)
    const fullSquare = extractTrimmedStrokeContours({
      path: rectPath,
      width: 200,
      height: 200,
      trimStart: 0,
      trimEnd: 1,
      trimOffset: 0,
    });
    const measureContourLen = (segs: typeof fullSquare[0]): number =>
      segs.reduce(
        (acc, s) => acc + Math.hypot(s.p3x - s.p0x, s.p3y - s.p0y),
        0,
      );
    expect(measureContourLen(fullSquare[0])).toBeCloseTo(800, 1);

    const halfSquare = extractTrimmedStrokeContours({
      path: rectPath,
      width: 200,
      height: 200,
      trimStart: 0.25,
      trimEnd: 0.75,
      trimOffset: 0,
    });
    expect(measureContourLen(halfSquare[0])).toBeCloseTo(400, 1);

    const wrappedSquare = extractTrimmedStrokeContours({
      path: rectPath,
      width: 200,
      height: 200,
      trimStart: 0,
      trimEnd: 0.4,
      trimOffset: 0.8, // wraps from 0.8 -> 1.0 -> 0.2!
    });
    expect(measureContourLen(wrappedSquare[0])).toBeCloseTo(320, 1);

    const emptyTrim = extractTrimmedStrokeContours({
      path: rectPath,
      width: 200,
      height: 200,
      trimStart: 0.5,
      trimEnd: 0.5,
      trimOffset: 0,
    });
    expect(emptyTrim).toHaveLength(0);

    // 6. Vertex Path Morphing (Rect -> Star)
    const starPath = createMorphPresetPath('star', 200, 200);
    const morph0 = interpolateBezierPaths(rectPath, starPath, 0);
    const morphHalf = interpolateBezierPaths(rectPath, starPath, 0.5);
    const morph1 = interpolateBezierPaths(rectPath, starPath, 1);

    const area0 = computeBezierPathPixelArea(morph0, 200, 200);
    const areaHalf = computeBezierPathPixelArea(morphHalf, 200, 200);
    const area1 = computeBezierPathPixelArea(morph1, 200, 200);
    expect(area0).toBeCloseTo(40000, -2);
    expect(area1).toBeLessThan(area0);
    expect(areaHalf).toBeGreaterThan(area1);
    expect(areaHalf).toBeLessThan(area0);
  });

  it('executes all 5 Paper.js Boolean Merge Shapes operations (unite, subtract, intersect, exclude, fragment) with exact areas and atomic Undo/Redo', () => {
    // Two overlapping 200x200 squares shifted by 100px:
    // Area(A)=40000, Area(B)=40000, Overlap=20000
    const shapeA = createShapeObject({
      id: 'sh_a',
      name: 'Square A',
      primitive: 'rect',
      x: 500,
      y: 500,
      width: 200,
      height: 200,
    });
    const shapeB = createShapeObject({
      id: 'sh_b',
      name: 'Square B',
      primitive: 'rect',
      x: 600,
      y: 500,
      width: 200,
      height: 200,
    });
    const allObjs = { [shapeA.id]: shapeA, [shapeB.id]: shapeB };

    // 1. Unite (合体): 60,000 px^2
    const united = performBooleanOperation([shapeA, shapeB], allObjs, 'unite');
    expect(united).toHaveLength(1);
    expect(united[0].area).toBeCloseTo(60000, -2);
    expect(united[0].width).toBeCloseTo(300, 0);

    // 2. Subtract (型抜き): 20,000 px^2
    const subtracted = performBooleanOperation(
      [shapeA, shapeB],
      allObjs,
      'subtract',
    );
    expect(subtracted).toHaveLength(1);
    expect(subtracted[0].area).toBeCloseTo(20000, -2);
    expect(subtracted[0].width).toBeCloseTo(100, 0);

    // 2b. Subtract with inner hole -> compound path preserving inner subpath!
    const innerHole = createShapeObject({
      id: 'sh_hole',
      primitive: 'ellipse',
      x: 500,
      y: 500,
      width: 100,
      height: 100,
    });
    const donut = performBooleanOperation(
      [shapeA, innerHole],
      { [shapeA.id]: shapeA, [innerHole.id]: innerHole },
      'subtract',
    );
    expect(donut).toHaveLength(1);
    expect(donut[0].bezierPath.subpaths?.length).toBe(1);
    expect(donut[0].area).toBeCloseTo(40000 - Math.PI * 2500, -2);

    // 3. Intersect (重なり抽出): 20,000 px^2
    const intersected = performBooleanOperation(
      [shapeA, shapeB],
      allObjs,
      'intersect',
    );
    expect(intersected).toHaveLength(1);
    expect(intersected[0].area).toBeCloseTo(20000, -2);

    // 4. Exclude (単純型抜き / XOR): 40,000 px^2
    const excluded = performBooleanOperation(
      [shapeA, shapeB],
      allObjs,
      'exclude',
    );
    expect(excluded).toHaveLength(1);
    expect(excluded[0].area).toBeCloseTo(40000, -2);

    // 5. Fragment (切り出し): 3 disjoint regions whose areas sum to 60,000 px^2!
    const fragmented = performBooleanOperation(
      [shapeA, shapeB],
      allObjs,
      'fragment',
    );
    expect(fragmented).toHaveLength(3);
    const fragSum = fragmented.reduce((s, p) => s + p.area, 0);
    expect(fragSum).toBeCloseTo(60000, -2);

    // Store integration + single-step Undo/Redo verification
    useProjectStore.getState().newProject('Boolean Undo Test');
    const id1 = useProjectStore.getState().addShape({
      primitive: 'rect',
      x: 500,
      y: 500,
      width: 200,
      height: 200,
    });
    const id2 = useProjectStore.getState().addShape({
      primitive: 'rect',
      x: 600,
      y: 500,
      width: 200,
      height: 200,
    });
    const fragIds = useProjectStore
      .getState()
      .applyBooleanMerge([id1, id2], 'fragment');
    expect(fragIds).toHaveLength(3);
    expect(Object.keys(useProjectStore.getState().project.objects)).toHaveLength(3);
    expect(useProjectStore.getState().project.objects[id1]).toBeUndefined();

    // Single Undo restores original 2 shapes cleanly!
    expect(useProjectStore.getState().undo()).toBe(true);
    expect(useProjectStore.getState().project.objects[id1]).toBeDefined();
    expect(useProjectStore.getState().project.objects[id2]).toBeDefined();
    expect(Object.keys(useProjectStore.getState().project.objects)).toHaveLength(2);

    // Redo reapplies all 3 fragmented pieces
    expect(useProjectStore.getState().redo()).toBe(true);
    expect(Object.keys(useProjectStore.getState().project.objects)).toHaveLength(3);
  });

  it('evaluates Text kinetic per-character stagger, typewriter Unicode safety, count-up, text interpolation, and specific line highlight parsing', () => {
    const txt = createTextObject({
      content: '日本語🚀テスト',
    });

    // Per-char stagger: at progress=0.45, first char is further along than last char
    txt.charAnimProgress = 0.45;
    txt.charStagger = 0.5;
    txt.charOffset = { x: 0, y: 40, z: 0 };
    txt.charScale = 0.5;
    txt.charRotate = -20;
    txt.charOpacity = 0;

    const firstChar = computePerCharAnimState(0, 6, txt);
    const lastChar = computePerCharAnimState(5, 6, txt);
    expect(firstChar.progress).toBeGreaterThan(lastChar.progress);
    expect(firstChar.opacity).toBeGreaterThan(lastChar.opacity);
    expect(firstChar.offsetY).toBeLessThan(lastChar.offsetY);

    // At progress=1.0, every char is cleanly settled
    txt.charAnimProgress = 1;
    const settled = computePerCharAnimState(5, 6, txt);
    expect(settled).toEqual({
      progress: 1,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
      rotateDeg: 0,
      opacity: 1,
    });

    // Typewriter respects Unicode code points (emoji 🚀 not split!)
    txt.typewriterCursor = false;
    txt.typewriterProgress = 4 / 7;
    expect(resolveDisplayedText(txt)).toBe('日本語🚀');

    // Numeric Count-Up
    txt.typewriterProgress = 1;
    txt.countUpEnabled = true;
    txt.countFrom = 0;
    txt.countTo = 1250;
    txt.countProgress = 0.5;
    txt.decimals = 1;
    txt.prefix = '$';
    txt.suffix = 'M';
    expect(resolveDisplayedText(txt)).toBe('$625.0M');

    // Text Interpolation
    txt.countUpEnabled = false;
    txt.textMorphEnabled = true;
    txt.content = 'Alpha';
    txt.textMorphTarget = 'BetaPhase';
    txt.textMorphProgress = 0;
    expect(resolveDisplayedText(txt)).toBe('Alpha');
    txt.textMorphProgress = 1;
    expect(resolveDisplayedText(txt)).toBe('BetaPhase');
    expect(interpolateTextStrings('Alpha', 'BetaPhase', 0.5).length).toBe(7);

    // Highlight Line Specification
    expect(Array.from(parseHighlightLineSpec('', 5))).toEqual([]);
    expect(Array.from(parseHighlightLineSpec('2, 4-5', 6))).toEqual([2, 4, 5]);
    expect(Array.from(parseHighlightLineSpec('4-2', 5))).toEqual([2, 3, 4]);
  });

  it('compiles LaTeX offline via MathJax tex-svg and syntax-highlights Code Blocks via offline PrismJS across all 5 themes', () => {
    // 1. Offline MathJax SVG
    const ok = compileLatexToSvg(
      '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
      { displayMode: true, color: '#38bdf8' },
    );
    expect(ok.error).toBeNull();
    expect(ok.svgMarkup).toContain('<svg');
    expect(ok.svgMarkup).toContain('<path');
    expect(ok.svgMarkup).toContain('#38bdf8');
    expect(ok.svgMarkup).not.toContain('currentColor');
    expect(ok.viewBoxWidth).toBeGreaterThan(100);
    expect(ok.viewBoxHeight).toBeGreaterThan(100);

    // Malformed LaTeX reports syntax error cleanly without throwing
    const bad = compileLatexToSvg('\\frac{1}', { displayMode: true });
    expect(bad.error).toBeTruthy();

    // 2. Offline PrismJS multi-language tokenizer & 5 themes
    const tsLines = tokenizeCodeLines(
      `// greeting\nconst answer: number = 42;\nfunction greet(name: string) { return "Hi " + name; }`,
      'typescript',
    );
    expect(tsLines).toHaveLength(3);
    expect(tsLines[0].some((s) => s.tokenType === 'comment')).toBe(true);
    expect(tsLines[1].some((s) => s.tokenType === 'keyword')).toBe(true);
    expect(tsLines[1].some((s) => s.tokenType === 'number')).toBe(true);
    expect(tsLines[2].some((s) => s.tokenType === 'function')).toBe(true);
    expect(tsLines[2].some((s) => s.tokenType === 'string')).toBe(true);

    const pyLines = tokenizeCodeLines(
      `def fib(n):\n    return n if n < 2 else fib(n - 1) + fib(n - 2)`,
      'python',
    );
    expect(pyLines[0].some((s) => s.tokenType === 'keyword')).toBe(true);
    expect(Object.keys(CODE_THEMES)).toEqual([
      'dark-plus',
      'github-light',
      'monokai',
      'nord',
      'dracula',
    ]);
  });

  it('supports all 9 chart types, parses Excel TSV & RFC-4180 CSV tables, computes Tukey boxplot statistics, and staggers per-element reveal', () => {
    expect(CHART_KIND_META).toHaveLength(9);
    const allKinds: ChartKind[] = [
      'bar_vertical',
      'bar_horizontal',
      'bar_stacked',
      'bar_stacked_100',
      'line',
      'pie',
      'band',
      'boxplot',
      'scatter',
    ];
    for (const kind of allKinds) {
      const sample = getDefaultChartTableData(kind);
      expect(sample.length).toBeGreaterThanOrEqual(4);
      expect(sample[0].length).toBeGreaterThanOrEqual(2);
    }

    // Excel TSV parsing & round-trip
    const tsv = 'Quarter\tDesktop\tCloud\nQ1\t45\t32\nQ2\t62.5\t48';
    const parsedTsv = parseTabularText(tsv);
    expect(parsedTsv).toEqual([
      ['Quarter', 'Desktop', 'Cloud'],
      ['Q1', 45, 32],
      ['Q2', 62.5, 48],
    ]);
    expect(serializeTableToTsv(parsedTsv)).toBe(tsv);

    // RFC-4180 CSV with quoted comma label & thousands-separated number
    const csv = 'Region,Sales,Target\n"North, East","1,250",1000\nWest,980,950';
    const parsedCsv = parseTabularText(csv);
    expect(parsedCsv[1][0]).toBe('North, East');
    expect(parsedCsv[1][1]).toBe(1250);
    expect(serializeTableToCsv(parsedCsv)).toContain('"North, East"');

    // Boxplot Tukey 1.5*IQR stats + outlier detection
    const stats = computeBoxPlotStats([10, 12, 14, 15, 16, 18, 20, 48]);
    expect(stats).not.toBeNull();
    expect(stats!.min).toBe(10);
    expect(stats!.max).toBe(48);
    expect(stats!.median).toBeCloseTo(15.5, 4);
    expect(stats!.outliers).toEqual([48]);
    expect(stats!.whiskerHigh).toBe(20);

    // Per-element stagger progression
    const uFirst = computeChartElementProgress(0, 6, 0.4, 0.5);
    const uLast = computeChartElementProgress(5, 6, 0.4, 0.5);
    expect(uFirst).toBeGreaterThan(uLast);
    expect(computeChartElementProgress(5, 6, 1.0, 0.5)).toBe(1);
    expect(computeChartElementProgress(0, 6, 0.0, 0.5)).toBe(0);
  });

  it('evaluates Phase 4A keyframes via TimelineEvaluator and preserves all Phase 4A objects losslessly across .slv and .slvz round-trips', () => {
    const project = createDefaultProject('Phase 4A Full Roundtrip');
    const trackId = project.tracks[0].id;

    // 1. Morphed custom vector shape with trimmed stroke + Liquid Glass
    const morphShape = createShapeObject({
      id: 'obj_p4_vec',
      primitive: 'custom',
      glassEnabled: true,
    });
    morphShape.bezierPath = primitiveToBezierPath({
      primitive: 'roundedRect',
      width: 400,
      height: 300,
      cornerRadius: 24,
    });
    morphShape.morphTargetPath = createMorphPresetPath('star', 400, 300);
    morphShape.morphProgress = 0;
    morphShape.material.stroke.enabled = true;
    morphShape.material.stroke.trimStart = 0;
    morphShape.material.stroke.trimEnd = 0;

    // 2. Text, Math, Code, Chart
    const textObj = createTextObject({ id: 'obj_p4_txt' });
    textObj.countUpEnabled = true;
    textObj.countFrom = 0;
    textObj.countTo = 500;
    textObj.countProgress = 0;
    textObj.charAnimProgress = 0;

    const mathObj = createMathObject({ id: 'obj_p4_mth', latex: 'e^{i\\pi}+1=0' });
    const codeObj = createCodeObject({
      id: 'obj_p4_cod',
      theme: 'dracula',
      language: 'rust',
    });
    codeObj.highlightLines = '2-3';
    codeObj.dimBlur = 0;

    const chartObj = createChartObject({
      id: 'obj_p4_cht',
      chartType: 'boxplot',
    });
    chartObj.revealProgress = 0;

    for (const o of [morphShape, textObj, mathObj, codeObj, chartObj]) {
      project.objects[o.id] = o;
      project.clips[`clp_${o.id}`] = {
        id: `clp_${o.id}`,
        kind: 'object',
        trackId,
        objectId: o.id,
        startTime: 0,
        duration: 10,
      };
    }

    // Add AnimationClips driving all Phase 4A keyframe channels!
    const linear = { preset: 'linear' as const, x1: 0, y1: 0, x2: 1, y2: 1 };
    const vecAnim = createAnimationClip({
      id: 'anm_vec',
      trackId,
      targetObjectIds: [morphShape.id],
      startTime: 0,
      duration: 2,
      channels: [
        {
          property: 'morphProgress',
          keyframes: [
            { id: 'k1', offset: 0, value: 0, easing: linear },
            { id: 'k2', offset: 1, value: 1, easing: linear },
          ],
        },
        {
          property: 'material.stroke.trimEnd',
          keyframes: [
            { id: 'k3', offset: 0, value: 0, easing: linear },
            { id: 'k4', offset: 1, value: 1, easing: linear },
          ],
        },
      ],
    });
    const textAnim = createAnimationClip({
      id: 'anm_txt',
      trackId,
      targetObjectIds: [textObj.id],
      startTime: 0,
      duration: 2,
      channels: [
        {
          property: 'countProgress',
          keyframes: [
            { id: 'k5', offset: 0, value: 0, easing: linear },
            { id: 'k6', offset: 1, value: 1, easing: linear },
          ],
        },
        {
          property: 'charAnimProgress',
          keyframes: [
            { id: 'k7', offset: 0, value: 0, easing: linear },
            { id: 'k8', offset: 1, value: 1, easing: linear },
          ],
        },
      ],
    });
    const codeChartAnim = createAnimationClip({
      id: 'anm_cc',
      trackId,
      targetObjectIds: [codeObj.id, chartObj.id],
      startTime: 0,
      duration: 2,
      channels: [
        {
          property: 'dimBlur',
          keyframes: [
            { id: 'k9', offset: 0, value: 0, easing: linear },
            { id: 'k10', offset: 1, value: 8, easing: linear },
          ],
        },
        {
          property: 'revealProgress',
          keyframes: [
            { id: 'k11', offset: 0, value: 0, easing: linear },
            { id: 'k12', offset: 1, value: 1, easing: linear },
          ],
        },
      ],
    });

    project.clips[vecAnim.id] = vecAnim;
    project.clips[textAnim.id] = textAnim;
    project.clips[codeChartAnim.id] = codeChartAnim;

    // Evaluate midpoint t = 1.0s
    const mid = evaluateProjectAtTime(project, 1.0);
    const midVec = mid.objects[morphShape.id] as ShapeObject;
    expect(midVec.morphProgress).toBeCloseTo(0.5, 4);
    expect(midVec.material.stroke.trimEnd).toBeCloseTo(0.5, 4);
    expect(resolveShapeBezierPath(midVec).vertices.length).toBeGreaterThanOrEqual(4);

    const midTxt = mid.objects[textObj.id];
    expect(midTxt.type === 'text' && midTxt.countProgress).toBeCloseTo(0.5, 4);
    expect(midTxt.type === 'text' && midTxt.charAnimProgress).toBeCloseTo(0.5, 4);
    expect(
      midTxt.type === 'text' ? resolveDisplayedText(midTxt) : '',
    ).toBe('250%');

    const midCode = mid.objects[codeObj.id];
    expect(midCode.type === 'code' && midCode.dimBlur).toBeCloseTo(4, 4);

    const midChart = mid.objects[chartObj.id];
    expect(midChart.type === 'chart' && midChart.revealProgress).toBeCloseTo(0.5, 4);

    // Save & reload both .slv and .slvz round-trip!
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-p4a-io-'));
    try {
      const slvPath = path.join(tmpDir, 'phase4a.slv');
      const slvzPath = path.join(tmpDir, 'phase4a.slvz');

      saveSlvToFile(project, slvPath, 'unsaved');
      const reopenedSlv = openProjectFromFile(slvPath);
      expect(reopenedSlv.format).toBe('slv');
      expect(
        (reopenedSlv.project.objects[morphShape.id] as ShapeObject).morphTargetPath
          ?.vertices.length,
      ).toBe(10);
      expect(reopenedSlv.project.objects[mathObj.id].type).toBe('math');
      expect(reopenedSlv.project.objects[codeObj.id].type).toBe('code');
      expect(reopenedSlv.project.objects[chartObj.id].type).toBe('chart');

      saveSlvzPackageToFile(project, slvzPath, slvPath);
      const reopenedSlvz = openProjectFromFile(slvzPath);
      expect(reopenedSlvz.format).toBe('slvz');
      const rtChart = reopenedSlvz.project.objects[chartObj.id];
      expect(rtChart.type).toBe('chart');
      if (rtChart.type === 'chart') {
        expect(rtChart.chartType).toBe('boxplot');
        expect(rtChart.tableData).toEqual(chartObj.tableData);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
