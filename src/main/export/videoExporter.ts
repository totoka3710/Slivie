import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';
import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import {
  AudioClip,
  SlivieProject,
  VideoObject,
} from '@shared/schema/project';
import {
  ExportProgressEvent,
  ExportResult,
  MediaProbeResult,
  MediaProbeStreamAudio,
  MediaProbeStreamVideo,
  VideoExportOptions,
} from '@shared/schema/export';
import { PlaybackEvaluationState } from '@shared/evaluator/TimelineEvaluator';
import {
  buildVideoExportSchedule,
  sampleVideoExportAtOutputTime,
  VideoExportSchedule,
  VideoTimelineSegment,
} from '@shared/export/exportSchedule';
import {
  computeAudioClipEnvelopeMultiplier,
  DecodedPcmAudio,
  decodeWavPcmSamples,
  isTrackAudible,
} from '@shared/audio/audioWaveform';
import { evaluateProjectAssetsAvailability } from '../projectIO';
import { encodeStereoPcmToWav } from './pngEncoder';

export interface VideoFrameProvider {
  /** 'webgl-bottom-up' applies FFmpeg native -vf vflip; 'top-down' feeds rows directly */
  pixelOrigin: 'webgl-bottom-up' | 'top-down';
  renderFrameRgba: (params: {
    evalState: PlaybackEvaluationState;
    width: number;
    height: number;
  }) => Promise<Uint8Array>;
}

// ============================================================================
// Static Binary Resolution (ffmpeg-static & ffprobe-static)
// ============================================================================

function fixAsarUnpackedPath(rawPath: string): string {
  if (rawPath.includes('app.asar') && !rawPath.includes('app.asar.unpacked')) {
    const unpacked = rawPath.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return rawPath;
}

export function resolveFfmpegPath(): string {
  const raw =
    typeof ffmpegStatic === 'string'
      ? ffmpegStatic
      : (ffmpegStatic as unknown as { default?: string })?.default ?? '';
  const resolved = fixAsarUnpackedPath(raw);
  if (!resolved || !fs.existsSync(resolved)) {
    throw new Error(
      `ffmpeg-static binary not found at "${resolved || '<empty>'}".`,
    );
  }
  return resolved;
}

export function resolveFfprobePath(): string {
  const rawObj = ffprobeStatic as unknown as {
    path?: string;
    default?: { path?: string };
  };
  const raw = rawObj?.path ?? rawObj?.default?.path ?? '';
  const resolved = fixAsarUnpackedPath(raw);
  if (!resolved || !fs.existsSync(resolved)) {
    throw new Error(
      `ffprobe-static binary not found at "${resolved || '<empty>'}".`,
    );
  }
  return resolved;
}

// ============================================================================
// ffprobe Media Verification Utility
// ============================================================================

function parseFpsFraction(raw: string | undefined): number {
  if (!raw) return 0;
  if (raw.includes('/')) {
    const [numStr, denStr] = raw.split('/');
    const num = Number.parseFloat(numStr);
    const den = Number.parseFloat(denStr);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 1000) / 1000;
    }
    return 0;
  }
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

