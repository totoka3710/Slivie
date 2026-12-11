import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  importMediaFiles,
  importScriptFiles,
  listSampleScriptsFromDisk,
  openProjectFromFile,
  relinkMissingAssetsInDirectory,
  saveSlvToFile,
  saveSlvzPackageToFile,
} from '@main/projectIO';
import { computeVideoSampleTime } from '@shared/math/mediaTiming';
import {
  computeCameraMatrices,
  computeWorldMat4,
  getDefaultCameraNode,
  hitTestObject3DRay,
  resolveWorldDrawOrder,
  unprojectCanvasPointToRay,
} from '@shared/math/math3d';
import {
  buildAnimationPresetExchange,
  buildBundlePresetExchange,
  buildEasingPresetExchange,
  buildGlassPresetExchange,
  BUILTIN_MATERIAL_PRESETS,
  createCustomEasingPreset,
  parsePresetExchangeJson,
  serializePresetExchangeJson,
} from '@shared/schema/presets';
import {
  BUILTIN_SAMPLE_SCRIPTS,
} from '@shared/script/builtinSampleScripts';
import {
  createScriptRegistrationFromSource,
  executeScriptEffectOnObject,
  parseSlivieScriptMetadata,
} from '@shared/script/scriptEngine';
import { evaluateProjectAtTime } from '@renderer/engine/evaluator/TimelineEvaluator';
import { useProjectStore } from '@renderer/store/projectStore';
import {
  createTestGlbCubeBuffer,
  createTestGltfWithExternalBin,
  createTestMp4HeaderBuffer,
  createTestPngBuffer,
} from '../helpers/syntheticMedia';

