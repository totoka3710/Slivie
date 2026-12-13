import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { SlivieProject } from '@shared/schema/project';
import {
  ExportProgressEvent,
  ExportResult,
  PdfExportOptions,
  PngSequenceExportOptions,
} from '@shared/schema/export';
import { PlaybackEvaluationState } from '@shared/evaluator/TimelineEvaluator';
import { resolveApArrivalStates } from '@shared/export/exportSchedule';

export interface StillFramePngProvider {
  renderFramePng: (params: {
    evalState: PlaybackEvaluationState;
    width: number;
    height: number;
  }) => Promise<Uint8Array>;
}

function buildArrivalEvalState(time: number, apId: string | null): PlaybackEvaluationState {
  return {
    currentTime: time,
    playbackMode: 'rehearsal',
    status: apId ? 'waiting_at_ap' : 'stopped',
    waitingApId: apId,
    apWaitElapsed: 0,
    releaseTransition: null,
  };
}

function sanitizeFilePrefix(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9_\-\u3040-\u30ff\u4e00-\u9faf]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.length > 0 ? cleaned.slice(0, 48) : 'slivie_slide';
}

/**
 * Exports every Action Point arrival state as a single page in a crisp PDF document
 * using `pdf-lib` (SPEC.md §8.3).
 */
export async function exportPdfFile(params: {
  jobId: string;
  project: SlivieProject;
  outputPath: string;
  options?: PdfExportOptions;
  frameProvider: StillFramePngProvider;
  signal?: AbortSignal;
  onProgress?: (ev: ExportProgressEvent) => void;
}): Promise<ExportResult> {
  const {
    jobId,
    project,
    outputPath,
    options,
    frameProvider,
    signal,
    onProgress,
  } = params;

  const width = Math.max(64, Math.round(options?.width ?? project.settings.width));
  const height = Math.max(64, Math.round(options?.height ?? project.settings.height));

  const emit = (
    stage: ExportProgressEvent['stage'],
    percent: number,
    currentItem: number,
    totalItems: number,
    message: string,
  ): void => {
    onProgress?.({
      jobId,
      format: 'pdf',
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      currentItem,
      totalItems,
      message,
    });
  };

  try {
    const states = resolveApArrivalStates(project);
    emit(
      'preparing',
      5,
      0,
      states.length,
      `Preparing PDF export (${states.length} AP arrival page(s))...`,
    );

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle(project.meta.name || 'Slivie Presentation');
    pdfDoc.setCreator('Slivie');
    pdfDoc.setProducer('Slivie Export Engine (pdf-lib)');
    pdfDoc.setCreationDate(new Date());

    // Exact widescreen slide point scale: 1920x1080 -> 960x540 pt (13.333" x 7.5" @ 144 DPI image)
    const pageWidthPt = Math.max(72, Math.round((width * 0.5) * 100) / 100);
    const pageHeightPt = Math.max(72, Math.round((height * 0.5) * 100) / 100);

    for (let i = 0; i < states.length; i++) {
      if (signal?.aborted) {
        emit('canceled', 0, i, states.length, 'PDF export canceled.');
        return { canceled: true, jobId, format: 'pdf' };
      }

      const ap = states[i];
      emit(
        'rendering',
        10 + (i / Math.max(1, states.length)) * 75,
        i + 1,
        states.length,
        `Rendering page ${i + 1} / ${states.length} (${ap.name})...`,
      );

      const pngBytes = await frameProvider.renderFramePng({
        evalState: buildArrivalEvalState(ap.time, ap.apId),
        width,
        height,
      });

      const embeddedPng = await pdfDoc.embedPng(new Uint8Array(pngBytes));
      const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      page.drawImage(embeddedPng, {
        x: 0,
        y: 0,
        width: pageWidthPt,
        height: pageHeightPt,
      });
    }

    if (signal?.aborted) {
      emit('canceled', 0, states.length, states.length, 'PDF export canceled.');
      return { canceled: true, jobId, format: 'pdf' };
    }

    emit('packaging', 92, states.length, states.length, 'Writing PDF document...');
    const pdfBytes = await pdfDoc.save();
    const absOut = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, pdfBytes);

    emit(
      'done',
      100,
      states.length,
      states.length,
      `Exported PDF (${states.length} pages, ${pageWidthPt}×${pageHeightPt}pt)`,
    );

    return {
      canceled: false,
      jobId,
      format: 'pdf',
      outputPath: absOut,
      slideCount: states.length,
      width,
      height,
      byteSize: pdfBytes.byteLength,
    };
  } catch (err) {
    if (signal?.aborted) {
      emit('canceled', 0, 0, 1, 'PDF export canceled.');
      return { canceled: true, jobId, format: 'pdf' };
    }
    const message = err instanceof Error ? err.message : String(err);
    emit('error', 0, 0, 1, message);
    return {
      canceled: false,
      jobId,
      format: 'pdf',
      error: message,
    };
  }
}

