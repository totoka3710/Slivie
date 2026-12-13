import { zipSync, strToU8 } from 'fflate';
import { createTestPngBuffer } from './syntheticMedia';

/**
 * Generates a valid 16-bit mono PCM WAV buffer with a pure sine tone of `durationSec`.
 */
export function createTestWavBuffer(
  durationSec = 0.6,
  sampleRate = 16000,
  freqHz = 440,
): Buffer {
  const numSamples = Math.max(160, Math.round(durationSec * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20);  // PCM = 1
  buf.writeUInt16LE(1, 22);  // Mono = 1
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byteRate
  buf.writeUInt16LE(2, 32);  // blockAlign
  buf.writeUInt16LE(16, 34); // bitsPerSample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const sample = Math.round(Math.sin(2 * Math.PI * freqHz * t) * 14000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

/**
 * Builds a rich, spec-compliant synthetic OOXML `.pptx` buffer exercising:
 * - Slide 1 (Click wait AP 1):
 *   - `!!morphBadge` (red ellipse at left)
 *   - `a16:creationId` `{11111111-2222-3333-4444-555555555555}` card ("Step One")
 *   - SmartArt #1 (`ppt/diagrams/drawing1.xml` with custom `<a:custGeom>` Bezier chevron + text + arrow)
 *   - Crisp SVG (`<asvg:svgBlip>`) + cropped PNG (`<a:srcRect>`)
 *   - `<p:timing>` with embedded WAV narration, `<p:animEffect filter="wipe(right)">` (approximated), `<p:animMotion>`, `<p:animRot>`
 * - Slide 2 (`<p159:morph>`, `advClick="0" advTm="0"` automatic progression — NO AP stop!):
 *   - `!!morphBadge` morphs from red ellipse -> green 5-point star at center (vertex path morphing!)
 *   - `{11111111-2222-3333-4444-555555555555}` morphs to center ("Step Two")
 * - Slide 3 (`<p159:morph>`, Click wait AP 2):
 *   - `!!morphBadge` morphs to blue 5-point star at right
 *   - `{11111111-2222-3333-4444-555555555555}` morphs to bottom ("Step Three")
 *   - SmartArt #2 (`ppt/diagrams/data2.xml` + `layout2.xml` Cycle topology without `drawing2.xml`)
 *   - `<p:contentPart>` hand-drawn ink (SPEC §1.4 Non-Goal -> reported as unsupported)
 */
export function createComprehensiveSyntheticPptxBuffer(): Buffer {
  const entries: Record<string, Uint8Array> = {};

  entries['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Default Extension="svg" ContentType="image/svg+xml"/>
  <Default Extension="wav" ContentType="audio/wav"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slides/slide3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
</Types>`);

  entries['_rels/.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`);

  entries['ppt/presentation.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
                xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster1"/></p:sldMasterIdLst>
  <p:sldIdLst>
    <p:sldId id="256" r:id="rIdSlide1"/>
    <p:sldId id="257" r:id="rIdSlide2"/>
    <p:sldId id="258" r:id="rIdSlide3"/>
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`);

  entries['ppt/_rels/presentation.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rIdSlide1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rIdSlide2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>
  <Relationship Id="rIdSlide3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide3.xml"/>
</Relationships>`);

  entries['ppt/theme/theme1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Slivie Test Theme">
  <a:themeElements>
    <a:clrScheme name="SlivieScheme">
      <a:dk1><a:srgbClr val="0F172A"/></a:dk1>
      <a:lt1><a:srgbClr val="F8FAFC"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
      <a:lt2><a:srgbClr val="E2E8F0"/></a:lt2>
      <a:accent1><a:srgbClr val="38BDF8"/></a:accent1>
      <a:accent2><a:srgbClr val="F97316"/></a:accent2>
      <a:accent3><a:srgbClr val="10B981"/></a:accent3>
      <a:accent4><a:srgbClr val="A855F7"/></a:accent4>
      <a:accent5><a:srgbClr val="EC4899"/></a:accent5>
      <a:accent6><a:srgbClr val="EAB308"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
      <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="SlivieFonts">
      <a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Yu Gothic UI"/></a:majorFont>
      <a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface="Yu Gothic UI"/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="SlivieFmt">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`);

  entries['ppt/slideMasters/slideMaster1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
             xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
             xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="101828"/></a:solidFill></p:bgPr></p:bg>
    <p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>
  </p:cSld>
  <p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rIdLayout1"/></p:sldLayoutIdLst>
</p:sldMaster>`);

  entries['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdTheme1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`);

  entries['ppt/slideLayouts/slideLayout1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
             xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
             xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`);

  entries['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdMaster1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`);

  // Media Assets: PNG, SVG, WAV
  const brightCyanPng = createTestPngBuffer(64, 64, () => [0, 220, 255, 255]);
  entries['ppt/media/image1.png'] = new Uint8Array(brightCyanPng);

  entries['ppt/media/badge.svg'] = strToU8(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" fill="#fbbf24"/></svg>`,
  );

  const narrationWav = createTestWavBuffer(0.75, 16000, 520);
  entries['ppt/media/narration1.wav'] = new Uint8Array(narrationWav);

  // SmartArt #1 (drawing1.xml + data1.xml)
  entries['ppt/diagrams/data1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <dgm:ptLst>
    <dgm:pt modelId="0" type="doc"/>
    <dgm:pt modelId="1"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Ingest</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="2"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Render</a:t></a:r></a:p></dgm:t></dgm:pt>
  </dgm:ptLst>
</dgm:dataModel>`);

  entries['ppt/diagrams/drawing1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram"
             xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <dsp:spTree>
    <dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr>
    <dsp:grpSpPr/>
    <dsp:sp modelId="{1}">
      <dsp:nvSpPr><dsp:cNvPr id="1" name="Chevron Step 1"/><dsp:cNvSpPr/></dsp:nvSpPr>
      <dsp:spPr>
        <a:xfrm><a:off x="0" y="127000"/><a:ext cx="1905000" cy="889000"/></a:xfrm>
        <a:custGeom>
          <a:avLst/>
          <a:gdLst><a:gd name="tip" fmla="*/ w 82 100"/></a:gdLst>
          <a:pathLst>
            <a:path w="1000" h="1000">
              <a:moveTo><a:pt x="0" y="0"/></a:moveTo>
              <a:lnTo><a:pt x="820" y="0"/></a:lnTo>
              <a:lnTo><a:pt x="1000" y="500"/></a:lnTo>
              <a:lnTo><a:pt x="820" y="1000"/></a:lnTo>
              <a:lnTo><a:pt x="0" y="1000"/></a:lnTo>
              <a:close/>
            </a:path>
          </a:pathLst>
        </a:custGeom>
        <a:solidFill><a:srgbClr val="0284C7"/></a:solidFill>
      </dsp:spPr>
      <dsp:txBody><a:bodyPr/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2000" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Ingest OOXML</a:t></a:r></a:p></dsp:txBody>
    </dsp:sp>
    <dsp:sp modelId="{conn}">
      <dsp:nvSpPr><dsp:cNvPr id="2" name="Process Arrow"/><dsp:cNvSpPr/></dsp:nvSpPr>
      <dsp:spPr>
        <a:xfrm><a:off x="2000000" y="381000"/><a:ext cx="444500" cy="381000"/></a:xfrm>
        <a:prstGeom prst="rightArrow"><a:avLst/></a:prstGeom>
        <a:solidFill><a:srgbClr val="38BDF8"/></a:solidFill>
      </dsp:spPr>
      <dsp:txBody><a:bodyPr/><a:p/></dsp:txBody>
    </dsp:sp>
    <dsp:sp modelId="{2}">
      <dsp:nvSpPr><dsp:cNvPr id="3" name="Chevron Step 2"/><dsp:cNvSpPr/></dsp:nvSpPr>
      <dsp:spPr>
        <a:xfrm><a:off x="2540000" y="127000"/><a:ext cx="1905000" cy="889000"/></a:xfrm>
        <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 20000"/></a:avLst></a:prstGeom>
        <a:solidFill><a:srgbClr val="7C3AED"/></a:solidFill>
      </dsp:spPr>
      <dsp:txBody><a:bodyPr/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2000" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>WebGL2 GPU</a:t></a:r></a:p></dsp:txBody>
    </dsp:sp>
  </dsp:spTree>
</dsp:drawing>`);

  // SmartArt #2 (data2.xml + layout2.xml WITHOUT drawing2.xml -> algorithmic Cycle decomposition!)
  entries['ppt/diagrams/data2.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <dgm:ptLst>
    <dgm:pt modelId="0" type="doc"/>
    <dgm:pt modelId="10" type="node"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Parse</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="11" type="node"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Unify</a:t></a:r></a:p></dgm:t></dgm:pt>
    <dgm:pt modelId="12" type="node"><dgm:t><a:bodyPr/><a:p><a:r><a:t>Animate</a:t></a:r></a:p></dgm:t></dgm:pt>
  </dgm:ptLst>
  <dgm:cxnLst>
    <dgm:cxn modelId="20" type="parOf" srcId="0" destId="10"/>
    <dgm:cxn modelId="21" type="parOf" srcId="0" destId="11"/>
    <dgm:cxn modelId="22" type="parOf" srcId="0" destId="12"/>
  </dgm:cxnLst>
</dgm:dataModel>`);

  entries['ppt/diagrams/layout2.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<dgm:layoutDef xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"
               uniqueId="urn:microsoft.com/office/officeart/2005/8/layout/cycle1">
  <dgm:layoutNode name="diagram"><dgm:alg type="cyc"/></dgm:layoutNode>
</dgm:layoutDef>`);

  entries['ppt/ink/ink1.xml'] = strToU8(`<ink xmlns="http://www.w3.org/2003/InkML"><trace>0 0, 100 100</trace></ink>`);

  // SLIDE 1: Click-wait AP 1, !!morphBadge (red ellipse), creationId card, SmartArt #1, SVG+PNG, WAV + timing
  entries['ppt/slides/slide1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:a16="http://schemas.microsoft.com/office/drawing/2014/main"
       xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main"
       xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"
       xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="10" name="!!morphBadge"/>
          <p:cNvSpPr/><p:nvPr/>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="635000" y="1905000"/><a:ext cx="1905000" cy="1905000"/></a:xfrm>
          <a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="EF4444"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="11" name="Milestone Card">
            <a:extLst><a:ext uri="{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}">
              <a16:creationId id="{11111111-2222-3333-4444-555555555555}"/>
            </a:ext></a:extLst>
          </p:cNvPr>
          <p:cNvSpPr/><p:nvPr/>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="3810000" y="635000"/><a:ext cx="4445000" cy="1143000"/></a:xfrm>
          <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 15000"/></a:avLst></a:prstGeom>
          <a:solidFill><a:srgbClr val="1D4ED8"/></a:solidFill>
          <a:ln w="25400"><a:solidFill><a:srgbClr val="93C5FD"/></a:solidFill></a:ln>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="2800" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Step One</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="12" name="Pipeline SmartArt"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="3810000" y="4445000"/><a:ext cx="4572000" cy="1270000"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
            <dgm:relIds r:dm="rIdData1"/>
          </a:graphicData>
        </a:graphic>
        <p:extLst><p:ext uri="{05C60535-1F16-4FD2-B633-F4F36F0B64E0}"><dsp:drawing r:id="rIdDraw1"/></p:ext></p:extLst>
      </p:graphicFrame>
      <p:pic>
        <p:nvPicPr><p:cNvPr id="13" name="Vector Badge SVG"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr>
        <p:blipFill>
          <a:blip r:embed="rIdPng1">
            <a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip r:embed="rIdSvg1"/></a:ext></a:extLst>
          </a:blip>
          <a:srcRect l="5000" t="5000" r="0" b="0"/>
          <a:stretch><a:fillRect/></a:stretch>
        </p:blipFill>
        <p:spPr>
          <a:xfrm><a:off x="9525000" y="635000"/><a:ext cx="1270000" cy="1270000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
      </p:pic>
      <p:pic>
        <p:nvPicPr>
          <p:cNvPr id="14" name="Narration Audio 1"/>
          <p:cNvPicPr/>
          <p:nvPr><a:audioFile r:link="rIdWav1"/></p:nvPr>
        </p:nvPicPr>
        <p:blipFill><a:blip r:embed="rIdPng1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr><a:xfrm><a:off x="0" y="-1200000"/><a:ext cx="300000" cy="300000"/></a:xfrm><a:prstGeom prst="rect"/></p:spPr>
      </p:pic>
    </p:spTree>
  </p:cSld>
  <p:timing>
    <p:tnLst>
      <p:par>
        <p:cTn id="1" dur="indefinite" nodeType="tmRoot">
          <p:childTnLst>
            <p:seq>
              <p:cTn id="2" dur="indefinite" nodeType="mainSeq">
                <p:childTnLst>
                  <p:par>
                    <p:cTn id="3" fill="hold">
                      <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                      <p:childTnLst>
                        <p:par>
                          <p:cTn id="4" nodeType="withEffect">
                            <p:stCondLst><p:cond delay="0"/></p:stCondLst>
                            <p:childTnLst>
                              <p:cmd type="call" cmd="playFrom(0.0)">
                                <p:cBhvr><p:cTn id="5" dur="750" fill="hold"/><p:tgtEl><p:spTgt spid="14"/></p:tgtEl></p:cBhvr>
                              </p:cmd>
                              <p:animEffect transition="in" filter="wipe(right)">
                                <p:cBhvr><p:cTn id="6" dur="500"/><p:tgtEl><p:spTgt spid="13"/></p:tgtEl></p:cBhvr>
                              </p:animEffect>
                            </p:childTnLst>
                          </p:cTn>
                        </p:par>
                      </p:childTnLst>
                    </p:cTn>
                  </p:par>
                </p:childTnLst>
              </p:cTn>
            </p:seq>
            <p:audio>
              <p:cMediaNode vol="85000">
                <p:cTn id="7" display="0"/>
                <p:tgtEl><p:spTgt spid="14"/></p:tgtEl>
              </p:cMediaNode>
            </p:audio>
          </p:childTnLst>
        </p:cTn>
      </p:par>
    </p:tnLst>
  </p:timing>
</p:sld>`);

  entries['ppt/slides/_rels/slide1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rIdPng1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/>
  <Relationship Id="rIdSvg1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/badge.svg"/>
  <Relationship Id="rIdWav1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/audio" Target="../media/narration1.wav"/>
  <Relationship Id="rIdData1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data1.xml"/>
  <Relationship Id="rIdDraw1" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/>
</Relationships>`);

  // SLIDE 2: Morph + advClick="0" advTm="0" (Auto-Advance without AP stop!)
  entries['ppt/slides/slide2.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
       xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
       xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main"
       xmlns:a16="http://schemas.microsoft.com/office/drawing/2014/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="20" name="!!morphBadge"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm rot="2700000"><a:off x="5143500" y="2476500"/><a:ext cx="1905000" cy="1905000"/></a:xfrm>
          <a:prstGeom prst="star5"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="22C55E"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="21" name="Renamed Card On Slide 2">
            <a:extLst><a:ext uri="{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}">
              <a16:creationId id="{11111111-2222-3333-4444-555555555555}"/>
            </a:ext></a:extLst>
          </p:cNvPr>
          <p:cNvSpPr/><p:nvPr/>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="3810000" y="2540000"/><a:ext cx="4445000" cy="1143000"/></a:xfrm>
          <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 15000"/></a:avLst></a:prstGeom>
          <a:solidFill><a:srgbClr val="0F766E"/></a:solidFill>
          <a:ln w="25400"><a:solidFill><a:srgbClr val="5EEAD4"/></a:solidFill></a:ln>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3200" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Step Two</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <mc:AlternateContent>
    <mc:Choice Requires="p159">
      <p:transition spd="slow" p14:dur="1000" advClick="0" advTm="0">
        <p159:morph option="byObject"/>
      </p:transition>
    </mc:Choice>
    <mc:Fallback>
      <p:transition spd="slow" advClick="0" advTm="0"><p:fade/></p:transition>
    </mc:Fallback>
  </mc:AlternateContent>
</p:sld>`);

  entries['ppt/slides/_rels/slide2.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`);

  // SLIDE 3: Morph + Click-Wait AP 2 + SmartArt #2 (Cycle dataModel) + Ink (Non-Goal)
  entries['ppt/slides/slide3.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
       xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
       xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
       xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"
       xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"
       xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main"
       xmlns:a16="http://schemas.microsoft.com/office/drawing/2014/main"
       xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="30" name="!!morphBadge"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm rot="5400000"><a:off x="9525000" y="1905000"/><a:ext cx="1905000" cy="1905000"/></a:xfrm>
          <a:prstGeom prst="star5"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="3B82F6"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="31" name="Final Card">
            <a:extLst><a:ext uri="{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}">
              <a16:creationId id="{11111111-2222-3333-4444-555555555555}"/>
            </a:ext></a:extLst>
          </p:cNvPr>
          <p:cNvSpPr/><p:nvPr/>
        </p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="3810000" y="4826000"/><a:ext cx="4445000" cy="1143000"/></a:xfrm>
          <a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 15000"/></a:avLst></a:prstGeom>
          <a:solidFill><a:srgbClr val="9333EA"/></a:solidFill>
          <a:ln w="25400"><a:solidFill><a:srgbClr val="E9D5FF"/></a:solidFill></a:ln>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="3600" b="1"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>Step Three</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:graphicFrame>
        <p:nvGraphicFramePr><p:cNvPr id="32" name="Cycle Architecture SmartArt"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
        <p:xfrm><a:off x="635000" y="635000"/><a:ext cx="2857500" cy="2857500"/></p:xfrm>
        <a:graphic>
          <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram">
            <dgm:relIds r:dm="rIdData2" r:lo="rIdLayoutDiagram2"/>
          </a:graphicData>
        </a:graphic>
      </p:graphicFrame>
      <p:contentPart r:id="rIdInk1">
        <p14:nvContentPartPr><p14:cNvPr id="99" name="手書きメモ インク 1"/><p14:cNvContentPartPr/><p14:nvPr/></p14:nvContentPartPr>
      </p:contentPart>
    </p:spTree>
  </p:cSld>
  <mc:AlternateContent>
    <mc:Choice Requires="p159">
      <p:transition spd="slow" p14:dur="1000">
        <p159:morph option="byObject"/>
      </p:transition>
    </mc:Choice>
    <mc:Fallback>
      <p:transition spd="slow"><p:fade/></p:transition>
    </mc:Fallback>
  </mc:AlternateContent>
</p:sld>`);

  entries['ppt/slides/_rels/slide3.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdLayout1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rIdData2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData" Target="../diagrams/data2.xml"/>
  <Relationship Id="rIdLayoutDiagram2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramLayout" Target="../diagrams/layout2.xml"/>
  <Relationship Id="rIdInk1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../ink/ink1.xml"/>
</Relationships>`);

  return Buffer.from(zipSync(entries, { level: 6 }));
}