describe('Phase 4B Unit & Integration: Image Grading/ChromaKey, Video Sync, glTF 3D Models, JSON Presets, Level 2 Scripts & All-Object .slv/.slvz Roundtrip', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-unit-p4b-'));
    useProjectStore.getState().newProject('Phase 4B Unit Suite');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('supports Image crop, corner radius, hue/color grading, chroma key, keyframe evaluation, and Undo/Redo', () => {
    const imgPath = path.join(tempDir, 'split.png');
    fs.writeFileSync(
      imgPath,
      createTestPngBuffer(64, 32, (x) =>
        x < 32 ? [0, 255, 0, 255] : [255, 0, 0, 255],
      ),
    );

    const imported = importMediaFiles([imgPath]);
    expect(imported).toHaveLength(1);
    const createdIds = useProjectStore
      .getState()
      .registerImportedAssets(imported, true);
    expect(createdIds).toHaveLength(1);
    const imgId = createdIds[0];

    const store = useProjectStore.getState();
    store.updateImageProps(imgId, {
      cornerRadius: 42,
      crop: { top: 0.1, right: 0.15, bottom: 0.05, left: 0.2 },
      grading: {
        brightness: 0.25,
        contrast: 1.4,
        saturation: 1.5,
        hue: 120,
        grayscale: 0.2,
      },
      chromaKey: {
        enabled: true,
        color: '#00ff00',
        tolerance: 0.25,
      },
    });
    store.updateObjectMaterial(imgId, { opacity: 0.75 });

    const obj = useProjectStore.getState().project.objects[imgId];
    expect(obj.type).toBe('image');
    if (obj.type !== 'image') return;
    expect(obj.cornerRadius).toBe(42);
    expect(obj.crop).toEqual({ top: 0.1, right: 0.15, bottom: 0.05, left: 0.2 });
    expect(obj.grading).toEqual({
      brightness: 0.25,
      contrast: 1.4,
      saturation: 1.5,
      hue: 120,
      grayscale: 0.2,
    });
    expect(obj.chromaKey).toEqual({
      enabled: true,
      color: '#00ff00',
      tolerance: 0.25,
    });
    expect(obj.material.opacity).toBeCloseTo(0.75, 5);

    // Keyframe hue (0 -> 180) and brightness (0 -> 0.5) over [0s..2s]
    const clipId = store.addAnimationClip({
      targetObjectIds: [imgId],
      startTime: 0,
      duration: 2,
      interpolationMode: 'to',
      channels: [
        {
          property: 'grading.hue',
          keyframes: [
            {
              id: 'kf_h0',
              offset: 0,
              value: 0,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
            {
              id: 'kf_h1',
              offset: 1,
              value: 180,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
          ],
        },
        {
          property: 'chromaKey.tolerance',
          keyframes: [
            {
              id: 'kf_t0',
              offset: 0,
              value: 0.1,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
            {
              id: 'kf_t1',
              offset: 1,
              value: 0.5,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
          ],
        },
      ],
    });
    expect(clipId).toBeTruthy();

    const mid = evaluateProjectAtTime(useProjectStore.getState().project, 1.0);
    const midImg = mid.objects[imgId];
    expect(midImg.type).toBe('image');
    if (midImg.type === 'image') {
      expect(midImg.grading.hue).toBeCloseTo(90, 3);
      expect(midImg.chromaKey.tolerance).toBeCloseTo(0.3, 3);
    }

    // Undo removes keyframe clip, Undo again restores opacity, Redo brings back
    expect(useProjectStore.getState().undo()).toBe(true);
    expect(useProjectStore.getState().project.clips[clipId]).toBeUndefined();
    expect(useProjectStore.getState().redo()).toBe(true);
    expect(useProjectStore.getState().project.clips[clipId]).toBeDefined();
  });

  it('computes deterministic Video timeline sync (trimIn, trimOut, loop, playbackRate) and inspects MP4 duration on import', () => {
    // 1. Non-loop with trimIn=1.0, trimOut=4.0, rate=1.0, clipStart=2.0
    const s1 = computeVideoSampleTime({
      timelineTime: 3.5,
      clipStartTime: 2.0,
      trimIn: 1.0,
      trimOut: 4.0,
      loop: false,
      playbackRate: 1.0,
      mediaDuration: 10.0,
    });
    expect(s1.sourceTime).toBeCloseTo(2.5, 4);
    expect(s1.ended).toBe(false);

    // Non-loop past trimOut clamps cleanly to trimOut
    const sEnd = computeVideoSampleTime({
      timelineTime: 9.0,
      clipStartTime: 2.0,
      trimIn: 1.0,
      trimOut: 4.0,
      loop: false,
      playbackRate: 1.0,
      mediaDuration: 10.0,
    });
    expect(sEnd.sourceTime).toBeCloseTo(3.999, 3);
    expect(sEnd.ended).toBe(true);

    // 2. Looping + 2x playbackRate over [1.0..3.0] (segment = 2.0s)
    // localElapsed = 1.25s -> scaled = 2.5s -> wrapped = 0.5s -> sourceTime = 1.5s
    const sLoop = computeVideoSampleTime({
      timelineTime: 2.25,
      clipStartTime: 1.0,
      trimIn: 1.0,
      trimOut: 3.0,
      loop: true,
      playbackRate: 2.0,
      mediaDuration: 10.0,
    });
    expect(sLoop.sourceTime).toBeCloseTo(1.5, 4);
    expect(sLoop.ended).toBe(false);

    // 3. trimOut = 0 uses full mediaDuration
    const sFull = computeVideoSampleTime({
      timelineTime: 4.0,
      clipStartTime: 0,
      trimIn: 0.5,
      trimOut: 0,
      loop: true,
      playbackRate: 1.0,
      mediaDuration: 3.5, // segment = 3.0s -> 4.0 % 3.0 = 1.0 -> 1.5s
    });
    expect(sFull.sourceTime).toBeCloseTo(1.5, 4);

    // 4. MP4 header import & store VideoObject lifecycle
    const mp4Path = path.join(tempDir, 'demo.mp4');
    fs.writeFileSync(mp4Path, createTestMp4HeaderBuffer(6.5));
    const imported = importMediaFiles([mp4Path]);
    expect(imported).toHaveLength(1);
    expect(imported[0].record.kind).toBe('video');
    expect(imported[0].record.mimeType).toBe('video/mp4');
    expect(imported[0].record.duration).toBeCloseTo(6.5, 2);

    const created = useProjectStore
      .getState()
      .registerImportedAssets(imported, true);
    expect(created).toHaveLength(1);
    const vidId = created[0];
    useProjectStore.getState().updateVideoProps(vidId, {
      trimIn: 0.5,
      trimOut: 4.0,
      loop: true,
      muted: true,
      playbackRate: 1.5,
      volume: 0.6,
      cornerRadius: 24,
    });
    const vidObj = useProjectStore.getState().project.objects[vidId];
    expect(vidObj.type).toBe('video');
    if (vidObj.type === 'video') {
      expect(vidObj.trimIn).toBe(0.5);
      expect(vidObj.trimOut).toBe(4.0);
      expect(vidObj.loop).toBe(true);
      expect(vidObj.muted).toBe(true);
      expect(vidObj.playbackRate).toBe(1.5);
      expect(vidObj.volume).toBeCloseTo(0.6, 4);
      expect(vidObj.cornerRadius).toBe(24);
    }
  });

  it('imports .glb 3D models, animates 3D transform & lighting keyframes, and supports 3D ray picking without whole-object backface culling', () => {
    const glbPath = path.join(tempDir, 'cube.glb');
    fs.writeFileSync(glbPath, createTestGlbCubeBuffer([1, 1, 1, 1]));

    const imported = importMediaFiles([glbPath]);
    expect(imported).toHaveLength(1);
    expect(imported[0].record.kind).toBe('model3d');
    expect(imported[0].record.mimeType).toBe('model/gltf-binary');

    const created = useProjectStore
      .getState()
      .registerImportedAssets(imported, true);
    const m3dId = created[0];
    const store = useProjectStore.getState();

    store.updateObjectTransform(m3dId, { ry: 180, rx: 15, z: 40 });
    store.updateObjectMeta(m3dId, {
      render3d: { backfaceMode: 'cull', autoFlipCoplanarOrder: true },
    });
    store.updateModel3DLighting(m3dId, {
      ambientColor: '#112233',
      ambientIntensity: 0.2,
      directionalColor: '#ff0000',
      directionalIntensity: 1.6,
      lightAzimuth: 0,
      lightElevation: 10,
    });

    // Keyframe directional light azimuth (0 -> 180) and color (#ff0000 -> #0000ff)
    store.addAnimationClip({
      targetObjectIds: [m3dId],
      startTime: 0,
      duration: 2,
      interpolationMode: 'to',
      channels: [
        {
          property: 'lighting.lightAzimuth',
          keyframes: [
            {
              id: 'kf_az0',
              offset: 0,
              value: 0,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
            {
              id: 'kf_az1',
              offset: 1,
              value: 180,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
          ],
        },
        {
          property: 'lighting.directionalColor',
          keyframes: [
            {
              id: 'kf_dc0',
              offset: 0,
              value: '#ff0000',
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
            {
              id: 'kf_dc1',
              offset: 1,
              value: '#0000ff',
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
          ],
        },
      ],
    });

    const midSnap = evaluateProjectAtTime(useProjectStore.getState().project, 1.0);
    const midModel = midSnap.objects[m3dId];
    expect(midModel.type).toBe('model3d');
    if (midModel.type === 'model3d') {
      expect(midModel.lighting.lightAzimuth).toBeCloseTo(90, 3);
      expect(midModel.lighting.directionalColor.toLowerCase()).toBe('#800080');
    }

    // Even when rotated ry=180° with backfaceMode='cull', 3D model is NOT whole-object culled
    const cam = getDefaultCameraNode(1920, 1080);
    const drawOrder = resolveWorldDrawOrder({
      candidates: [midModel],
      allObjects: midSnap.objects,
      camera: cam,
      canvasWidth: 1920,
      canvasHeight: 1080,
      trackRankByObjId: new Map([[m3dId, 0]]),
      insertionOrderByObjId: new Map([[m3dId, 0]]),
    });
    expect(drawOrder).toHaveLength(1);
    expect(drawOrder[0].culled).toBe(false);

    // 3D AABB ray picking hits even when model is rotated 90° edge-on
    useProjectStore.getState().updateObjectTransform(m3dId, { ry: 90, rx: 0 });
    const edgeProj = useProjectStore.getState().project;
    const edgeObj = edgeProj.objects[m3dId];
    const camMats = computeCameraMatrices(cam, 1920, 1080);
    const centerRay = unprojectCanvasPointToRay(
      960,
      540,
      1920,
      1080,
      camMats.invViewProjMat,
    );
    const hit = hitTestObject3DRay(
      edgeObj,
      computeWorldMat4(m3dId, edgeProj.objects),
      centerRay,
      camMats.position,
    );
    expect(hit.hit).toBe(true);
  });

  it('exports and imports JSON presets for Liquid Glass, Easing, Animation Clip, and Bundles (SPEC §6.3)', () => {
    const store = useProjectStore.getState();
    const shapeId = store.addShape({ primitive: 'roundedRect', glassEnabled: true });

    // 1. Glass preset JSON roundtrip
    const glassJson = serializePresetExchangeJson(
      buildGlassPresetExchange(BUILTIN_MATERIAL_PRESETS[0]),
    );
    const parsedGlass = parsePresetExchangeJson(glassJson);
    expect(parsedGlass.file.kind).toBe('glass');
    expect(parsedGlass.materialPresets).toHaveLength(1);
    expect(parsedGlass.materialPresets[0].builtIn).toBe(false);

    // 2. Easing preset JSON roundtrip
    const customEasing = createCustomEasingPreset('Snappy Overshoot', {
      preset: 'custom',
      x1: 0.22,
      y1: 1.35,
      x2: 0.36,
      y2: 1.0,
    });
    const easingJson = serializePresetExchangeJson(
      buildEasingPresetExchange(customEasing),
    );
    const parsedEasing = parsePresetExchangeJson(easingJson);
    expect(parsedEasing.easingPresets[0].easing.y1).toBeCloseTo(1.35, 5);

    // 3. Animation clip preset JSON roundtrip
    const animClipId = store.addAnimationClip({
      targetObjectIds: [shapeId],
      name: 'Slide & Blur In',
      startTime: 1,
      duration: 1.5,
      staggerSeconds: 0.15,
      interpolationMode: 'by',
      byWave: { enabled: true, waveform: 'sine', frequencyHz: 2.0 },
    });
    const animClip = useProjectStore.getState().project.clips[animClipId];
    expect(animClip.kind).toBe('animation');
    if (animClip.kind !== 'animation') return;

    const savedAnimPreset = store.saveCustomAnimationPreset(
      'Reusable Slide Wave',
      animClip,
    );
    const animJson = serializePresetExchangeJson(
      buildAnimationPresetExchange(savedAnimPreset),
    );
    const parsedAnim = parsePresetExchangeJson(animJson);
    expect(parsedAnim.animationPresets).toHaveLength(1);
    expect(parsedAnim.animationPresets[0].staggerSeconds).toBeCloseTo(0.15, 5);

    // 4. Bundle import into a brand-new project + applying imported animation preset
    const bundleJson = serializePresetExchangeJson(
      buildBundlePresetExchange({
        name: 'Team Motion Kit',
        materialPresets: [BUILTIN_MATERIAL_PRESETS[1]],
        easingPresets: [customEasing],
        animationPresets: [savedAnimPreset],
      }),
    );

    useProjectStore.getState().newProject('Fresh Target Project');
    const newShapeId = useProjectStore.getState().addShape({ primitive: 'ellipse' });
    const summary = useProjectStore.getState().importPresetJsonText(bundleJson);
    expect(summary.materialCount).toBe(1);
    expect(summary.easingCount).toBe(1);
    expect(summary.animationCount).toBe(1);

    const freshProj = useProjectStore.getState().project;
    expect(freshProj.materialPresets).toHaveLength(1);
    expect(freshProj.easingPresets).toHaveLength(1);
    expect(freshProj.animationPresets).toHaveLength(1);

    const appliedClipId = useProjectStore
      .getState()
      .applyAnimationPresetToObjects(
        freshProj.animationPresets![0].id,
        [newShapeId],
        2.0,
      );
    expect(appliedClipId).toBeTruthy();
    const appliedClip = useProjectStore.getState().project.clips[appliedClipId!];
    expect(appliedClip.kind).toBe('animation');
    if (appliedClip.kind === 'animation') {
      expect(appliedClip.targetObjectIds).toEqual([newShapeId]);
      expect(appliedClip.startTime).toBe(2.0);
      expect(appliedClip.byWave?.frequencyHz).toBe(2.0);
    }

    // Invalid JSON is rejected cleanly
    expect(() => parsePresetExchangeJson('{"format":"wrong"}')).toThrow();
  });

  it('parses @slivie-script metadata (all 5 controls), runs deterministic sandbox, blocks unsafe globals, and evaluates keyframed script params in TimelineEvaluator', () => {
    // 1. Verify all 3 sample scripts exist on disk in resources/sample_scripts/ and parse cleanly
    const sampleDir = path.resolve(__dirname, '../../resources/sample_scripts');
    const diskSamples = listSampleScriptsFromDisk(sampleDir);
    expect(diskSamples.length).toBeGreaterThanOrEqual(3);
    expect(BUILTIN_SAMPLE_SCRIPTS.length).toBeGreaterThanOrEqual(3);

    const waveSample = diskSamples.find((s) =>
      s.fileName.includes('floating_glow_wave'),
    );
    expect(waveSample).toBeDefined();
    const meta = parseSlivieScriptMetadata(waveSample!.sourceCode);
    expect(meta.name).toBe('フローティング発光ウェーブ');
    expect(meta.targets).toEqual(['object', 'text']);
    expect(meta.params.map((p) => p.control)).toEqual([
      'slider',
      'number',
      'checkbox',
      'color',
      'select',
    ]);
    expect(meta.params[4].options).toEqual([
      { label: 'Y軸', value: 'y' },
      { label: 'X軸', value: 'x' },
      { label: 'Z軸', value: 'z' },
    ]);

    // 2. Apply sample script to a shape & keyframe its `amplitude` parameter (0 -> 100 over [0s..1s])
    const store = useProjectStore.getState();
    const shapeId = store.addShape({ x: 960, y: 540, glassEnabled: true });
    const reg = store.registerScriptFromSource({
      id: 'scr_wave_test',
      sourceCode: waveSample!.sourceCode,
    });
    const [effectId] = store.applyScriptToObjects([shapeId], reg.id);
    store.updateScriptEffectParam(shapeId, effectId, 'frequency', 1.0);
    store.updateScriptEffectParam(shapeId, effectId, 'axis', 'y');
    store.updateScriptEffectParam(shapeId, effectId, 'amplitude', 0);

    // Keyframe amplitude from 0 at t=0 to 100 at t=0.5 (so at t=0.25 amplitude = 50, sin(2pi*0.25)=1 -> +50px!)
    store.addAnimationClip({
      targetObjectIds: [shapeId],
      startTime: 0,
      duration: 0.5,
      interpolationMode: 'to',
      channels: [
        {
          property: `scriptEffects.${effectId}.params.amplitude`,
          keyframes: [
            {
              id: 'kf_sa0',
              offset: 0,
              value: 0,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
            {
              id: 'kf_sa1',
              offset: 1,
              value: 100,
              easing: { preset: 'linear', x1: 0, y1: 0, x2: 1, y2: 1 },
            },
          ],
        },
      ],
    });

    const snapA = evaluateProjectAtTime(useProjectStore.getState().project, 0.25);
    const snapB = evaluateProjectAtTime(useProjectStore.getState().project, 0.25);
    expect(snapA.scriptErrors).toEqual({});
    expect(snapA.objects[shapeId].transform.y).toBeCloseTo(590, 2);
    // Strict determinism check
    expect(snapB.objects[shapeId].transform.y).toBe(
      snapA.objects[shapeId].transform.y,
    );

    // 3. Sandbox determinism for Math.random() & ctx.random(), plus security blocking
    const rngScript = createScriptRegistrationFromSource({
      id: 'scr_det_rng',
      sourceCode: `/* @slivie-script
       * @name Deterministic Jitter
       * @param mag slider "Mag" min=0 max=100 step=1 default=10
       */
      export function evaluate(ctx, params) {
        if (typeof window !== 'undefined' || typeof process !== 'undefined' || typeof slivieApi !== 'undefined') {
          throw new Error('Sandbox leak!');
        }
        ctx.transform.x += (Math.random() - 0.5) * params.mag + ctx.random(7) * 5;
      }`,
    });
    const obj1 = structuredClone(useProjectStore.getState().project.objects[shapeId]);
    const obj2 = structuredClone(useProjectStore.getState().project.objects[shapeId]);
    const effMock = { id: 'e1', scriptId: rngScript.id, enabled: true, params: { mag: 40 } };
    const r1 = executeScriptEffectOnObject({
      script: rngScript,
      effect: effMock,
      obj: obj1,
      time: 1.25,
      duration: 10,
      fps: 60,
      objectIndex: 0,
    });
    const r2 = executeScriptEffectOnObject({
      script: rngScript,
      effect: effMock,
      obj: obj2,
      time: 1.25,
      duration: 10,
      fps: 60,
      objectIndex: 0,
    });
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(obj1.transform.x).toBe(obj2.transform.x);

    // Blocked constructor escape attempt fails cleanly without throwing out of executor
    const evilScript = createScriptRegistrationFromSource({
      id: 'scr_evil',
      sourceCode: `/* @slivie-script
       * @name Evil Escape
       */
      export function evaluate(ctx) {
        const fn = ({}).constructor.constructor('return process');
        ctx.transform.x += fn ? 1 : 0;
      }`,
    });
    const objSafe = structuredClone(useProjectStore.getState().project.objects[shapeId]);
    const evilRes = executeScriptEffectOnObject({
      script: evilScript,
      effect: { id: 'e2', scriptId: evilScript.id, enabled: true, params: {} },
      obj: objSafe,
      time: 0,
      duration: 10,
      fps: 60,
      objectIndex: 0,
    });
    expect(evilRes.ok).toBe(false);
    expect(evilRes.error).toContain('constructor');
  });

  it('roundtrips ALL 9 object types + presets + external scripts through .slv (with Media Offline & Relink) and self-contained .slvz package', () => {
    const mediaDir = path.join(tempDir, 'media_orig');
    const movedDir = path.join(tempDir, 'media_moved');
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.mkdirSync(movedDir, { recursive: true });

    const pngFile = path.join(mediaDir, 'hero.png');
    const mp4File = path.join(mediaDir, 'clip.mp4');
    const glbFile = path.join(mediaDir, 'cube.glb');
    const gltfFile = path.join(mediaDir, 'ext_cube.gltf');
    const binFile = path.join(mediaDir, 'ext_cube.bin');
    const scriptFile = path.join(mediaDir, 'custom_bob.slv.js');

    fs.writeFileSync(pngFile, createTestPngBuffer(32, 32, () => [255, 100, 50, 255]));
    fs.writeFileSync(mp4File, createTestMp4HeaderBuffer(3.25));
    fs.writeFileSync(glbFile, createTestGlbCubeBuffer([0.9, 0.2, 0.2, 1]));
    const { gltfText, binBuffer } = createTestGltfWithExternalBin('ext_cube.bin');
    fs.writeFileSync(gltfFile, gltfText, 'utf8');
    fs.writeFileSync(binFile, binBuffer);
    fs.writeFileSync(
      scriptFile,
      `/* @slivie-script
 * @name Custom Bob
 * @param lift slider "Lift" min=0 max=100 step=1 default=25
 */
export function evaluate(ctx, params) {
  ctx.transform.y -= params.lift;
}`,
      'utf8',
    );

    const store = useProjectStore.getState();
    // Create all 9 object types!
    store.addShape({ primitive: 'star', glassEnabled: true });
    store.addContainer({ clipContent: true });
    store.addText({ content: 'All-9 Roundtrip' });
    store.addMath({ latex: 'a^2 + b^2 = c^2' });
    store.addCode({ code: 'const ok = true;', language: 'typescript' });
    store.addChart({ chartType: 'pie' });

    const mediaImports = importMediaFiles([pngFile, mp4File, glbFile, gltfFile]);
    expect(mediaImports).toHaveLength(4);
    const placedMediaIds = store.registerImportedAssets(mediaImports, true);
    expect(placedMediaIds).toHaveLength(4);

    // Import external script & attach to first shape
    const importedScripts = importScriptFiles([scriptFile]);
    expect(importedScripts).toHaveLength(1);
    const scrReg = store.registerScriptFromSource({
      sourceCode: importedScripts[0].sourceCode,
      fallbackName: 'Custom Bob',
      assetRecord: importedScripts[0].assetRecord,
      status: importedScripts[0].status,
      sourcePath: importedScripts[0].filePath,
    });
    store.applyScriptToObjects([placedMediaIds[0]], scrReg.id);

    // Save custom easing & animation presets
    store.saveCustomEasingPreset('Roundtrip Curve', {
      preset: 'custom',
      x1: 0.15,
      y1: 0.85,
      x2: 0.45,
      y2: 1.0,
    });

    const projectBefore = useProjectStore.getState().project;
    const typesPresent = new Set(
      Object.values(projectBefore.objects).map((o) => o.type),
    );
    expect(typesPresent).toEqual(
      new Set([
        'shape',
        'container',
        'text',
        'math',
        'code',
        'chart',
        'image',
        'video',
        'model3d',
      ]),
    );

    // 1. Save as .slv, move media files -> verify Media Offline on ALL external media -> Relink!
    const slvPath = path.join(tempDir, 'all_objects.slv');
    saveSlvToFile(projectBefore, slvPath, 'unsaved');

    for (const f of ['hero.png', 'clip.mp4', 'cube.glb', 'ext_cube.gltf', 'ext_cube.bin', 'custom_bob.slv.js']) {
      fs.renameSync(path.join(mediaDir, f), path.join(movedDir, f));
    }

    const openedBroken = openProjectFromFile(slvPath);
    expect(openedBroken.format).toBe('slv');
    const offlineIds = Object.values(openedBroken.assetStatuses)
      .filter((s) => !s.online)
      .map((s) => s.assetId);
    expect(offlineIds.length).toBe(5); // png + mp4 + glb + gltf + script

    const relinked = relinkMissingAssetsInDirectory({
      project: openedBroken.project,
      missingAssetIds: offlineIds,
      searchFolder: movedDir,
      currentProjectPath: slvPath,
    });
    expect(relinked.relinkedIds).toHaveLength(5);
    for (const st of Object.values(relinked.assetStatuses)) {
      expect(st.online).toBe(true);
    }

    // Apply relinked asset records onto project and save as self-contained .slvz package!
    const restoredProject = structuredClone(openedBroken.project);
    Object.assign(restoredProject.assets, relinked.updatedAssets);
    const slvzPath = path.join(tempDir, 'all_objects.slvz');
    saveSlvzPackageToFile(restoredProject, slvzPath, slvPath);

    // Verify ZIP entries contain assets + .gltf external .bin + scripts/
    const zipEntries = unzipSync(new Uint8Array(fs.readFileSync(slvzPath)));
    const entryNames = Object.keys(zipEntries);
    expect(entryNames.some((n) => n.endsWith('hero.png'))).toBe(true);
    expect(entryNames.some((n) => n.endsWith('clip.mp4'))).toBe(true);
    expect(entryNames.some((n) => n.endsWith('cube.glb'))).toBe(true);
    expect(entryNames.some((n) => n.endsWith('ext_cube.gltf'))).toBe(true);
    expect(entryNames.some((n) => n.endsWith('ext_cube.bin'))).toBe(true);
    expect(entryNames.some((n) => n.startsWith('scripts/'))).toBe(true);

    // Delete movedDir completely to prove .slvz is 100% self-contained!
    fs.rmSync(movedDir, { recursive: true, force: true });

    const openedPkg = openProjectFromFile(slvzPath);
    expect(openedPkg.format).toBe('slvz');
    expect(Object.keys(openedPkg.project.objects)).toHaveLength(
      Object.keys(projectBefore.objects).length,
    );
    expect(openedPkg.project.scripts).toHaveLength(1);
    expect(openedPkg.project.easingPresets).toHaveLength(1);
    for (const st of Object.values(openedPkg.assetStatuses)) {
      expect(st.online).toBe(true);
      expect(fs.existsSync(st.resolvedPath)).toBe(true);
    }

    // Verify one-way constraint (.slvz -> .slv forbidden per SPEC §1.3)
    expect(() =>
      saveSlvToFile(openedPkg.project, path.join(tempDir, 'illegal.slv'), 'slvz'),
    ).toThrow(/SPEC §1\.3/);
  });
});
