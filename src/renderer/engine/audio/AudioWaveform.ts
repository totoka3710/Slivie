import { AudioClip, TimelineTrack } from '@shared/schema/project';

export interface DecodedPcmAudio {
  sampleRate: number;
  numberOfChannels: number;
  length: number;
  duration: number;
  channels: Float32Array[];
}

/**
 * Pure TypeScript RIFF/WAVE PCM & IEEE-Float decoder.
 * Used for deterministic waveform peak extraction in both Node/Vitest and Renderer fallback,
 * as well as duration inspection during asset import.
 */
export function decodeWavPcmSamples(bytes: Uint8Array): DecodedPcmAudio | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const magicRiff =
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const magicWave =
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (magicRiff !== 'RIFF' || magicWave !== 'WAVE') {
    return null;
  }

  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataByteLength = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkBody = offset + 8;

    if (chunkId === 'fmt ' && chunkBody + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(chunkBody, true);
      numChannels = Math.max(1, view.getUint16(chunkBody + 2, true));
      sampleRate = Math.max(1, view.getUint32(chunkBody + 4, true));
      bitsPerSample = view.getUint16(chunkBody + 14, true);
    } else if (chunkId === 'data') {
      dataOffset = chunkBody;
      dataByteLength = Math.min(chunkSize, bytes.byteLength - chunkBody);
      break;
    }

    offset = chunkBody + chunkSize + (chunkSize % 2);
  }

  if (dataOffset < 0 || dataByteLength <= 0) return null;
  if (audioFormat !== 1 && audioFormat !== 3) return null;

  const bytesPerSample = Math.max(1, Math.floor(bitsPerSample / 8));
  const blockAlign = numChannels * bytesPerSample;
  const frameCount = Math.floor(dataByteLength / blockAlign);
  if (frameCount <= 0) return null;

  const channels: Float32Array[] = Array.from(
    { length: numChannels },
    () => new Float32Array(frameCount),
  );

  let ptr = dataOffset;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      let sample = 0;
      if (audioFormat === 3 && bitsPerSample === 32) {
        sample = view.getFloat32(ptr, true);
      } else if (bitsPerSample === 8) {
        sample = (view.getUint8(ptr) - 128) / 128;
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(ptr, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = bytes[ptr];
        const b1 = bytes[ptr + 1];
        const b2 = bytes[ptr + 2];
        let val = (b2 << 16) | (b1 << 8) | b0;
        if (val & 0x800000) val |= ~0xffffff;
        sample = val / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(ptr, true) / 2147483648;
      }
      channels[ch][i] = Math.max(-1, Math.min(1, sample));
      ptr += bytesPerSample;
    }
  }

  return {
    sampleRate,
    numberOfChannels: numChannels,
    length: frameCount,
    duration: frameCount / sampleRate,
    channels,
  };
}

/**
 * Extracts normalized peak amplitudes [0..1] across `bucketCount` buckets.
 */
export function extractWaveformPeaksFromChannels(
  channels: Float32Array[],
  bucketCount = 320,
): number[] {
  const safeBuckets = Math.max(8, Math.min(2048, Math.floor(bucketCount)));
  if (channels.length === 0 || channels[0].length === 0) {
    return new Array(safeBuckets).fill(0);
  }

  const totalSamples = channels[0].length;
  const chCount = channels.length;
  const peaks = new Array<number>(safeBuckets).fill(0);

  for (let b = 0; b < safeBuckets; b++) {
    const start = Math.floor((b / safeBuckets) * totalSamples);
    const end = Math.max(
      start + 1,
      Math.min(totalSamples, Math.floor(((b + 1) / safeBuckets) * totalSamples)),
    );
    const stride = Math.max(1, Math.floor((end - start) / 256));
    let maxAbs = 0;

    for (let i = start; i < end; i += stride) {
      for (let ch = 0; ch < chCount; ch++) {
        const abs = Math.abs(channels[ch][i]);
        if (abs > maxAbs) maxAbs = abs;
      }
    }
    peaks[b] = Math.min(1, Math.round(maxAbs * 1000) / 1000);
  }

  return peaks;
}

