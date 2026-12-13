import { AssetAvailabilityInfo } from '@shared/ipc/channels';
import { AssetRecord, AudioClip, SlivieProject } from '@shared/schema/project';
import {
  computeEffectiveAudioClipGain,
  decodeWavPcmSamples,
  extractWaveformPeaksFromChannels,
} from './AudioWaveform';
import {
  AudioPlaybackDirection,
  resolveAudioPlaybackPolicy,
} from '@renderer/engine/presentation/PresentationStateMachine';

export interface CachedAudioAsset {
  assetId: string;
  sourceUrl: string;
  duration: number;
  peaks: number[];
  audioBuffer: AudioBuffer | null;
  reversedAudioBuffer: AudioBuffer | null;
}

interface ActiveAudioVoice {
  clipId: string;
  assetId: string;
  sourceNode: AudioBufferSourceNode;
  gainNode: GainNode;
  startedAtContextTime: number;
  startAssetOffset: number;
  playbackRate: number;
  isReversed: boolean;
  lastAppliedGain: number;
  lastTimelineTime: number;
}

export interface WebAudioDiagnostics {
  contextState: string;
  loadedAssetIds: string[];
  waveformBucketCounts: Record<string, number>;
  lastDirection: AudioPlaybackDirection;
  lastPlaybackRate: number;
  suppressedByPolicyClipIds: string[];
  activeVoices: Array<{
    clipId: string;
    assetId: string;
    currentAssetOffset: number;
    effectiveGain: number;
    playbackRate: number;
    isReversed: boolean;
    driftSeconds: number;
  }>;
}

