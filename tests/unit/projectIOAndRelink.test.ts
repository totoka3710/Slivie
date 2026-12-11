import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDefaultProject,
  createImageObject,
} from '@shared/schema/project';
import {
  importMediaFiles,
  inspectImageDimensions,
  openProjectFromFile,
  relinkMissingAssetsInDirectory,
  relinkSingleAssetToFile,
  saveSlvToFile,
  saveSlvzPackageToFile,
} from '@main/projectIO';

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function createTestSolidPng(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowLen = 1 + width * 4;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      raw[px + 0] = rgba[0];
      raw[px + 1] = rgba[1];
      raw[px + 2] = rgba[2];
      raw[px + 3] = rgba[3];
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('.slv / .slvz Project File I/O & Media Offline Relink Recovery', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slivie-unit-io-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('imports PNG media with exact dimensions, saves .slv, detects Media Offline on file move, and batch-relinks', () => {
    const mediaDirA = path.join(tempDir, 'media_original');
    const mediaDirB = path.join(tempDir, 'media_relocated', 'nested');
    fs.mkdirSync(mediaDirA, { recursive: true });
    fs.mkdirSync(mediaDirB, { recursive: true });

    const heroPath = path.join(mediaDirA, 'hero_banner.png');
    const pngBytes = createTestSolidPng(320, 180, [34, 197, 94, 255]);
    fs.writeFileSync(heroPath, pngBytes);

    expect(inspectImageDimensions(pngBytes, 'image/png')).toEqual({
      width: 320,
      height: 180,
    });

    const slvPath = path.join(tempDir, 'demo.slv');
    const project = createDefaultProject('Relink Test Project');
    const imported = importMediaFiles([heroPath], slvPath);
    expect(imported).toHaveLength(1);
    expect(imported[0].record.width).toBe(320);
    expect(imported[0].record.height).toBe(180);
    expect(imported[0].status.online).toBe(true);

    const assetRec = imported[0].record;
    project.assets[assetRec.id] = assetRec;
    const imgObj = createImageObject({
      assetId: assetRec.id,
      width: 320,
      height: 180,
    });
    project.objects[imgObj.id] = imgObj;

    saveSlvToFile(project, slvPath, 'unsaved');
    expect(fs.existsSync(slvPath)).toBe(true);

    // 1. Open while file exists -> online: true
    const openedOnline = openProjectFromFile(slvPath);
    expect(openedOnline.format).toBe('slv');
    expect(openedOnline.assetStatuses[assetRec.id].online).toBe(true);

    // 2. Move external file to another folder -> Media Offline detected!
    const movedHeroPath = path.join(mediaDirB, 'hero_banner.png');
    fs.renameSync(heroPath, movedHeroPath);

    const openedOffline = openProjectFromFile(slvPath);
    expect(openedOffline.assetStatuses[assetRec.id].online).toBe(false);

    // 3. Batch Relink by scanning tempDir/media_relocated
    const relinked = relinkMissingAssetsInDirectory({
      project: openedOffline.project,
      missingAssetIds: [assetRec.id],
      searchFolder: path.join(tempDir, 'media_relocated'),
      currentProjectPath: slvPath,
    });

    expect(relinked.relinkedIds).toEqual([assetRec.id]);
    expect(relinked.assetStatuses[assetRec.id].online).toBe(true);
    expect(relinked.updatedAssets[assetRec.id].absolutePath).toBe(movedHeroPath);

    // 4. Single-file relink to a renamed replacement file
    const replacementPath = path.join(mediaDirB, 'hero_v2.png');
    fs.writeFileSync(
      replacementPath,
      createTestSolidPng(640, 360, [56, 189, 248, 255]),
    );
    const singleRelink = relinkSingleAssetToFile({
      project: openedOffline.project,
      assetId: assetRec.id,
      targetFilePath: replacementPath,
      currentProjectPath: slvPath,
    });
    expect(singleRelink.relinkedIds).toEqual([assetRec.id]);
    expect(singleRelink.updatedAssets[assetRec.id].width).toBe(640);
    expect(singleRelink.assetStatuses[assetRec.id].online).toBe(true);
  });

  it('packages project + media into self-contained .slvz and enforces SPEC §1.3 one-way conversion rule', () => {
    const srcImgPath = path.join(tempDir, 'embedded_logo.png');
    fs.writeFileSync(
      srcImgPath,
      createTestSolidPng(128, 128, [244, 63, 94, 255]),
    );

    const project = createDefaultProject('Packaged Project');
    const [{ record }] = importMediaFiles([srcImgPath]);
    project.assets[record.id] = record;

    const slvzPath = path.join(tempDir, 'bundle.slvz');
    saveSlvzPackageToFile(project, slvzPath);
    expect(fs.existsSync(slvzPath)).toBe(true);

    // Delete original external source image completely!
    fs.unlinkSync(srcImgPath);
    expect(fs.existsSync(srcImgPath)).toBe(false);

    // Opening .slvz must still succeed with online: true from embedded package entry
    const loadedPkg = openProjectFromFile(slvzPath);
    expect(loadedPkg.format).toBe('slvz');
    expect(loadedPkg.assetStatuses[record.id].online).toBe(true);
    expect(loadedPkg.assetStatuses[record.id].dataUrl).toMatch(
      /^data:image\/png;base64,/,
    );

    // SPEC §1.3: Reverse conversion from .slvz back to external .slv is strictly forbidden
    const forbiddenSlvPath = path.join(tempDir, 'unpacked.slv');
    expect(() =>
      saveSlvToFile(loadedPkg.project, forbiddenSlvPath, 'slvz'),
    ).toThrow(/SPEC §1.3/);
  });
});
