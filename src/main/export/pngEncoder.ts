import { zlibSync } from 'fflate';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  const crc = crc32(out, 4, 8 + data.length);
  view.setUint32(8 + data.length, crc, false);
  return out;
}

/**
 * Pure TypeScript standards-compliant 8-bit RGBA PNG encoder powered by fflate zlibSync.
 * Supports top-down buffers (`flipVertical = false`) and WebGL bottom-up buffers (`flipVertical = true`).
 */
export function encodeRgbaToPng(
  rgba: Uint8Array,
  width: number,
  height: number,
  flipVertical = false,
): Uint8Array {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const rowBytes = w * 4;
  const rawScanlines = new Uint8Array(h * (rowBytes + 1));

  for (let y = 0; y < h; y++) {
    const srcRow = flipVertical ? h - 1 - y : y;
    const dstOff = y * (rowBytes + 1);
    rawScanlines[dstOff] = 0; // Filter type 0 (None)
    const srcOff = srcRow * rowBytes;
    if (srcOff + rowBytes <= rgba.length) {
      rawScanlines.set(rgba.subarray(srcOff, srcOff + rowBytes), dstOff + 1);
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, w, false);
  ihdrView.setUint32(4, h, false);
  ihdr[8] = 8; // Bit depth
  ihdr[9] = 6; // Color type: RGBA
  ihdr[10] = 0; // Compression
  ihdr[11] = 0; // Filter
  ihdr[12] = 0; // Interlace

  const compressed = zlibSync(rawScanlines, { level: 6 });

  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const cIhdr = makePngChunk('IHDR', ihdr);
  const cIdat = makePngChunk('IDAT', compressed);
  const cIend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    sig.length + cIhdr.length + cIdat.length + cIend.length,
  );
  let pos = 0;
  png.set(sig, pos);
  pos += sig.length;
  png.set(cIhdr, pos);
  pos += cIhdr.length;
  png.set(cIdat, pos);
  pos += cIdat.length;
  png.set(cIend, pos);
  return png;
}

/**
 * Encodes stereo Float32Array PCM channels [-1..1] into a standard 16-bit PCM RIFF/WAVE Buffer.
 */
export function encodeStereoPcmToWav(
  left: Float32Array,
  right: Float32Array,
  sampleRate = 48000,
): Buffer {
  const numFrames = Math.min(left.length, right.length);
  const numChannels = 2;
  const bitsPerSample = 16;
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    // Soft-clip gently to avoid harsh digital wraparound when multiple audio clips overlap
    const l = Math.max(-1, Math.min(1, Math.tanh(left[i])));
    const r = Math.max(-1, Math.min(1, Math.tanh(right[i])));
    buf.writeInt16LE(Math.round(l * 32767), off);
    buf.writeInt16LE(Math.round(r * 32767), off + 2);
    off += 4;
  }

  return buf;
}
