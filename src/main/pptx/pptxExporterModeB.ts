import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { SlivieProject } from '@shared/schema/project';
import {
  ExportProgressEvent,
  ExportResult,
  PptxModeBExportOptions,
} from '@shared/schema/export';
import { PlaybackEvaluationState } from '@shared/evaluator/TimelineEvaluator';
import {
  resolveModeBIntervals,
  VideoExportSchedule,
  VideoTimelineSegment,
} from '@shared/export/exportSchedule';
import {
  encodeScheduledFramesToVideo,
  mixProjectAudioForSchedule,
  VideoFrameProvider,
} from '../export/videoExporter';
import { encodeRgbaToPng } from '../export/pngEncoder';
import {
  computeSlideEmuMetrics,
  deterministicCreationGuid,
  escapeXml,
  OoxmlPresentationBuilder,
  REL_TYPE,
  SlideRelEntry,
} from './ooxmlPackageBuilder';

export interface ModeBFrameProvider extends VideoFrameProvider {
  /** Optional PNG render for slide poster frame; falls back to encoding RGBA arrival frame */
  renderPosterPng?: (params: {
    evalState: PlaybackEvaluationState;
    width: number;
    height: number;
  }) => Promise<Uint8Array>;
}

/**
 * Exports a Slivie project as Mode B `.pptx` (Visual Full Fidelity — SPEC.md §8.2):
 * Each AP interval is rendered offline through the identical WebGL2Compositor +
 * evaluateProjectAtState pipeline, encoded with ffmpeg-static to H.264/AAC MP4,
 * and embedded full-bleed on each slide with Microsoft PowerPoint auto-play timing.
 */
