import zlib from 'node:zlib';

// ============================================================================
// 1. Minimal Valid PNG Generator (RGBA, arbitrary pixel callback)
// ============================================================================

const CRC32_TABLE = (() => {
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

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function createTestPngBuffer(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => [number, number, number, number],
): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixelAt(x, y);
      const pxOff = rowOff + 1 + x * 4;
      raw[pxOff] = r;
      raw[pxOff + 1] = g;
      raw[pxOff + 2] = b;
      raw[pxOff + 3] = a;
    }
  }
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ============================================================================
// 2. Minimal ISO BMFF MP4 Header Buffer (with ftyp + moov/mvhd duration)
// ============================================================================

export function createTestMp4HeaderBuffer(durationSeconds = 5.25): Buffer {
  const ftyp = Buffer.from([
    0x00, 0x00, 0x00, 0x14, // size = 20
    0x66, 0x74, 0x79, 0x70, // 'ftyp'
    0x69, 0x73, 0x6f, 0x6d, // 'isom'
    0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d,
  ]);

  const timescale = 1000;
  const durUnits = Math.round(durationSeconds * timescale);
  const mvhdBody = Buffer.alloc(100);
  mvhdBody[0] = 0; // version 0
  mvhdBody.writeUInt32BE(timescale, 12);
  mvhdBody.writeUInt32BE(durUnits, 16);

  const mvhdHeader = Buffer.alloc(8);
  mvhdHeader.writeUInt32BE(8 + mvhdBody.length, 0);
  mvhdHeader.write('mvhd', 4, 'ascii');
  const mvhd = Buffer.concat([mvhdHeader, mvhdBody]);

  const moovHeader = Buffer.alloc(8);
  moovHeader.writeUInt32BE(8 + mvhd.length, 0);
  moovHeader.write('moov', 4, 'ascii');

  return Buffer.concat([ftyp, moovHeader, mvhd]);
}

// ============================================================================
// 3. Valid glTF 2.0 Unit Cube Geometry Generator (.glb Binary & .gltf + .bin)
// ============================================================================

function buildUnitCubeRawGeometry(): {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
} {
  // 24 vertices (4 per face) with crisp flat outward normals
  const positions = new Float32Array([
    // +Z Front
    -0.5, -0.5, 0.5,  0.5, -0.5, 0.5,  0.5, 0.5, 0.5,  -0.5, 0.5, 0.5,
    // -Z Back
     0.5, -0.5, -0.5, -0.5, -0.5, -0.5, -0.5, 0.5, -0.5,  0.5, 0.5, -0.5,
    // +Y Top
    -0.5, 0.5, 0.5,   0.5, 0.5, 0.5,   0.5, 0.5, -0.5,  -0.5, 0.5, -0.5,
    // -Y Bottom
    -0.5, -0.5, -0.5,  0.5, -0.5, -0.5,  0.5, -0.5, 0.5,  -0.5, -0.5, 0.5,
    // +X Right
     0.5, -0.5, 0.5,   0.5, -0.5, -0.5,  0.5, 0.5, -0.5,   0.5, 0.5, 0.5,
    // -X Left
    -0.5, -0.5, -0.5, -0.5, -0.5, 0.5,  -0.5, 0.5, 0.5,  -0.5, 0.5, -0.5,
  ]);

  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
    0, 1, 0,  0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
    1, 0, 0,  1, 0, 0,  1, 0, 0,  1, 0, 0,
    -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
  ]);

  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);

  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    4, 5, 6, 4, 6, 7,
    8, 9, 10, 8, 10, 11,
    12, 13, 14, 12, 14, 15,
    16, 17, 18, 16, 18, 19,
    20, 21, 22, 20, 22, 23,
  ]);

  return { positions, normals, uvs, indices };
}