export function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  const absPath = path.resolve(filePath);
  const ffprobePath = resolveFfprobePath();

  return new Promise<MediaProbeResult>((resolve, reject) => {
    execFile(
      ffprobePath,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        absPath,
      ],
      { maxBuffer: 8 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          reject(
            new Error(
              `ffprobe failed for "${absPath}": ${err.message}`,
            ),
          );
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as {
            format?: {
              format_name?: string;
              duration?: string;
              bit_rate?: string;
              size?: string;
            };
            streams?: Array<{
              codec_type?: string;
              codec_name?: string;
              width?: number;
              height?: number;
              avg_frame_rate?: string;
              r_frame_rate?: string;
              nb_frames?: string;
              sample_rate?: string;
              channels?: number;
              duration?: string;
            }>;
          };

          const streams = parsed.streams ?? [];
          const vRaw = streams.find((s) => s.codec_type === 'video');
          const aRaw = streams.find((s) => s.codec_type === 'audio');

          const videoStream: MediaProbeStreamVideo | null = vRaw
            ? {
                codecName: vRaw.codec_name ?? 'unknown',
                width: Number(vRaw.width ?? 0),
                height: Number(vRaw.height ?? 0),
                fps:
                  parseFpsFraction(vRaw.avg_frame_rate) ||
                  parseFpsFraction(vRaw.r_frame_rate),
                nbFrames: vRaw.nb_frames
                  ? Number.parseInt(vRaw.nb_frames, 10)
                  : undefined,
              }
            : null;

          const audioStream: MediaProbeStreamAudio | null = aRaw
            ? {
                codecName: aRaw.codec_name ?? 'unknown',
                sampleRate: Number.parseInt(aRaw.sample_rate ?? '0', 10) || 0,
                channels: Number(aRaw.channels ?? 0),
                durationSeconds: aRaw.duration
                  ? Number.parseFloat(aRaw.duration)
                  : undefined,
              }
            : null;

          const fmtDur = Number.parseFloat(parsed.format?.duration ?? '0');
          const statSize = fs.existsSync(absPath) ? fs.statSync(absPath).size : 0;

          resolve({
            filePath: absPath,
            formatName: parsed.format?.format_name ?? '',
            durationSeconds: Number.isFinite(fmtDur) ? fmtDur : 0,
            bitRate: Number.parseInt(parsed.format?.bit_rate ?? '0', 10) || 0,
            byteSize:
              Number.parseInt(parsed.format?.size ?? '', 10) || statSize,
            videoStream,
            audioStream,
          });
        } catch (parseErr) {
          reject(
            new Error(
              `Failed to parse ffprobe output: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`,
            ),
          );
        }
      },
    );
  });
}

// ============================================================================
// Offline Deterministic Audio Mixer (48kHz Stereo PCM -> WAV)
// Supports WAV (pure TS fast decoder) + MP3/OGG/AAC/MP4 (ffmpeg-static decode)
// ============================================================================

const MIX_SAMPLE_RATE = 48000;

interface DecodedStereo48k {
  left: Float32Array;
  right: Float32Array;
  duration: number;
}

function resampleDecodedPcmToStereo48k(pcm: DecodedPcmAudio): DecodedStereo48k {
  const srcRate = Math.max(1, pcm.sampleRate);
  const srcLen = pcm.length;
  const dstLen = Math.max(1, Math.round((srcLen / srcRate) * MIX_SAMPLE_RATE));
  const left = new Float32Array(dstLen);
  const right = new Float32Array(dstLen);

  const ch0 = pcm.channels[0];
  const ch1 = pcm.channels.length > 1 ? pcm.channels[1] : pcm.channels[0];
  const ratio = srcRate / MIX_SAMPLE_RATE;

  for (let i = 0; i < dstLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(srcLen - 1, i0 + 1);
    const frac = pos - i0;
    if (i0 >= 0 && i0 < srcLen) {
      left[i] = ch0[i0] * (1 - frac) + ch0[i1] * frac;
      right[i] = ch1[i0] * (1 - frac) + ch1[i1] * frac;
    }
  }

  return {
    left,
    right,
    duration: dstLen / MIX_SAMPLE_RATE,
  };
}

function decodeBase64DataUrlBytes(dataUrl: string): Buffer | null {
  const idx = dataUrl.indexOf(',');
  if (idx < 0) return null;
  const meta = dataUrl.slice(0, idx);
  if (!meta.includes(';base64')) return null;
  return Buffer.from(dataUrl.slice(idx + 1), 'base64');
}

