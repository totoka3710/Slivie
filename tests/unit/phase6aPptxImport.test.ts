import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { importPptxFromFile } from '../../src/main/pptx/pptxImporter';
import {
  openProjectFromFile,
  saveSlvToFile,
  saveSlvzPackageToFile,
} from '../../src/main/projectIO';
import {
  createInitialPlaybackEvaluationState,
  evaluateProjectAtTime,
  releaseWaitingActionPoint,
  stepPlaybackState,
} from '../../src/renderer/engine/evaluator/TimelineEvaluator';
import {
  ChartObject,
  ImageObject,
  MathObject,
  ShapeObject,
  TextObject,
  validateProject,
} from '../../src/shared/schema/project';
import { createComprehensiveSyntheticPptxBuffer } from '../helpers/syntheticPptx';
import { unzipSync, zipSync, strToU8 } from 'fflate';

describe('Phase 6A: OOXML (.pptx) Importer, Morph Unification, SmartArt Decomposition & Real Asset Verification', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-unit-p6a-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('unifies !! and a16:creationId Morph objects across advClick="0" auto-advance chains without duplicating SceneObjects', () => {
    const pptxPath = path.join(tempDir, 'synthetic_morph_smartart.pptx');
    fs.writeFileSync(pptxPath, createComprehensiveSyntheticPptxBuffer());

    const mediaDir = path.join(tempDir, 'extracted_media');
    const { project, assetStatuses, report } = importPptxFromFile(pptxPath, {
      extractMediaDir: mediaDir,
    });

    expect(() => validateProject(project)).not.toThrow();
    expect(project.settings.width).toBe(1920);
    expect(project.settings.height).toBe(1080);
    expect(project.settings.background).toEqual({
      type: 'solid',
      color: '#101828',
      opacity: 1,
    });

    // 3 slides: Slide 1 (AP), Slide 2 (advClick="0" auto-advance -> NO AP!), Slide 3 (AP)
    expect(report.slideCount).toBe(3);
    expect(report.clickWaitSlideCount).toBe(2);
    expect(report.autoAdvanceSlideCount).toBe(1);
    expect(report.actionPointCount).toBe(2);
    expect(project.actionPoints).toHaveLength(2);
    expect(project.actionPoints[0].name).toBe('Slide 1');
    expect(project.actionPoints[1].name).toBe('Slide 3');
    expect(report.slides[1].autoAdvance).toBe(true);
    expect(report.slides[1].actionPointId).toBeNull();

    // Verify `!!morphBadge` appears ONLY ONCE in project.objects despite spanning Slides 1, 2, and 3!
    const badgeObjects = Object.values(project.objects).filter(
      (o) => o.name === '!!morphBadge',
    );
    expect(badgeObjects).toHaveLength(1);
    const badge = badgeObjects[0] as ShapeObject;
    expect(badge.type).toBe('shape');
    // Upgraded to custom Bezier path with morphTargetPath (ellipse -> 5-point star!)
    expect(badge.primitive).toBe('custom');
    expect(badge.bezierPath?.vertices.length).toBeGreaterThanOrEqual(4);
    expect(badge.morphTargetPath?.vertices.length).toBe(10);

    // Verify `a16:creationId` card appears ONLY ONCE in project.objects despite changing name & text on Slides 2 & 3!
    const cardObjects = Object.values(project.objects).filter(
      (o) => o.name === 'Milestone Card',
    );
    expect(cardObjects).toHaveLength(1);
    const card = cardObjects[0] as TextObject;
    expect(card.type).toBe('text');

    // Only 1 ObjectClip per unified object, spanning from Slide 1 to Slide 3 end!
    const badgeObjectClips = Object.values(project.clips).filter(
      (c) => c.kind === 'object' && c.objectId === badge.id,
    );
    expect(badgeObjectClips).toHaveLength(1);

    // 2 Morph transitions (Slide 1->2 and Slide 2->3) * 2 unified objects = 4 unified Morph continuations
    expect(report.morphTransitionSlideCount).toBe(2);
    expect(report.unifiedMorphObjectCount).toBe(4);
    expect(report.morphAnimationClipCount).toBe(4);

    // Evaluate timeline states across Slide 1 -> Slide 2 (auto-advance) -> Slide 3
    const tAp1 = project.actionPoints[0].time;
    const tSlide2Arrive = report.slides[1].bodyStartTime;
    const tAp2 = project.actionPoints[1].time;
    const tMid12 = (report.slides[1].startTime + tSlide2Arrive) * 0.5;

    const snap1 = evaluateProjectAtTime(project, tAp1);
    const snapMid = evaluateProjectAtTime(project, tMid12);
    const snap2 = evaluateProjectAtTime(project, tSlide2Arrive);
    const snap3 = evaluateProjectAtTime(project, tAp2);

    const card1 = snap1.objects[card.id] as TextObject;
    const card2 = snap2.objects[card.id] as TextObject;
    const card3 = snap3.objects[card.id] as TextObject;
    expect(card1.content).toBe('Step One');
    expect(card2.content).toBe('Step Two');
    expect(card3.content).toBe('Step Three');
    expect(card2.transform.y).toBeGreaterThan(card1.transform.y + 200);
    expect(card3.transform.y).toBeGreaterThan(card2.transform.y + 200);

    const badge1 = snap1.objects[badge.id] as ShapeObject;
    const badgeMid = snapMid.objects[badge.id] as ShapeObject;
    const badge2 = snap2.objects[badge.id] as ShapeObject;
    const badge3 = snap3.objects[badge.id] as ShapeObject;
    expect(badge1.morphProgress).toBeCloseTo(0, 2);
    expect(badgeMid.morphProgress).toBeGreaterThan(0.15);
    expect(badgeMid.morphProgress).toBeLessThan(0.85);
    expect(badge2.morphProgress).toBeCloseTo(1, 2);
    expect(badge3.transform.x).toBeGreaterThan(badge2.transform.x + 400);

    // Verify Rehearsal Playback stops at AP 1, and after 1 click auto-advances across Slide 2 straight to AP 2!
    let pb = createInitialPlaybackEvaluationState(0, 'rehearsal');
    pb.status = 'playing';
    for (let step = 0; step < 60 && pb.status !== 'waiting_at_ap'; step++) {
      pb = stepPlaybackState(project, pb, 0.05);
    }
    expect(pb.status).toBe('waiting_at_ap');
    expect(pb.waitingApId).toBe(project.actionPoints[0].id);

    // Release AP 1 -> should NOT stop on Slide 2 (advClick="0"), stopping only at AP 2 (Slide 3)!
    pb = releaseWaitingActionPoint(project, pb);
    for (let step = 0; step < 120 && pb.status !== 'waiting_at_ap'; step++) {
      pb = stepPlaybackState(project, pb, 0.05);
    }
    expect(pb.status).toBe('waiting_at_ap');
    expect(pb.waitingApId).toBe(project.actionPoints[1].id);

    // Verify all assets are online
    for (const ast of Object.values(project.assets)) {
      expect(assetStatuses[ast.id]?.online).toBe(true);
    }
  });

  it('decomposes SmartArt (both dsp:drawing custom Bezier shapes and dgm:dataModel topological layouts), media, timing & saves .slv / .slvz', () => {
    const pptxPath = path.join(tempDir, 'synthetic_smartart_io.pptx');
    fs.writeFileSync(pptxPath, createComprehensiveSyntheticPptxBuffer());

    const { project, report } = importPptxFromFile(pptxPath, {
      extractMediaDir: path.join(tempDir, 'media_io'),
    });

    // 2 SmartArt diagrams decomposed:
    // #1 via drawing1.xml (custom Bezier chevron + roundedRect + rightArrow connector + 2 texts)
    // #2 via data2.xml + layout2.xml Cycle topology (3 ellipse nodes + 3 texts + 3 arrow connectors)
    expect(report.decomposedSmartArtCount).toBe(2);
    expect(report.smartArtSummaries).toHaveLength(2);
    expect(report.smartArtSummaries[0].sourceMode).toBe('drawingXml');
    expect(report.smartArtSummaries[0].generatedShapeCount).toBe(2);
    expect(report.smartArtSummaries[0].generatedTextCount).toBe(2);
    expect(report.smartArtSummaries[0].generatedConnectorCount).toBe(1);

    expect(report.smartArtSummaries[1].sourceMode).toBe('dataModelLayout');
    expect(report.smartArtSummaries[1].generatedShapeCount).toBe(3);
    expect(report.smartArtSummaries[1].generatedTextCount).toBe(3);
    expect(report.smartArtSummaries[1].generatedConnectorCount).toBe(3);

    // Custom <a:custGeom> Bezier path chevron was converted to normalized BezierPathData
    const customChevron = Object.values(project.objects).find(
      (o) => o.type === 'shape' && o.name === 'Chevron Step 1',
    ) as ShapeObject | undefined;
    expect(customChevron).toBeDefined();
    expect(customChevron?.primitive).toBe('custom');
    expect(customChevron?.bezierPath?.closed).toBe(true);
    expect(customChevron?.bezierPath?.vertices).toHaveLength(5);

    const allTexts = Object.values(project.objects)
      .filter((o): o is TextObject => o.type === 'text')
      .map((t) => t.content);
    expect(allTexts).toContain('Ingest OOXML');
    expect(allTexts).toContain('WebGL2 GPU');
    expect(allTexts).toContain('Parse');
    expect(allTexts).toContain('Unify');
    expect(allTexts).toContain('Animate');

    // Verify <asvg:svgBlip> preferred crisp SVG asset + <a:srcRect> image crop
    const svgPic = Object.values(project.objects).find(
      (o) => o.type === 'image' && o.name === 'Vector Badge SVG',
    ) as ImageObject | undefined;
    expect(svgPic).toBeDefined();
    expect(project.assets[svgPic!.assetId]?.mimeType).toBe('image/svg+xml');
    expect(svgPic?.crop.left).toBeCloseTo(0.05, 3);
    expect(svgPic?.crop.top).toBeCloseTo(0.05, 3);

    // Verify WAV audio clip & speaker icon suppression
    expect(report.audioClipCount).toBe(1);
    const speakerPics = Object.values(project.objects).filter(
      (o) => o.name === 'Narration Audio 1',
    );
    expect(speakerPics).toHaveLength(0);

    // Verify Conversion Report notices: approximated wipe(right) + unsupported Ink Non-Goal
    expect(report.approximatedCount).toBeGreaterThanOrEqual(1);
    expect(report.unsupportedCount).toBe(1);
    expect(
      report.notices.some(
        (n) =>
          n.severity === 'approximated' &&
          n.sourceFeature.includes('wipe(right)'),
      ),
    ).toBe(true);
    expect(
      report.notices.some(
        (n) => n.severity === 'unsupported' && n.category === 'ink',
      ),
    ).toBe(true);

    // Round-trip save & reload as external-reference .slv and self-contained .slvz package!
    const slvOut = path.join(tempDir, 'imported_saved.slv');
    saveSlvToFile(project, slvOut, 'unsaved');
    const loadedSlv = openProjectFromFile(slvOut);
    expect(Object.keys(loadedSlv.project.objects)).toHaveLength(
      Object.keys(project.objects).length,
    );
    for (const id of Object.keys(loadedSlv.project.assets)) {
      expect(loadedSlv.assetStatuses[id]?.online).toBe(true);
    }

    const slvzOut = path.join(tempDir, 'imported_packaged.slvz');
    saveSlvzPackageToFile(project, slvzOut, slvOut);
    const loadedSlvz = openProjectFromFile(slvzOut);
    expect(loadedSlvz.format).toBe('slvz');
    for (const id of Object.keys(loadedSlvz.project.assets)) {
      expect(loadedSlvz.assetStatuses[id]?.online).toBe(true);
    }
  });

  it('imports real test_assets/test1.pptx (85 slides, Morph, 130 WAV narrations, PNG/SVG, OMML Math & <p:timing>) accurately without error', () => {
    const test1Path = path.resolve(__dirname, '../../test_assets/test1.pptx');
    expect(fs.existsSync(test1Path)).toBe(true);

    const mediaDir = path.join(tempDir, 'test1_media');
    const { project, assetStatuses, report } = importPptxFromFile(test1Path, {
      extractMediaDir: mediaDir,
    });

    expect(() => validateProject(project)).not.toThrow();

    // 16:10 slide size (12192000 x 7620000 EMU -> 1920 x 1200 px) & dark master background (#000000)
    expect(project.settings.width).toBe(1920);
    expect(project.settings.height).toBe(1200);
    expect(project.settings.background).toEqual({
      type: 'solid',
      color: '#000000',
      opacity: 1,
    });

    // All 85 slides in test1.pptx have advClick="0" (voice-synchronized automatic progression -> 0 AP stops!)
    expect(report.slideCount).toBe(85);
    expect(report.autoAdvanceSlideCount).toBe(85);
    expect(report.clickWaitSlideCount).toBe(0);
    expect(report.actionPointCount).toBe(0);
    expect(project.sectionMarkers).toHaveLength(85);

    // 84 consecutive Morph transitions with massive object unification (preventing duplicate sprawl!)
    expect(report.morphTransitionSlideCount).toBe(84);
    expect(report.unifiedMorphObjectCount).toBeGreaterThan(800);
    expect(report.morphAnimationClipCount).toBeGreaterThan(200);

    // 130 embedded WAV narration triggers + <p:timing> animations
    expect(report.audioClipCount).toBe(130);
    expect(report.timingAnimationClipCount).toBeGreaterThan(80);
    expect(project.settings.duration).toBeGreaterThan(250);

    // 83 OMML <a14:m> math instances across consecutive Morph slides unified into 19 unique LaTeX MathObjects!
    const mathObjects = Object.values(project.objects).filter(
      (o): o is MathObject => o.type === 'math',
    );
    expect(mathObjects.length).toBe(19);
    expect(
      mathObjects.some(
        (m) => m.latex.includes('\\frac') || m.latex.includes('\\sqrt'),
      ),
    ).toBe(true);

    // PNG, SVG & WAV media extracted and 100% online (16 crisp SVGs preferred over raster PNG fallbacks, OMML math preferred over fallback PNGs)
    expect(report.mediaCountsByExtension['.wav']).toBe(130);
    expect(report.mediaCountsByExtension['.png']).toBeGreaterThanOrEqual(1);
    expect(report.mediaCountsByExtension['.svg']).toBe(16);
    for (const [id] of Object.entries(project.assets)) {
      expect(assetStatuses[id]?.online).toBe(true);
    }

    // Evaluate timeline across early, middle, and late timestamps cleanly
    for (const sampleTime of [0.5, 12.0, 60.0, 180.0, project.settings.duration - 1]) {
      const snap = evaluateProjectAtTime(project, sampleTime);
      expect(snap.activeObjectIds.size).toBeGreaterThan(0);
    }
  });

  it('imports real test_assets/test2.pptx (72 slides, hybrid AP + advClick="0" Morph chains, Charts, PNG/SVG/WDP & Ink report) accurately without error', () => {
    const test2Path = path.resolve(__dirname, '../../test_assets/test2.pptx');
    expect(fs.existsSync(test2Path)).toBe(true);

    const mediaDir = path.join(tempDir, 'test2_media');
    const { project, assetStatuses, report } = importPptxFromFile(test2Path, {
      extractMediaDir: mediaDir,
    });

    expect(() => validateProject(project)).not.toThrow();

    // 16:9 slide size (12192000 x 6858000 EMU -> 1920 x 1080 px) & dark master background via tx1->dk1 clrMap
    expect(project.settings.width).toBe(1920);
    expect(project.settings.height).toBe(1080);
    expect(project.settings.background).toEqual({
      type: 'solid',
      color: '#000000',
      opacity: 1,
    });

    // 72 slides: 37 click-wait AP slides + 35 advClick="0" automatic chained slides
    expect(report.slideCount).toBe(72);
    expect(report.autoAdvanceSlideCount).toBe(35);
    expect(report.clickWaitSlideCount).toBe(37);
    expect(report.actionPointCount).toBe(37);
    expect(project.actionPoints).toHaveLength(37);

    // Slide 1 = AP 1, Slide 2 & Slide 3 = advClick="0" (no AP), Slide 4 = AP 2!
    expect(report.slides[0].autoAdvance).toBe(false);
    expect(report.slides[1].autoAdvance).toBe(true);
    expect(report.slides[2].autoAdvance).toBe(true);
    expect(report.slides[3].autoAdvance).toBe(false);
    expect(project.actionPoints[0].name).toBe('Slide 1');
    expect(project.actionPoints[1].name).toBe('Slide 4');

    // 57 consecutive-slide Morph transitions (Slide 1's own morph tag has no predecessor, leaving 57 inter-slide Morph transitions)
    expect(report.morphTransitionSlideCount).toBe(57);
    expect(report.unifiedMorphObjectCount).toBeGreaterThan(350);

    // Native OOXML Charts (6 consecutive Morph slides sharing identical dataset unified into 1 editable band ChartObject!)
    const chartObjects = Object.values(project.objects).filter(
      (o): o is ChartObject => o.type === 'chart',
    );
    expect(chartObjects).toHaveLength(1);
    expect(chartObjects[0].chartType).toBe('band');
    expect(chartObjects[0].tableData.length).toBeGreaterThanOrEqual(5);

    // WDP artistic layer & Slide 62 hand-drawn Ink Non-Goal reported in conversion notices
    expect(report.mediaCountsByExtension['.wdp']).toBeGreaterThanOrEqual(1);
    expect(report.unsupportedCount).toBe(2);
    expect(
      report.notices.filter((n) => n.category === 'ink'),
    ).toHaveLength(2);

    for (const [id] of Object.entries(project.assets)) {
      expect(assetStatuses[id]?.online).toBe(true);
    }

    const snapSlide1 = evaluateProjectAtTime(
      project,
      project.actionPoints[0].time,
    );
    expect(snapSlide1.activeObjectIds.size).toBeGreaterThan(0);
    const slide1Texts = Array.from(snapSlide1.activeObjectIds)
      .map((id) => snapSlide1.objects[id])
      .filter((o): o is TextObject => o?.type === 'text')
      .map((t) => t.content);
    expect(
      slide1Texts.some((txt) => txt.includes('Shoun Poster Finder')),
    ).toBe(true);
  });

  it('decodes standalone .wdp (HD Photo / JPEG XR) via Windows WIC, decomposes <a:tbl> tables, and converts pie/line charts', () => {
    // Extract real hdphoto1.wdp from test_assets/test2.pptx and embed it as a direct standalone <a:blip> (no PNG fallback!)
    const test2Zip = unzipSync(
      new Uint8Array(
        fs.readFileSync(
          path.resolve(__dirname, '../../test_assets/test2.pptx'),
        ),
      ),
    );
    const realWdpBytes = test2Zip['ppt/media/hdphoto1.wdp'];
    expect(realWdpBytes).toBeDefined();

    const baseSynthetic = unzipSync(
      new Uint8Array(createComprehensiveSyntheticPptxBuffer()),
    );
    baseSynthetic['ppt/media/standalone.wdp'] = realWdpBytes;
    baseSynthetic['ppt/charts/chart1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>GPU Engine Share</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:pieChart>
        <c:ser>
          <c:idx val="0"/>
          <c:tx><c:v>Share</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>WebGL2</c:v></c:pt><c:pt idx="1"><c:v>Audio</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:ptCount val="2"/><c:pt idx="0"><c:v>75</c:v></c:pt><c:pt idx="1"><c:v>25</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
      </c:pieChart>
    </c:plotArea>
    <c:legend/>
  </c:chart>
</c:chartSpace>`);

    baseSynthetic['ppt/slides/slide1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="50" name="Standalone WDP Photo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="rIdWdpOnly"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="3000000" cy="2000000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr>
      </p:pic>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="51" name="Spec Table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="4000000" y="500000"/><a:ext cx="4000000" cy="1800000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">
            <a:tbl>
              <a:tblGrid><a:gridCol w="2000000"/><a:gridCol w="2000000"/></a:tblGrid>
              <a:tr h="600000">
                <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Feature</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>
                <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Status</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>
              </a:tr>
              <a:tr h="600000">
                <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Morph</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>
                <a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Active</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>
              </a:tr>
            </a:tbl>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="52" name="Pie Share Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="4000000" y="2800000"/><a:ext cx="4000000" cy="3000000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">
            <c:chart r:id="rIdPie1"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>
    </p:spTree>
  </p:cSld>
</p:sld>`);

    baseSynthetic['ppt/slides/_rels/slide1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rIdWdpOnly" Type="http://schemas.microsoft.com/office/2007/relationships/hdphoto" Target="../media/standalone.wdp"/>
  <Relationship Id="rIdPie1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
</Relationships>`);

    const wdpPptxPath = path.join(tempDir, 'standalone_wdp_table_pie.pptx');
    fs.writeFileSync(wdpPptxPath, Buffer.from(zipSync(baseSynthetic)));

    const { project, assetStatuses, report } = importPptxFromFile(wdpPptxPath, {
      extractMediaDir: path.join(tempDir, 'wdp_media'),
    });

    const wdpImg = Object.values(project.objects).find(
      (o): o is ImageObject => o.type === 'image' && o.name === 'Standalone WDP Photo',
    );
    expect(wdpImg).toBeDefined();
    const wdpAsset = project.assets[wdpImg!.assetId];
    expect(wdpAsset.mimeType).toBe('image/png');
    expect(assetStatuses[wdpAsset.id]?.online).toBe(true);
    // Windows WIC decoded real dimensions (> 100x100) from hdphoto1.wdp!
    expect(wdpAsset.width).toBeGreaterThan(100);
    expect(wdpAsset.height).toBeGreaterThan(100);

    // Table decomposed into 4 cell TextObjects + Container
    const cellTexts = Object.values(project.objects)
      .filter((o): o is TextObject => o.type === 'text')
      .map((t) => t.content);
    expect(cellTexts).toContain('Feature');
    expect(cellTexts).toContain('Morph');
    expect(cellTexts).toContain('Active');

    // Pie chart converted with title & tableData
    const pie = Object.values(project.objects).find(
      (o): o is ChartObject => o.type === 'chart' && o.name === 'Pie Share Chart',
    );
    expect(pie?.chartType).toBe('pie');
    expect(pie?.title).toBe('GPU Engine Share');
    expect(report.mediaCountsByExtension['.wdp']).toBe(1);
  });
});