function buildCubeGltfStructure(
  baseColorFactor: [number, number, number, number],
  externalBinUri?: string,
): { jsonObj: Record<string, unknown>; binBuffer: Buffer } {
  const { positions, normals, uvs, indices } = buildUnitCubeRawGeometry();

  const posBuf = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const normBuf = Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength);
  const uvBuf = Buffer.from(uvs.buffer, uvs.byteOffset, uvs.byteLength);
  const idxBuf = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);

  // Align each slice to 4-byte boundary
  const pad4 = (b: Buffer): Buffer => {
    const rem = b.length % 4;
    return rem === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - rem)]);
  };

  const posP = pad4(posBuf);
  const normP = pad4(normBuf);
  const uvP = pad4(uvBuf);
  const idxP = pad4(idxBuf);

  const posOff = 0;
  const normOff = posP.length;
  const uvOff = normOff + normP.length;
  const idxOff = uvOff + uvP.length;
  const binBuffer = Buffer.concat([posP, normP, uvP, idxP]);

  const bufferEntry: Record<string, unknown> = { byteLength: binBuffer.length };
  if (externalBinUri) {
    bufferEntry.uri = externalBinUri;
  }

  const jsonObj = {
    asset: { version: '2.0', generator: 'Slivie Synthetic Test Generator' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'TestCube' }],
    materials: [
      {
        name: 'CubeMat',
        pbrMetallicRoughness: {
          baseColorFactor,
          metallicFactor: 0.1,
          roughnessFactor: 0.65,
        },
      },
    ],
    meshes: [
      {
        name: 'CubeMesh',
        primitives: [
          {
            attributes: {
              POSITION: 0,
              NORMAL: 1,
              TEXCOORD_0: 2,
            },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    buffers: [bufferEntry],
    bufferViews: [
      { buffer: 0, byteOffset: posOff, byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: normOff, byteLength: normBuf.length, target: 34962 },
      { buffer: 0, byteOffset: uvOff, byteLength: uvBuf.length, target: 34962 },
      { buffer: 0, byteOffset: idxOff, byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 24,
        type: 'VEC3',
        min: [-0.5, -0.5, -0.5],
        max: [0.5, 0.5, 0.5],
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: 24,
        type: 'VEC3',
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: 24,
        type: 'VEC2',
      },
      {
        bufferView: 3,
        componentType: 5123,
        count: 36,
        type: 'SCALAR',
      },
    ],
  };

  return { jsonObj, binBuffer };
}

/**
 * Creates a valid, spec-compliant binary glTF 2.0 (.glb) unit cube buffer.
 */
export function createTestGlbCubeBuffer(
  baseColorFactor: [number, number, number, number] = [1, 1, 1, 1],
): Buffer {
  const { jsonObj, binBuffer } = buildCubeGltfStructure(baseColorFactor);

  let jsonBuf = Buffer.from(JSON.stringify(jsonObj), 'utf8');
  const jsonRem = jsonBuf.length % 4;
  if (jsonRem !== 0) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' '.repeat(4 - jsonRem), 'utf8')]);
  }

  let binPadded = binBuffer;
  const binRem = binPadded.length % 4;
  if (binRem !== 0) {
    binPadded = Buffer.concat([binPadded, Buffer.alloc(4 - binRem)]);
  }

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binPadded.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(binPadded.length, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([
    header,
    jsonChunkHeader,
    jsonBuf,
    binChunkHeader,
    binPadded,
  ]);
}

/**
 * Creates a valid external-buffer .gltf JSON string and companion .bin Buffer.
 */
export function createTestGltfWithExternalBin(
  binFileName = 'cube_data.bin',
  baseColorFactor: [number, number, number, number] = [0.2, 0.85, 0.95, 1],
): { gltfText: string; binBuffer: Buffer } {
  const { jsonObj, binBuffer } = buildCubeGltfStructure(
    baseColorFactor,
    binFileName,
  );
  return {
    gltfText: JSON.stringify(jsonObj, null, 2),
    binBuffer,
  };
}