function decodeAudioSourceToStereo48k(
  filePath: string | null,
  dataUrl?: string,
): DecodedStereo48k | null {
  // 1. Fast pure-TS WAV PCM path when file or dataUrl is RIFF/WAVE
  try {
    let rawBytes: Buffer | null = null;
    if (filePath && fs.existsSync(filePath)) {
      const ext = path.extname(filePath).toLowerCase();
      if (ext === '.wav') {
        rawBytes = fs.readFileSync(filePath);
      }
    } else if (dataUrl && dataUrl.startsWith('data:audio/wav')) {
      rawBytes = decodeBase64DataUrlBytes(dataUrl);
    }
    if (rawBytes) {
      const decoded = decodeWavPcmSamples(
        new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength),
      );
      if (decoded) {
        return resampleDecodedPcmToStereo48k(decoded);
      }
    }
  } catch {
    // Fall through to ffmpeg-static universal decoder
  }

  // 2. Universal ffmpeg-static audio decoder (MP3, OGG, AAC, M4A, FLAC, compressed WAV, MP4 video audio)
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }

  try {
    const ffmpegPath = resolveFfmpegPath();
    const rawF32 = execFileSync(
      ffmpegPath,
      [
        '-v',
        'error',
        '-i',
        filePath,
        '-vn',
        '-ac',
        '2',
        '-ar',
        String(MIX_SAMPLE_RATE),
        '-f',
        'f32le',
        'pipe:1',
      ],
      { maxBuffer: 256 * 1024 * 1024 },
    );
    const frameCount = Math.floor(rawF32.byteLength / 8); // 2 channels * 4 bytes
    if (frameCount <= 0) return null;

    const left = new Float32Array(frameCount);
    const right = new Float32Array(frameCount);
    const dv = new DataView(
      rawF32.buffer,
      rawF32.byteOffset,
      frameCount * 8,
    );
    for (let i = 0; i < frameCount; i++) {
      left[i] = dv.getFloat32(i * 8, true);
      right[i] = dv.getFloat32(i * 8 + 4, true);
    }
    return {
      left,
      right,
      duration: frameCount / MIX_SAMPLE_RATE,
    };
  } catch {
    return null;
  }
}

export interface MixedAudioResult {
  hasAudibleAudio: boolean;
  wavBuffer: Buffer | null;
  peakAmplitude: number;
  durationSeconds: number;
}

/**
 * Synthesizes the complete offline 48kHz stereo audio track for a VideoExportSchedule
 * (or a single Mode B slide interval), honoring:
 * - Track Mute (M) & Solo (S) inheritance
 * - AudioClip startTime, duration, trimIn, gain, fadeInDuration, fadeOutDuration
 * - Audible VideoObject audio tracks (trimIn, volume, playbackRate, loop)
 * - AP Hold silence & Method ② Loop Region audio looping
 */