export async function exportPptxModeB(params: {
  jobId: string;
  project: SlivieProject;
  outputPath: string;
  options?: PptxModeBExportOptions;
  frameProvider: ModeBFrameProvider;
  assetStatuses?: Record<string, AssetAvailabilityInfo>;
  currentProjectPath?: string | null;
  signal?: AbortSignal;
  onProgress?: (ev: ExportProgressEvent) => void;
}): Promise<ExportResult> {
  const {
    jobId,
    project,
    outputPath,
    options,
    frameProvider,
    assetStatuses,
    currentProjectPath,
    signal,
    onProgress,
  } = params;

  const outW = Math.max(
    2,
    Math.floor((options?.width ?? project.settings.width) / 2) * 2,
  );
  const outH = Math.max(
    2,
    Math.floor((options?.height ?? project.settings.height) / 2) * 2,
  );
  const fps = Math.max(
    1,
    Math.min(60, Math.round(options?.fps ?? Math.min(30, project.settings.fps))),
  );
  const crf = options?.crf ?? 20;
  const includeAudio = options?.includeAudio ?? true;
  const autoPlay = options?.autoPlay ?? true;

  const emit = (
    stage: ExportProgressEvent['stage'],
    percent: number,
    currentItem: number,
    totalItems: number,
    message: string,
  ): void => {
    onProgress?.({
      jobId,
      format: 'pptx-mode-b',
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      currentItem,
      totalItems,
      message,
    });
  };

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-pptx-modeb-'));

  try {
    const intervals = resolveModeBIntervals(project);
    const metrics = computeSlideEmuMetrics(outW, outH);

    emit(
      'preparing',
      4,
      0,
      intervals.length,
      `Preparing Mode B PPTX (${intervals.length} full-fidelity MP4 slide(s) @ ${outW}×${outH} ${fps}fps)...`,
    );

    const builder = new OoxmlPresentationBuilder({
      title: project.meta.name || 'Slivie Presentation',
      slideCxEmu: metrics.slideCxEmu,
      slideCyEmu: metrics.slideCyEmu,
    });

    let totalFramesEncoded = 0;
    let totalDurationSec = 0;
    let anySlideHasAudio = false;

    for (let i = 0; i < intervals.length; i++) {
      if (signal?.aborted) {
        emit('canceled', 0, i, intervals.length, 'PPTX Mode B export canceled.');
        return { canceled: true, jobId, format: 'pptx-mode-b' };
      }

      const interval = intervals[i];
      const slideNum = i + 1;
      const seg: VideoTimelineSegment = interval.isStaticArrival
        ? {
            kind: 'ap-hold',
            outStart: 0,
            outDuration: interval.outputDuration,
            timelineStart: interval.endTime,
            timelineEnd: interval.endTime,
            apId: interval.apId,
            apName: interval.name,
          }
        : {
            kind: 'play',
            outStart: 0,
            outDuration: interval.outputDuration,
            timelineStart: interval.startTime,
            timelineEnd: interval.endTime,
            apId: null,
            apName: null,
          };

      const intervalSchedule: VideoExportSchedule = {
        segments: [seg],
        totalDurationSeconds: interval.outputDuration,
        fps,
        totalFrames: Math.max(1, Math.round(interval.outputDuration * fps)),
      };

      // Mix audio intersecting this AP interval
      let wavBuf: Buffer | null = null;
      if (includeAudio && !interval.isStaticArrival) {
        const mixed = mixProjectAudioForSchedule({
          project,
          segments: [seg],
          totalDurationSeconds: interval.outputDuration,
          assetStatuses,
          currentProjectPath,
        });
        if (mixed.hasAudibleAudio && mixed.wavBuffer) {
          wavBuf = mixed.wavBuffer;
          anySlideHasAudio = true;
        }
      }

      const mp4TempPath = path.join(tempDir, `slide_${slideNum}.mp4`);
      const basePct = 6 + (i / Math.max(1, intervals.length)) * 84;
      const slicePct = 84 / Math.max(1, intervals.length);

      const encoded = await encodeScheduledFramesToVideo({
        outputPath: mp4TempPath,
        format: 'mp4',
        width: outW,
        height: outH,
        fps,
        crf,
        project,
        schedule: intervalSchedule,
        frameProvider,
        audioWavBuffer: wavBuf,
        signal,
        onFrameProgress: (done, total) => {
          emit(
            'rendering',
            basePct + (done / Math.max(1, total)) * slicePct * 0.92,
            slideNum,
            intervals.length,
            `Slide ${slideNum}/${intervals.length} (${interval.name}): frame ${done}/${total}...`,
          );
        },
      });

      totalFramesEncoded += encoded.frameCount;
      totalDurationSec += encoded.durationSeconds;

      // Capture poster PNG at arrival/start frame so PowerPoint displays crisp visual immediately
      const posterEvalState: PlaybackEvaluationState = {
        currentTime: interval.startTime,
        playbackMode: 'rehearsal',
        status: interval.apId ? 'waiting_at_ap' : 'stopped',
        waitingApId: interval.apId,
        apWaitElapsed: 0,
        releaseTransition: null,
      };

      let posterPng: Uint8Array;
      if (frameProvider.renderPosterPng) {
        posterPng = await frameProvider.renderPosterPng({
          evalState: posterEvalState,
          width: outW,
          height: outH,
        });
      } else {
        const posterRgba = await frameProvider.renderFrameRgba({
          evalState: posterEvalState,
          width: outW,
          height: outH,
        });
        posterPng = encodeRgbaToPng(
          posterRgba,
          outW,
          outH,
          frameProvider.pixelOrigin === 'webgl-bottom-up',
        );
      }

      const mp4Bytes = new Uint8Array(fs.readFileSync(mp4TempPath));
      const videoMedia = builder.addMedia(
        mp4Bytes,
        'mp4',
        `slide_video_${slideNum}`,
        false,
      );
      const posterMedia = builder.addMedia(
        posterPng,
        'png',
        `slide_poster_${slideNum}`,
        false,
      );

      const slideRels: SlideRelEntry[] = [
        {
          id: 'rId2',
          type: REL_TYPE.VIDEO,
          target: videoMedia.slideRelativeTarget,
        },
        {
          id: 'rId3',
          type: REL_TYPE.MEDIA_P14,
          target: videoMedia.slideRelativeTarget,
        },
        {
          id: 'rId4',
          type: REL_TYPE.IMAGE,
          target: posterMedia.slideRelativeTarget,
        },
      ];

      const durMs = Math.max(200, Math.round(encoded.durationSeconds * 1000));
      const guid = deterministicCreationGuid(`modeb_slide_${slideNum}_${interval.apId ?? 'seg'}`);
      const videoSpid = 2;

      const timingXml = autoPlay
        ? `<p:timing>` +
          `<p:tnLst>` +
          `<p:par>` +
          `<p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">` +
          `<p:childTnLst>` +
          `<p:seq concurrent="1" nextAc="seek">` +
          `<p:cTn id="2" dur="indefinite" nodeType="mainSeq">` +
          `<p:childTnLst>` +
          `<p:par>` +
          `<p:cTn id="3" fill="hold">` +
          `<p:stCondLst><p:cond delay="0"/></p:stCondLst>` +
          `<p:childTnLst>` +
          `<p:par>` +
          `<p:cTn id="4" fill="hold">` +
          `<p:stCondLst><p:cond delay="0"/></p:stCondLst>` +
          `<p:childTnLst>` +
          `<p:par>` +
          `<p:cTn id="5" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="withEffect">` +
          `<p:stCondLst><p:cond delay="0"/></p:stCondLst>` +
          `<p:childTnLst>` +
          `<p:cmd type="call" cmd="playFrom(0.0)">` +
          `<p:cBhvr>` +
          `<p:cTn id="6" dur="${durMs}" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${videoSpid}"/></p:tgtEl>` +
          `</p:cBhvr>` +
          `</p:cmd>` +
          `</p:childTnLst>` +
          `</p:cTn>` +
          `</p:par>` +
          `</p:childTnLst>` +
          `</p:cTn>` +
          `</p:par>` +
          `</p:childTnLst>` +
          `</p:cTn>` +
          `</p:par>` +
          `</p:childTnLst>` +
          `</p:cTn>` +
          `<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>` +
          `<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>` +
          `</p:seq>` +
          `<p:video>` +
          `<p:cMediaNode vol="100000" mute="0" numSld="1" showWhenStopped="1">` +
          `<p:cTn id="7" display="0">` +
          `<p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>` +
          `<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>` +
          `</p:cTn>` +
          `<p:tgtEl><p:spTgt spid="${videoSpid}"/></p:tgtEl>` +
          `</p:cMediaNode>` +
          `</p:video>` +
          `</p:childTnLst>` +
          `</p:cTn>` +
          `</p:par>` +
          `</p:tnLst>` +
          `</p:timing>`
        : '';

      const slideXml =
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
        `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
        `xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">` +
        `<p:cSld name="${escapeXml(interval.name)}">` +
        `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
        `<p:spTree>` +
        `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>` +
        `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>` +
        `<p:pic>` +
        `<p:nvPicPr>` +
        `<p:cNvPr id="${videoSpid}" name="${escapeXml(`Slivie Video — ${interval.name}`)}">` +
        `<a:extLst><a:ext uri="{FF2B5EF4-FFF2-40B4-BE49-F238E27FC236}"><a16:creationId xmlns:a16="http://schemas.microsoft.com/office/drawing/2014/main" id="${guid}"/></a:ext></a:extLst>` +
        `</p:cNvPr>` +
        `<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>` +
        `<p:nvPr>` +
        `<a:videoFile r:link="rId2"/>` +
        `<p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="rId3"/></p:ext></p:extLst>` +
        `</p:nvPr>` +
        `</p:nvPicPr>` +
        `<p:blipFill><a:blip r:embed="rId4"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
        `<p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${metrics.slideCxEmu}" cy="${metrics.slideCyEmu}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>` +
        `</p:pic>` +
        `</p:spTree>` +
        `</p:cSld>` +
        `<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>` +
        `<p:transition advClick="1"/>` +
        timingXml +
        `</p:sld>`;

      builder.addSlide(slideXml, slideRels);
    }

    if (signal?.aborted) {
      emit('canceled', 0, intervals.length, intervals.length, 'PPTX Mode B export canceled.');
      return { canceled: true, jobId, format: 'pptx-mode-b' };
    }

    emit('packaging', 94, intervals.length, intervals.length, 'Packaging Mode B .pptx archive...');
    const zipBytes = builder.buildZipBytes();
    const absOut = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, zipBytes);

    emit(
      'done',
      100,
      intervals.length,
      intervals.length,
      `Exported Mode B .pptx (${intervals.length} full-fidelity MP4 slides, ${outW}×${outH} @ ${fps}fps)`,
    );

    return {
      canceled: false,
      jobId,
      format: 'pptx-mode-b',
      outputPath: absOut,
      slideCount: intervals.length,
      frameCount: totalFramesEncoded,
      durationSeconds: totalDurationSec,
      width: outW,
      height: outH,
      fps,
      hasAudio: anySlideHasAudio,
      byteSize: zipBytes.byteLength,
    };
  } catch (err) {
    if (
      signal?.aborted ||
      (err instanceof Error && err.message === 'EXPORT_CANCELED')
    ) {
      emit('canceled', 0, 0, 1, 'PPTX Mode B export canceled.');
      return { canceled: true, jobId, format: 'pptx-mode-b' };
    }
    const message = err instanceof Error ? err.message : String(err);
    emit('error', 0, 0, 1, message);
    return {
      canceled: false,
      jobId,
      format: 'pptx-mode-b',
      error: message,
    };
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore temp directory cleanup error
    }
  }
}