function decodeBase64DataUrlToBytes(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  const meta = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  if (!meta.includes(';base64')) return null;

  if (typeof atob === 'function') {
    const bin = atob(body);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return null;
}

function buildReversedAudioBuffer(
  ctx: AudioContext,
  src: AudioBuffer,
): AudioBuffer {
  const rev = ctx.createBuffer(
    src.numberOfChannels,
    src.length,
    src.sampleRate,
  );
  for (let c = 0; c < src.numberOfChannels; c++) {
    const input = src.getChannelData(c);
    const output = rev.getChannelData(c);
    const len = input.length;
    for (let i = 0; i < len; i++) {
      output[i] = input[len - 1 - i];
    }
  }
  return rev;
}

export class WebAudioEngine {
  private ctx: AudioContext | null = null;
  private cache = new Map<string, CachedAudioAsset>();
  private loadingKeys = new Set<string>();
  private activeVoices = new Map<string, ActiveAudioVoice>();
  private listeners = new Set<() => void>();
  private lastDirection: AudioPlaybackDirection = 'normal';
  private lastPlaybackRate = 1;
  private suppressedByPolicyClipIds: string[] = [];

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    for (const cb of this.listeners) {
      cb();
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  getCachedAudio(assetId: string): CachedAudioAsset | undefined {
    return this.cache.get(assetId);
  }

  /**
   * Ensures all online audio assets in the project are decoded for waveform rendering
   * and Web Audio playback.
   */
  ensureProjectAudioAssetsLoaded(
    project: SlivieProject,
    assetStatuses: Record<string, AssetAvailabilityInfo>,
    onDurationResolved?: (assetId: string, duration: number) => void,
  ): void {
    // Release decoded AudioBuffers for audio assets removed from the current project
    const validAudioIds = new Set<string>();
    for (const asset of Object.values(project.assets)) {
      if (asset.kind === 'audio') {
        validAudioIds.add(asset.id);
      }
    }
    for (const cachedId of Array.from(this.cache.keys())) {
      if (!validAudioIds.has(cachedId)) {
        this.cache.delete(cachedId);
      }
    }

    for (const asset of Object.values(project.assets)) {
      if (asset.kind !== 'audio') continue;
      const status = assetStatuses[asset.id];
      if (!status?.online) continue;

      const sourceUrl =
        status.dataUrl ||
        `slivie-media://local?path=${encodeURIComponent(status.resolvedPath)}`;
      const existing = this.cache.get(asset.id);
      if (existing && existing.sourceUrl === sourceUrl) {
        continue;
      }

      const loadKey = `${asset.id}::${sourceUrl}`;
      if (this.loadingKeys.has(loadKey)) continue;
      this.loadingKeys.add(loadKey);

      void this.loadSingleAudioAsset(
        asset,
        sourceUrl,
        onDurationResolved,
      ).finally(() => {
        this.loadingKeys.delete(loadKey);
      });
    }
  }

  private async loadSingleAudioAsset(
    asset: AssetRecord,
    sourceUrl: string,
    onDurationResolved?: (assetId: string, duration: number) => void,
  ): Promise<void> {
    try {
      let rawBytes: Uint8Array | null = null;
      if (sourceUrl.startsWith('data:')) {
        rawBytes = decodeBase64DataUrlToBytes(sourceUrl);
      }
      if (!rawBytes) {
        const res = await fetch(sourceUrl);
        if (!res.ok) return;
        const ab = await res.arrayBuffer();
        rawBytes = new Uint8Array(ab);
      }

      const ctx = this.ensureContext();
      let audioBuffer: AudioBuffer | null = null;
      let peaks: number[] = [];
      let duration = asset.duration ?? 0;

      // 1. Fast WAV PCM parse if applicable (instant peaks even before AudioContext resumes)
      const wavDecoded = decodeWavPcmSamples(rawBytes);
      if (wavDecoded) {
        peaks = extractWaveformPeaksFromChannels(wavDecoded.channels, 360);
        duration = wavDecoded.duration;
      }

      // 2. Native Web Audio decodeAudioData (supports WAV, MP3, OGG, AAC, FLAC)
      if (ctx) {
        try {
          const copyBuf = rawBytes.buffer.slice(
            rawBytes.byteOffset,
            rawBytes.byteOffset + rawBytes.byteLength,
          ) as ArrayBuffer;
          audioBuffer = await ctx.decodeAudioData(copyBuf);
          duration = audioBuffer.duration;
          if (peaks.length === 0) {
            const chs: Float32Array[] = [];
            for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
              chs.push(audioBuffer.getChannelData(c));
            }
            peaks = extractWaveformPeaksFromChannels(chs, 360);
          }
        } catch {
          // If decodeAudioData fails but WAV PCM succeeded, build AudioBuffer manually
          if (wavDecoded) {
            audioBuffer = ctx.createBuffer(
              wavDecoded.numberOfChannels,
              wavDecoded.length,
              wavDecoded.sampleRate,
            );
            for (let c = 0; c < wavDecoded.numberOfChannels; c++) {
              audioBuffer.copyToChannel(
                new Float32Array(wavDecoded.channels[c]),
                c,
              );
            }
          }
        }
      }

      if (peaks.length === 0) {
        return;
      }

      this.cache.set(asset.id, {
        assetId: asset.id,
        sourceUrl,
        duration,
        peaks,
        audioBuffer,
        reversedAudioBuffer: null,
      });

      if (
        duration > 0 &&
        (!asset.duration || Math.abs(asset.duration - duration) > 0.02)
      ) {
        onDurationResolved?.(asset.id, Math.round(duration * 1000) / 1000);
      }

      this.notifyListeners();
    } catch {
      // Offline or unreadable media
    }
  }

  /**
   * Synchronizes real-time Web Audio voices to the current timeline playhead,
   * playback speed/direction (Normal 1x, Fast-Forward N×, Reverse -N×),
   * fast-forward/reverse audio policies (clip / track / AP / SPEC §7.2 defaults),
   * Mute/Solo states, clip Trim, Gain, and Fade-In/Fade-Out envelopes.
   */
  syncPlayback(params: {
    project: SlivieProject;
    assetStatuses: Record<string, AssetAvailabilityInfo>;
    timelineTime: number;
    shouldPlayAudio: boolean;
    playbackRate?: number;
    playbackDirection?: AudioPlaybackDirection;
  }): void {
    const {
      project,
      assetStatuses,
      timelineTime,
      shouldPlayAudio,
      playbackRate = 1,
      playbackDirection = 'normal',
    } = params;
    this.ensureProjectAudioAssetsLoaded(project, assetStatuses);
    this.lastDirection = playbackDirection;
    this.lastPlaybackRate = shouldPlayAudio ? playbackRate : 0;
    this.suppressedByPolicyClipIds = [];

    if (!shouldPlayAudio) {
      this.stopAllVoices();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }

    const absRate = Math.max(0.1, Math.min(16, Math.abs(playbackRate || 1)));
    const isReverse = playbackDirection === 'reverse' || playbackRate < 0;
    const activeClipIdsThisTick = new Set<string>();

    for (const clip of Object.values(project.clips)) {
      if (clip.kind !== 'audio') continue;
      const status = assetStatuses[clip.assetId];
      if (!status?.online) continue;

      const localTime = timelineTime - clip.startTime;
      if (localTime < 0 || localTime >= clip.duration - 0.012) {
        continue;
      }

      // Check SPEC.md §7.2 Fast-Forward / Reverse audio policy (clip -> track -> AP -> default)
      const allowedByPolicy = resolveAudioPlaybackPolicy({
        project,
        direction: playbackDirection,
        timelineTime,
        clip,
      });
      if (!allowedByPolicy) {
        this.suppressedByPolicyClipIds.push(clip.id);
        continue;
      }

      const cached = this.cache.get(clip.assetId);
      if (!cached?.audioBuffer) continue;

      const targetAssetOffset = clip.trimIn + localTime;
      if (
        targetAssetOffset < 0 ||
        targetAssetOffset >= cached.audioBuffer.duration - 0.012
      ) {
        continue;
      }

      const effectiveGain = computeEffectiveAudioClipGain(
        clip,
        project.tracks,
        timelineTime,
      );

      activeClipIdsThisTick.add(clip.id);

      let voice = this.activeVoices.get(clip.id);
      if (voice) {
        const elapsedCtx = Math.max(0, ctx.currentTime - voice.startedAtContextTime);
        const expectedOffset = voice.isReversed
          ? voice.startAssetOffset - elapsedCtx * voice.playbackRate
          : voice.startAssetOffset + elapsedCtx * voice.playbackRate;
        const drift = Math.abs(expectedOffset - targetAssetOffset);
        const maxDrift = Math.max(0.055, 0.045 * absRate);
        if (
          drift > maxDrift ||
          voice.assetId !== clip.assetId ||
          voice.isReversed !== isReverse ||
          Math.abs(voice.playbackRate - absRate) > 0.05
        ) {
          this.stopVoice(clip.id);
          voice = undefined;
        }
      }

      if (!voice) {
        if (isReverse) {
          if (!cached.reversedAudioBuffer) {
            cached.reversedAudioBuffer = buildReversedAudioBuffer(
              ctx,
              cached.audioBuffer,
            );
          }
          const revBuffer = cached.reversedAudioBuffer;
          const revStartOffset = Math.max(
            0,
            Math.min(revBuffer.duration - 0.01, revBuffer.duration - targetAssetOffset),
          );
          const remainingReverseDur = Math.max(
            0.01,
            targetAssetOffset - clip.trimIn,
          );
          voice = this.startVoice({
            ctx,
            clip,
            buffer: revBuffer,
            bufferStartOffset: revStartOffset,
            assetOffset: targetAssetOffset,
            playableBufferDuration: remainingReverseDur,
            initialGain: effectiveGain,
            playbackRate: absRate,
            isReversed: true,
            timelineTime,
          });
        } else {
          voice = this.startVoice({
            ctx,
            clip,
            buffer: cached.audioBuffer,
            bufferStartOffset: targetAssetOffset,
            assetOffset: targetAssetOffset,
            playableBufferDuration: clip.duration - localTime,
            initialGain: effectiveGain,
            playbackRate: absRate,
            isReversed: false,
            timelineTime,
          });
        }
      } else {
        voice.gainNode.gain.setTargetAtTime(effectiveGain, ctx.currentTime, 0.008);
        voice.lastAppliedGain = effectiveGain;
        voice.lastTimelineTime = timelineTime;
      }
    }

    // Stop any voices whose clips are no longer overlapping playhead or muted by policy
    for (const clipId of Array.from(this.activeVoices.keys())) {
      if (!activeClipIdsThisTick.has(clipId)) {
        this.stopVoice(clipId);
      }
    }
  }

  private startVoice(params: {
    ctx: AudioContext;
    clip: AudioClip;
    buffer: AudioBuffer;
    bufferStartOffset: number;
    assetOffset: number;
    playableBufferDuration: number;
    initialGain: number;
    playbackRate: number;
    isReversed: boolean;
    timelineTime: number;
  }): ActiveAudioVoice | undefined {
    const {
      ctx,
      clip,
      buffer,
      bufferStartOffset,
      assetOffset,
      playableBufferDuration,
      initialGain,
      playbackRate,
      isReversed,
      timelineTime,
    } = params;
    try {
      const sourceNode = ctx.createBufferSource();
      sourceNode.buffer = buffer;
      sourceNode.playbackRate.setValueAtTime(playbackRate, ctx.currentTime);

      const gainNode = ctx.createGain();
      gainNode.gain.setValueAtTime(initialGain, ctx.currentTime);

      sourceNode.connect(gainNode);
      gainNode.connect(ctx.destination);

      const playableDuration = Math.max(
        0.01,
        Math.min(playableBufferDuration, buffer.duration - bufferStartOffset),
      );
      const startedAt = ctx.currentTime;
      sourceNode.start(0, bufferStartOffset, playableDuration);

      const voice: ActiveAudioVoice = {
        clipId: clip.id,
        assetId: clip.assetId,
        sourceNode,
        gainNode,
        startedAtContextTime: startedAt,
        startAssetOffset: assetOffset,
        playbackRate,
        isReversed,
        lastAppliedGain: initialGain,
        lastTimelineTime: timelineTime,
      };

      sourceNode.onended = () => {
        const curr = this.activeVoices.get(clip.id);
        if (curr === voice) {
          this.activeVoices.delete(clip.id);
        }
      };

      this.activeVoices.set(clip.id, voice);
      return voice;
    } catch {
      return undefined;
    }
  }

  private stopVoice(clipId: string): void {
    const voice = this.activeVoices.get(clipId);
    if (!voice) return;
    this.activeVoices.delete(clipId);
    try {
      voice.sourceNode.onended = null;
      voice.sourceNode.stop();
    } catch {
      // Already stopped
    }
    try {
      voice.sourceNode.disconnect();
      voice.gainNode.disconnect();
    } catch {
      // Ignore disconnect errors
    }
  }

  stopAllVoices(): void {
    for (const clipId of Array.from(this.activeVoices.keys())) {
      this.stopVoice(clipId);
    }
  }

  getDiagnostics(): WebAudioDiagnostics {
    const waveformBucketCounts: Record<string, number> = {};
    for (const [id, item] of this.cache.entries()) {
      waveformBucketCounts[id] = item.peaks.length;
    }

    const nowCtx = this.ctx?.currentTime ?? 0;
    const activeVoices = Array.from(this.activeVoices.values()).map((v) => {
      const elapsed = Math.max(0, nowCtx - v.startedAtContextTime);
      const currentAssetOffset = v.isReversed
        ? Math.max(0, v.startAssetOffset - elapsed * v.playbackRate)
        : v.startAssetOffset + elapsed * v.playbackRate;
      return {
        clipId: v.clipId,
        assetId: v.assetId,
        currentAssetOffset: Math.round(currentAssetOffset * 1000) / 1000,
        effectiveGain: Math.round(v.lastAppliedGain * 1000) / 1000,
        playbackRate: v.playbackRate,
        isReversed: v.isReversed,
        driftSeconds: 0,
      };
    });

    return {
      contextState: this.ctx?.state ?? 'uninitialized',
      loadedAssetIds: Array.from(this.cache.keys()),
      waveformBucketCounts,
      lastDirection: this.lastDirection,
      lastPlaybackRate: this.lastPlaybackRate,
      suppressedByPolicyClipIds: [...this.suppressedByPolicyClipIds],
      activeVoices,
    };
  }
}

export const sharedWebAudioEngine = new WebAudioEngine();