export function mixProjectAudioForSchedule(params: {
  project: SlivieProject;
  segments: VideoTimelineSegment[];
  totalDurationSeconds: number;
  assetStatuses?: Record<string, AssetAvailabilityInfo>;
  currentProjectPath?: string | null;
}): MixedAudioResult {
  const { project, segments, totalDurationSeconds, currentProjectPath } = params;
  const statuses =
    params.assetStatuses ??
    evaluateProjectAssetsAvailability(project, currentProjectPath);

  const audibleAudioClips: AudioClip[] = Object.values(project.clips).filter(
    (c): c is AudioClip =>
      c.kind === 'audio' &&
      c.gain > 1e-4 &&
      isTrackAudible(c.trackId, project.tracks),
  );

  // Also check unmuted VideoObjects whose ObjectClips overlap audible tracks
  interface AudibleVideoTrackEntry {
    obj: VideoObject;
    clipStart: number;
    clipDuration: number;
  }
  const audibleVideos: AudibleVideoTrackEntry[] = [];
  for (const clip of Object.values(project.clips)) {
    if (clip.kind !== 'object') continue;
    const obj = project.objects[clip.objectId];
    if (!obj || obj.type !== 'video') continue;
    if (obj.muted || obj.volume <= 1e-4) continue;
    if (!isTrackAudible(clip.trackId, project.tracks)) continue;
    audibleVideos.push({
      obj,
      clipStart: clip.startTime,
      clipDuration: clip.duration,
    });
  }

  if (audibleAudioClips.length === 0 && audibleVideos.length === 0) {
    return {
      hasAudibleAudio: false,
      wavBuffer: null,
      peakAmplitude: 0,
      durationSeconds: totalDurationSeconds,
    };
  }

  // Decode referenced assets once
  const decodedByAssetId = new Map<string, DecodedStereo48k>();
  const ensureDecoded = (assetId: string): DecodedStereo48k | null => {
    if (decodedByAssetId.has(assetId)) {
      return decodedByAssetId.get(assetId)!;
    }
    const asset = project.assets[assetId];
    const st = statuses[assetId];
    const candidatePath =
      (st?.online && st.resolvedPath && fs.existsSync(st.resolvedPath)
        ? st.resolvedPath
        : null) ??
      (asset?.absolutePath && fs.existsSync(asset.absolutePath)
        ? asset.absolutePath
        : null);
    const decoded = decodeAudioSourceToStereo48k(candidatePath, st?.dataUrl);
    if (decoded) {
      decodedByAssetId.set(assetId, decoded);
    }
    return decoded;
  };

  const activeAudioSources = audibleAudioClips
    .map((clip) => ({ clip, pcm: ensureDecoded(clip.assetId) }))
    .filter(
      (entry): entry is { clip: AudioClip; pcm: DecodedStereo48k } =>
        entry.pcm !== null,
    );

  const activeVideoSources = audibleVideos
    .map((v) => ({ ...v, pcm: ensureDecoded(v.obj.assetId) }))
    .filter(
      (
        entry,
      ): entry is AudibleVideoTrackEntry & { pcm: DecodedStereo48k } =>
        entry.pcm !== null,
    );

  if (activeAudioSources.length === 0 && activeVideoSources.length === 0) {
    return {
      hasAudibleAudio: false,
      wavBuffer: null,
      peakAmplitude: 0,
      durationSeconds: totalDurationSeconds,
    };
  }

  const totalFrames = Math.max(
    1,
    Math.ceil(totalDurationSeconds * MIX_SAMPLE_RATE),
  );
  const outL = new Float32Array(totalFrames);
  const outR = new Float32Array(totalFrames);
  let peak = 0;
  let wroteAnySample = false;

  for (const seg of segments) {
    // During static AP hold or Method ① pause at fixed timelineTime, audio pauses cleanly
    if (seg.kind !== 'play' && seg.kind !== 'ap-loop-region') {
      continue;
    }

    const segStartFrame = Math.max(
      0,
      Math.floor(seg.outStart * MIX_SAMPLE_RATE),
    );
    const segEndFrame = Math.min(
      totalFrames,
      Math.ceil((seg.outStart + seg.outDuration) * MIX_SAMPLE_RATE),
    );
    const loopStart = seg.loopStart ?? seg.timelineStart;
    const loopEnd = seg.loopEnd ?? seg.timelineEnd;
    const loopSpan = Math.max(1e-3, loopEnd - loopStart);

    for (let f = segStartFrame; f < segEndFrame; f++) {
      const localOutSec = f / MIX_SAMPLE_RATE - seg.outStart;
      const tlTime =
        seg.kind === 'ap-loop-region'
          ? loopStart + (localOutSec % loopSpan)
          : seg.timelineStart + localOutSec;

      let accL = 0;
      let accR = 0;

      for (const { clip, pcm } of activeAudioSources) {
        const localClipTime = tlTime - clip.startTime;
        if (localClipTime < 0 || localClipTime >= clip.duration) continue;
        const srcSec = clip.trimIn + localClipTime;
        const srcIdx = Math.floor(srcSec * MIX_SAMPLE_RATE);
        if (srcIdx < 0 || srcIdx >= pcm.left.length) continue;

        const env = computeAudioClipEnvelopeMultiplier(clip, localClipTime);
        if (env <= 1e-6) continue;
        accL += pcm.left[srcIdx] * env;
        accR += pcm.right[srcIdx] * env;
        wroteAnySample = true;
      }

      for (const v of activeVideoSources) {
        const localClipTime = tlTime - v.clipStart;
        if (localClipTime < 0 || localClipTime >= v.clipDuration) continue;
        const trimIn = Math.max(0, v.obj.trimIn);
        const trimOut =
          v.obj.trimOut > trimIn ? Math.min(v.obj.trimOut, v.pcm.duration) : v.pcm.duration;
        const usableSpan = Math.max(0.05, trimOut - trimIn);
        const scaled = localClipTime * Math.max(0.1, v.obj.playbackRate || 1);
        let srcSec = trimIn + scaled;
        if (scaled >= usableSpan) {
          if (!v.obj.loop) continue;
          srcSec = trimIn + (scaled % usableSpan);
        }
        const srcIdx = Math.floor(srcSec * MIX_SAMPLE_RATE);
        if (srcIdx < 0 || srcIdx >= v.pcm.left.length) continue;
        const vol = Math.max(0, Math.min(1, v.obj.volume));
        accL += v.pcm.left[srcIdx] * vol;
        accR += v.pcm.right[srcIdx] * vol;
        wroteAnySample = true;
      }

      if (accL !== 0 || accR !== 0) {
        outL[f] += accL;
        outR[f] += accR;
        const aL = Math.abs(outL[f]);
        const aR = Math.abs(outR[f]);
        if (aL > peak) peak = aL;
        if (aR > peak) peak = aR;
      }
    }
  }

  if (!wroteAnySample) {
    return {
      hasAudibleAudio: false,
      wavBuffer: null,
      peakAmplitude: 0,
      durationSeconds: totalDurationSeconds,
    };
  }

  return {
    hasAudibleAudio: true,
    wavBuffer: encodeStereoPcmToWav(outL, outR, MIX_SAMPLE_RATE),
    peakAmplitude: peak,
    durationSeconds: totalDurationSeconds,
  };
}