/**
 * Slices an asset's full waveform peak array to the trimmed interval [trimIn, trimIn + clipDuration].
 */
export function sliceWaveformPeaksForClip(params: {
  fullPeaks: number[];
  assetDuration: number;
  trimIn: number;
  clipDuration: number;
  outputBuckets: number;
}): number[] {
  const { fullPeaks, assetDuration, trimIn, clipDuration, outputBuckets } = params;
  const count = Math.max(4, Math.min(512, Math.floor(outputBuckets)));
  if (fullPeaks.length === 0 || assetDuration <= 1e-4) {
    return new Array(count).fill(0);
  }

  const out = new Array<number>(count).fill(0);
  for (let i = 0; i < count; i++) {
    const tMid = trimIn + ((i + 0.5) / count) * clipDuration;
    if (tMid < 0 || tMid > assetDuration) {
      out[i] = 0;
      continue;
    }
    const norm = tMid / assetDuration;
    const idx = Math.min(
      fullPeaks.length - 1,
      Math.max(0, Math.floor(norm * fullPeaks.length)),
    );
    out[i] = fullPeaks[idx];
  }
  return out;
}

// ============================================================================
// Track Mute (M) / Solo (S) & Clip Gain / Fade-In / Fade-Out Envelope Math
// ============================================================================

export function isTrackAudible(
  trackId: string,
  tracks: TimelineTrack[],
): boolean {
  const trackMap = new Map<string, TimelineTrack>();
  for (const t of tracks) trackMap.set(t.id, t);

  const checkChain = (
    id: string,
  ): { muted: boolean; solo: boolean; exists: boolean } => {
    let curr = trackMap.get(id);
    if (!curr) return { muted: true, solo: false, exists: false };
    let muted = false;
    let solo = false;
    const visited = new Set<string>();
    while (curr && !visited.has(curr.id)) {
      visited.add(curr.id);
      if (curr.muted) muted = true;
      if (curr.solo) solo = true;
      curr = curr.parentTrackId ? trackMap.get(curr.parentTrackId) : undefined;
    }
    return { muted, solo, exists: true };
  };

  const anyTrackSolo = tracks.some((t) => {
    const info = checkChain(t.id);
    return info.solo && !info.muted;
  });

  const target = checkChain(trackId);
  if (!target.exists || target.muted) {
    return false;
  }
  if (anyTrackSolo) {
    return target.solo;
  }
  return true;
}

export function computeAudioClipEnvelopeMultiplier(
  clip: Pick<AudioClip, 'duration' | 'gain' | 'fadeInDuration' | 'fadeOutDuration'>,
  localClipTime: number,
): number {
  if (localClipTime < -1e-5 || localClipTime > clip.duration + 1e-5) {
    return 0;
  }
  const t = Math.max(0, Math.min(clip.duration, localClipTime));
  const baseGain = Math.max(0, Math.min(4, clip.gain));

  let fadeIn = 1;
  if (clip.fadeInDuration > 1e-5) {
    fadeIn = Math.max(0, Math.min(1, t / clip.fadeInDuration));
  }

  let fadeOut = 1;
  if (clip.fadeOutDuration > 1e-5) {
    fadeOut = Math.max(
      0,
      Math.min(1, (clip.duration - t) / clip.fadeOutDuration),
    );
  }

  return baseGain * fadeIn * fadeOut;
}

export function computeEffectiveAudioClipGain(
  clip: AudioClip,
  tracks: TimelineTrack[],
  timelineTime: number,
): number {
  if (!isTrackAudible(clip.trackId, tracks)) {
    return 0;
  }
  return computeAudioClipEnvelopeMultiplier(clip, timelineTime - clip.startTime);
}