/**
 * Exports every Action Point arrival state as an individual lossless PNG image
 * inside `outputDir` (SPEC.md §8.3).
 */
export async function exportPngSequence(params: {
  jobId: string;
  project: SlivieProject;
  outputDir: string;
  options?: PngSequenceExportOptions;
  frameProvider: StillFramePngProvider;
  signal?: AbortSignal;
  onProgress?: (ev: ExportProgressEvent) => void;
}): Promise<ExportResult> {
  const {
    jobId,
    project,
    outputDir,
    options,
    frameProvider,
    signal,
    onProgress,
  } = params;

  const width = Math.max(64, Math.round(options?.width ?? project.settings.width));
  const height = Math.max(64, Math.round(options?.height ?? project.settings.height));
  const prefix = sanitizeFilePrefix(
    options?.filePrefix || project.meta.name || 'slivie_slide',
  );

  const emit = (
    stage: ExportProgressEvent['stage'],
    percent: number,
    currentItem: number,
    totalItems: number,
    message: string,
  ): void => {
    onProgress?.({
      jobId,
      format: 'png-sequence',
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      currentItem,
      totalItems,
      message,
    });
  };

  try {
    const states = resolveApArrivalStates(project);
    const absDir = path.resolve(outputDir);
    fs.mkdirSync(absDir, { recursive: true });

    emit(
      'preparing',
      5,
      0,
      states.length,
      `Preparing PNG sequence export (${states.length} image(s))...`,
    );

    const outputFiles: string[] = [];
    let totalBytes = 0;
    const padDigits = Math.max(3, String(states.length).length);

    for (let i = 0; i < states.length; i++) {
      if (signal?.aborted) {
        emit('canceled', 0, i, states.length, 'PNG sequence export canceled.');
        return { canceled: true, jobId, format: 'png-sequence' };
      }

      const ap = states[i];
      emit(
        'rendering',
        10 + (i / Math.max(1, states.length)) * 85,
        i + 1,
        states.length,
        `Rendering PNG ${i + 1} / ${states.length} (${ap.name})...`,
      );

      const pngBytes = await frameProvider.renderFramePng({
        evalState: buildArrivalEvalState(ap.time, ap.apId),
        width,
        height,
      });

      const seqNum = String(i + 1).padStart(padDigits, '0');
      const filePath = path.join(absDir, `${prefix}_${seqNum}.png`);
      fs.writeFileSync(filePath, pngBytes);
      outputFiles.push(filePath);
      totalBytes += pngBytes.byteLength;
    }

    emit(
      'done',
      100,
      states.length,
      states.length,
      `Exported ${states.length} PNG image(s) to ${absDir}`,
    );

    return {
      canceled: false,
      jobId,
      format: 'png-sequence',
      outputPath: absDir,
      outputFiles,
      slideCount: states.length,
      width,
      height,
      byteSize: totalBytes,
    };
  } catch (err) {
    if (signal?.aborted) {
      emit('canceled', 0, 0, 1, 'PNG sequence export canceled.');
      return { canceled: true, jobId, format: 'png-sequence' };
    }
    const message = err instanceof Error ? err.message : String(err);
    emit('error', 0, 0, 1, message);
    return {
      canceled: false,
      jobId,
      format: 'png-sequence',
      error: message,
    };
  }
}