// ============================================================================
// Low-Level Streaming FFmpeg Video Encoder (MP4 H.264/AAC & WebM VP9/Opus)
// ============================================================================

export async function encodeScheduledFramesToVideo(params: {
  outputPath: string;
  format: 'mp4' | 'webm';
  width: number;
  height: number;
  fps: number;
  crf?: number;
  project: SlivieProject;
  schedule: VideoExportSchedule;
  frameProvider: VideoFrameProvider;
  audioWavBuffer?: Buffer | null;
  signal?: AbortSignal;
  onFrameProgress?: (frameIndex: number, totalFrames: number) => void;
}): Promise<{
  frameCount: number;
  durationSeconds: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  byteSize: number;
}> {
  const {
    outputPath,
    format,
    project,
    schedule,
    frameProvider,
    audioWavBuffer,
    signal,
    onFrameProgress,
  } = params;

  const outW = Math.max(2, Math.floor(params.width / 2) * 2);
  const outH = Math.max(2, Math.floor(params.height / 2) * 2);
  const fps = Math.max(1, Math.min(120, Math.round(params.fps)));
  const ffmpegPath = resolveFfmpegPath();

  fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });

  let tempAudioPath: string | null = null;
  if (audioWavBuffer && audioWavBuffer.byteLength > 44) {
    tempAudioPath = path.join(
      os.tmpdir(),
      `slivie_export_audio_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}.wav`,
    );
    fs.writeFileSync(tempAudioPath, audioWavBuffer);
  }

  const args: string[] = [
    '-y',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${outW}x${outH}`,
    '-r',
    String(fps),
    '-i',
    'pipe:0',
  ];

  if (tempAudioPath) {
    args.push('-i', tempAudioPath);
  }

  if (frameProvider.pixelOrigin === 'webgl-bottom-up') {
    args.push('-vf', 'vflip');
  }

  if (format === 'mp4') {
    const crf = Math.max(10, Math.min(38, Math.round(params.crf ?? 20)));
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
    );
    if (tempAudioPath) {
      args.push('-c:a', 'aac', '-b:a', '192k', '-shortest');
    }
  } else {
    const crf = Math.max(15, Math.min(50, Math.round(params.crf ?? 30)));
    args.push(
      '-c:v',
      'libvpx-vp9',
      '-deadline',
      'realtime',
      '-cpu-used',
      '6',
      '-row-mt',
      '1',
      '-crf',
      String(crf),
      '-b:v',
      '0',
      '-pix_fmt',
      'yuv420p',
    );
    if (tempAudioPath) {
      args.push('-c:a', 'libopus', '-b:a', '128k', '-shortest');
    }
  }

  args.push(outputPath);

  const expectedByteLen = outW * outH * 4;

  const cleanupTemp = (): void => {
    if (tempAudioPath && fs.existsSync(tempAudioPath)) {
      try {
        fs.unlinkSync(tempAudioPath);
      } catch {
        // Ignore temp cleanup failure
      }
    }
  };

  try {
    const proc = spawn(ffmpegPath, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });

    const stderrChunks: Buffer[] = [];
    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderrChunks.length < 64) {
        stderrChunks.push(chunk);
      }
    });

    let stdinError: Error | null = null;
    proc.stdin.on('error', (err) => {
      stdinError = err;
    });

    const procExitPromise = new Promise<number | null>((resolve, reject) => {
      proc.on('error', reject);
      proc.on('close', (code) => resolve(code));
    });

    const onAbort = (): void => {
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore kill error
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    let cachedHoldKey: string | null = null;
    let cachedHoldFrame: Uint8Array | null = null;

    try {
      const totalFrames = schedule.totalFrames;
      for (let i = 0; i < totalFrames; i++) {
        if (signal?.aborted) {
          throw new Error('EXPORT_CANCELED');
        }
        if (stdinError) {
          throw stdinError;
        }

        const outTime = i / fps;
        const sampled = sampleVideoExportAtOutputTime(project, schedule, outTime);

        let rgba: Uint8Array;
        const holdKey = sampled.isStaticHold
          ? `${sampled.segment.apId ?? 'hold'}:${sampled.segment.timelineStart.toFixed(4)}`
          : null;

        if (holdKey && holdKey === cachedHoldKey && cachedHoldFrame) {
          rgba = cachedHoldFrame;
        } else {
          rgba = await frameProvider.renderFrameRgba({
            evalState: sampled.evalState,
            width: outW,
            height: outH,
          });
          if (rgba.byteLength !== expectedByteLen) {
            throw new Error(
              `Frame RGBA buffer size mismatch: got ${rgba.byteLength}, expected ${expectedByteLen} (${outW}x${outH})`,
            );
          }
          if (holdKey) {
            cachedHoldKey = holdKey;
            // Clone so reusable WebGL scratch buffers are not overwritten
            cachedHoldFrame = new Uint8Array(rgba);
          } else {
            cachedHoldKey = null;
            cachedHoldFrame = null;
          }
        }

        const canContinue = proc.stdin.write(
          Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength),
        );
        if (!canContinue) {
          await new Promise<void>((resolve, reject) => {
            const onDrain = (): void => {
              proc.stdin.removeListener('error', onErr);
              resolve();
            };
            const onErr = (e: Error): void => {
              proc.stdin.removeListener('drain', onDrain);
              reject(e);
            };
            proc.stdin.once('drain', onDrain);
            proc.stdin.once('error', onErr);
          });
        }

        onFrameProgress?.(i + 1, totalFrames);
      }

      proc.stdin.end();
      const exitCode = await procExitPromise;

      if (signal?.aborted) {
        throw new Error('EXPORT_CANCELED');
      }

      if (exitCode !== 0) {
        const stderrText = Buffer.concat(stderrChunks).toString('utf8');
        throw new Error(
          `FFmpeg exited with code ${exitCode}: ${stderrText.slice(-800)}`,
        );
      }

      const byteSize = fs.existsSync(outputPath)
        ? fs.statSync(outputPath).size
        : 0;

      return {
        frameCount: schedule.totalFrames,
        durationSeconds: schedule.totalDurationSeconds,
        width: outW,
        height: outH,
        fps,
        hasAudio: Boolean(tempAudioPath),
        byteSize,
      };
    } catch (err) {
      try {
        proc.stdin.destroy();
      } catch {
        // Ignore
      }
      try {
        proc.kill('SIGTERM');
      } catch {
        // Ignore
      }
      if (signal?.aborted && fs.existsSync(outputPath)) {
        try {
          fs.unlinkSync(outputPath);
        } catch {
          // Ignore partial file cleanup error
        }
      }
      throw err;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  } finally {
    cleanupTemp();
  }
}

// ============================================================================
// High-Level Project Video Export Entrypoint (MP4 / WebM — SPEC.md §8.3)
// ============================================================================

export async function exportVideoFile(params: {
  jobId: string;
  project: SlivieProject;
  outputPath: string;
  options: VideoExportOptions;
  frameProvider: VideoFrameProvider;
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

  const format = options.format;
  const emit = (
    stage: ExportProgressEvent['stage'],
    percent: number,
    currentItem: number,
    totalItems: number,
    message: string,
  ): void => {
    onProgress?.({
      jobId,
      format,
      stage,
      percent: Math.max(0, Math.min(100, Math.round(percent))),
      currentItem,
      totalItems,
      message,
    });
  };

  try {
    emit('preparing', 2, 0, 1, 'Building AP-aware video export timeline...');
    const schedule = buildVideoExportSchedule(project, {
      fps: options.fps,
      apTimingMode: options.apTimingMode,
      uniformHoldSeconds: options.uniformHoldSeconds,
      uniformLoopCycles: options.uniformLoopCycles,
      perApOverrides: options.perApOverrides,
    });

    if (signal?.aborted) {
      emit('canceled', 0, 0, schedule.totalFrames, 'Video export canceled.');
      return { canceled: true, jobId, format };
    }

    let wavBuf: Buffer | null = null;
    if (options.includeAudio) {
      emit(
        'audio',
        6,
        0,
        schedule.totalFrames,
        'Synthesizing offline 48kHz stereo audio mix...',
      );
      const mixed = mixProjectAudioForSchedule({
        project,
        segments: schedule.segments,
        totalDurationSeconds: schedule.totalDurationSeconds,
        assetStatuses,
        currentProjectPath,
      });
      if (mixed.hasAudibleAudio && mixed.wavBuffer) {
        wavBuf = mixed.wavBuffer;
      }
    }

    if (signal?.aborted) {
      emit('canceled', 0, 0, schedule.totalFrames, 'Video export canceled.');
      return { canceled: true, jobId, format };
    }

    const encoded = await encodeScheduledFramesToVideo({
      outputPath,
      format,
      width: options.width,
      height: options.height,
      fps: schedule.fps,
      crf: options.qualityCrf,
      project,
      schedule,
      frameProvider,
      audioWavBuffer: wavBuf,
      signal,
      onFrameProgress: (done, total) => {
        const pct = 10 + (done / Math.max(1, total)) * 88;
        emit(
          'rendering',
          pct,
          done,
          total,
          `Rendering & encoding frame ${done} / ${total} (${schedule.fps}fps)...`,
        );
      },
    });

    emit(
      'done',
      100,
      encoded.frameCount,
      encoded.frameCount,
      `Exported ${format.toUpperCase()} (${encoded.width}×${encoded.height} @ ${encoded.fps}fps, ${encoded.durationSeconds.toFixed(2)}s)`,
    );

    return {
      canceled: false,
      jobId,
      format,
      outputPath: path.resolve(outputPath),
      frameCount: encoded.frameCount,
      durationSeconds: encoded.durationSeconds,
      width: encoded.width,
      height: encoded.height,
      fps: encoded.fps,
      hasAudio: encoded.hasAudio,
      byteSize: encoded.byteSize,
    };
  } catch (err) {
    if (
      signal?.aborted ||
      (err instanceof Error && err.message === 'EXPORT_CANCELED')
    ) {
      emit('canceled', 0, 0, 1, 'Video export canceled.');
      return { canceled: true, jobId, format };
    }
    const message = err instanceof Error ? err.message : String(err);
    emit('error', 0, 0, 1, message);
    return {
      canceled: false,
      jobId,
      format,
      error: message,
    };
  }
}
