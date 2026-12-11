import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import {
  AssetRecord,
  createId,
  MaterialPreset,
  SlivieProject,
  SlvzManifest,
  validateProject,
} from '@shared/schema/project';
import {
  AssetAvailabilityInfo,
  ProjectSourceFormat,
} from '@shared/ipc/channels';

const SLVZ_CACHE_ROOT = path.join(os.tmpdir(), 'slivie-package-cache');

function guessMimeType(filePath: string): {
  kind: AssetRecord['kind'];
  mimeType: string;
} {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.png':
      return { kind: 'image', mimeType: 'image/png' };
    case '.jpg':
    case '.jpeg':
      return { kind: 'image', mimeType: 'image/jpeg' };
    case '.webp':
      return { kind: 'image', mimeType: 'image/webp' };
    case '.gif':
      return { kind: 'image', mimeType: 'image/gif' };
    case '.svg':
      return { kind: 'image', mimeType: 'image/svg+xml' };
    case '.bmp':
      return { kind: 'image', mimeType: 'image/bmp' };
    case '.mp4':
      return { kind: 'video', mimeType: 'video/mp4' };
    case '.webm':
      return { kind: 'video', mimeType: 'video/webm' };
    case '.wav':
      return { kind: 'audio', mimeType: 'audio/wav' };
    case '.mp3':
      return { kind: 'audio', mimeType: 'audio/mpeg' };
    case '.ogg':
      return { kind: 'audio', mimeType: 'audio/ogg' };
    case '.glb':
      return { kind: 'model3d', mimeType: 'model/gltf-binary' };
    case '.gltf':
      return { kind: 'model3d', mimeType: 'model/gltf+json' };
    case '.js':
      return { kind: 'script', mimeType: 'application/javascript' };
    default:
      return { kind: 'image', mimeType: 'application/octet-stream' };
  }
}

export function inspectImageDimensions(
  buf: Buffer,
  mimeType: string,
): { width: number; height: number } | null {
  try {
    // PNG: 8-byte signature + IHDR chunk (width @ 16, height @ 20)
    if (
      mimeType === 'image/png' &&
      buf.length >= 24 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return {
        width: buf.readUInt32BE(16),
        height: buf.readUInt32BE(20),
      };
    }

    // GIF: GIF87a / GIF89a
    if (
      mimeType === 'image/gif' &&
      buf.length >= 10 &&
      buf.toString('ascii', 0, 3) === 'GIF'
    ) {
      return {
        width: buf.readUInt16LE(6),
        height: buf.readUInt16LE(8),
      };
    }

    // JPEG: scan SOF markers
    if (
      mimeType === 'image/jpeg' &&
      buf.length >= 4 &&
      buf[0] === 0xff &&
      buf[1] === 0xd8
    ) {
      let offset = 2;
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) {
          offset++;
          continue;
        }
        const marker = buf[offset + 1];
        if (marker === 0xd9 || marker === 0xda) break;
        const segLen = buf.readUInt16BE(offset + 2);
        if (segLen < 2) break;
        if (
          (marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) ||
          (marker >= 0xcd && marker <= 0xcf)
        ) {
          return {
            height: buf.readUInt16BE(offset + 5),
            width: buf.readUInt16BE(offset + 7),
          };
        }
        offset += 2 + segLen;
      }
    }

    // WebP: RIFF....WEBP
    if (
      mimeType === 'image/webp' &&
      buf.length >= 30 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8 ' && buf.length >= 30) {
        return {
          width: buf.readUInt16LE(26) & 0x3fff,
          height: buf.readUInt16LE(28) & 0x3fff,
        };
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const b0 = buf[21];
        const b1 = buf[22];
        const b2 = buf[23];
        const b3 = buf[24];
        const width = 1 + (((b1 & 0x3f) << 8) | b0);
        const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
        return { width, height };
      }
      if (chunk === 'VP8X' && buf.length >= 30) {
        const width = 1 + buf.readUIntLE(24, 3);
        const height = 1 + buf.readUIntLE(27, 3);
        return { width, height };
      }
    }

    // SVG: parse width/height or viewBox
    if (mimeType === 'image/svg+xml') {
      const text = buf.toString('utf8', 0, Math.min(buf.length, 4096));
      const vbMatch = text.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)/i);
      if (vbMatch) {
        return {
          width: Math.round(parseFloat(vbMatch[1])) || 512,
          height: Math.round(parseFloat(vbMatch[2])) || 512,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function inspectAudioDuration(
  buf: Buffer,
  mimeType: string,
): number | null {
  try {
    if (
      mimeType === 'audio/wav' &&
      buf.length >= 44 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WAVE'
    ) {
      let byteRate = 0;
      let dataBytes = 0;
      let offset = 12;
      while (offset + 8 <= buf.length) {
        const chunkId = buf.toString('ascii', offset, offset + 4);
        const chunkSize = buf.readUInt32LE(offset + 4);
        const body = offset + 8;
        if (chunkId === 'fmt ' && body + 12 <= buf.length) {
          byteRate = buf.readUInt32LE(body + 8);
        } else if (chunkId === 'data') {
          dataBytes = Math.min(chunkSize, buf.length - body);
          break;
        }
        offset = body + chunkSize + (chunkSize % 2);
      }
      if (byteRate > 0 && dataBytes > 0) {
        return Math.round((dataBytes / byteRate) * 1000) / 1000;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function buildAssetDataUrlIfImage(
  filePath: string,
  mimeType: string,
): string | undefined {
  if (!mimeType.startsWith('image/') && !mimeType.startsWith('audio/')) {
    return undefined;
  }
  try {
    const stat = fs.statSync(filePath);
    // Up to 24 MB inline dataUrl or custom slivie-media URL for huge files
    if (stat.size <= 24 * 1024 * 1024) {
      const buf = fs.readFileSync(filePath);
      return `data:${mimeType};base64,${buf.toString('base64')}`;
    }
    const encoded = encodeURIComponent(filePath);
    return `slivie-media://local?path=${encoded}`;
  } catch {
    return undefined;
  }
}

export function resolveAssetPathOnDisk(
  asset: AssetRecord,
  projectFilePath?: string | null,
): { online: boolean; resolvedPath: string } {
  const candidates: string[] = [];

  if (projectFilePath && asset.relativePath) {
    candidates.push(
      path.resolve(path.dirname(projectFilePath), asset.relativePath),
    );
  }
  if (asset.absolutePath) {
    candidates.push(asset.absolutePath);
  }

  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return { online: true, resolvedPath: candidate };
      }
    } catch {
      // Ignore inaccessible path
    }
  }

  const fallback =
    (projectFilePath && asset.relativePath
      ? path.resolve(path.dirname(projectFilePath), asset.relativePath)
      : asset.absolutePath) || asset.name;
  return { online: false, resolvedPath: fallback };
}

export function evaluateProjectAssetsAvailability(
  project: SlivieProject,
  projectFilePath?: string | null,
): Record<string, AssetAvailabilityInfo> {
  const result: Record<string, AssetAvailabilityInfo> = {};
  for (const [id, asset] of Object.entries(project.assets)) {
    const { online, resolvedPath } = resolveAssetPathOnDisk(
      asset,
      projectFilePath,
    );
    result[id] = {
      assetId: id,
      online,
      resolvedPath,
      dataUrl: online
        ? buildAssetDataUrlIfImage(resolvedPath, asset.mimeType)
        : undefined,
    };
  }
  return result;
}

export function importMediaFiles(
  filePaths: string[],
  currentProjectPath?: string | null,
): Array<{ record: AssetRecord; status: AssetAvailabilityInfo }> {
  const imported: Array<{ record: AssetRecord; status: AssetAvailabilityInfo }> =
    [];

  for (const rawPath of filePaths) {
    const absPath = path.resolve(rawPath);
    if (!fs.existsSync(absPath)) continue;
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) continue;

    const { kind, mimeType } = guessMimeType(absPath);
    const id = createId('ast');
    const relPath = currentProjectPath
      ? path.relative(path.dirname(currentProjectPath), absPath)
      : path.basename(absPath);

    let width: number | undefined;
    let height: number | undefined;
    let duration: number | undefined;
    if (kind === 'image') {
      const headerBuf = fs.readFileSync(absPath);
      const dims = inspectImageDimensions(headerBuf, mimeType);
      if (dims) {
        width = dims.width;
        height = dims.height;
      }
    } else if (kind === 'audio') {
      const headerBuf = fs.readFileSync(absPath);
      const dur = inspectAudioDuration(headerBuf, mimeType);
      if (dur && dur > 0) {
        duration = dur;
      }
    }

    const record: AssetRecord = {
      id,
      name: path.basename(absPath),
      kind,
      relativePath: relPath,
      absolutePath: absPath,
      mimeType,
      byteSize: stat.size,
      width,
      height,
      duration,
    };

    const status: AssetAvailabilityInfo = {
      assetId: id,
      online: true,
      resolvedPath: absPath,
      dataUrl: buildAssetDataUrlIfImage(absPath, mimeType),
    };

    imported.push({ record, status });
  }

  return imported;
}

/**
 * Save external-reference `.slv` project JSON.
 * Per SPEC.md §1.3, `.slvz` -> `.slv` reverse unpacking is disallowed.
 */
export function saveSlvToFile(
  project: SlivieProject,
  targetPath: string,
  currentFormat: ProjectSourceFormat,
): SlivieProject {
  if (currentFormat === 'slvz') {
    throw new Error(
      'SPEC §1.3 violation: Package (.slvz) projects cannot be converted back to external-reference (.slv) format.',
    );
  }

  const validated = validateProject(project);
  const targetDir = path.dirname(path.resolve(targetPath));
  const prepared = structuredClone(validated);
  prepared.meta.updatedAt = new Date().toISOString();

  for (const asset of Object.values(prepared.assets)) {
    const { online, resolvedPath } = resolveAssetPathOnDisk(asset, targetPath);
    const effectiveAbs = online ? resolvedPath : asset.absolutePath;
    if (effectiveAbs && path.isAbsolute(effectiveAbs)) {
      asset.absolutePath = effectiveAbs;
      asset.relativePath = path.relative(targetDir, effectiveAbs);
    }
    delete asset.packagedEntry;
  }

  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(targetPath, JSON.stringify(prepared, null, 2), 'utf8');
  return prepared;
}

/**
 * Save self-contained `.slvz` ZIP package (one-way conversion from `.slv` or re-save of `.slvz`).
 */
export function saveSlvzPackageToFile(
  project: SlivieProject,
  targetPath: string,
  currentProjectPath?: string | null,
): SlivieProject {
  const validated = validateProject(project);
  const prepared = structuredClone(validated);
  prepared.meta.updatedAt = new Date().toISOString();

  const zipEntries: Record<string, Uint8Array> = {};

  for (const asset of Object.values(prepared.assets)) {
    const { online, resolvedPath } = resolveAssetPathOnDisk(
      asset,
      currentProjectPath,
    );
    if (online && fs.existsSync(resolvedPath)) {
      const safeName = asset.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const folder = asset.kind === 'script' ? 'scripts' : 'assets';
      const entryName = `${folder}/${asset.id}_${safeName}`;
      zipEntries[entryName] = new Uint8Array(fs.readFileSync(resolvedPath));
      asset.packagedEntry = entryName;
    }
  }

  const manifest: SlvzManifest = {
    format: 'slivie-package',
    version: '1.0.0',
    packagedAt: prepared.meta.updatedAt,
    projectName: prepared.meta.name,
  };

  zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  zipEntries['project.slv.json'] = strToU8(JSON.stringify(prepared, null, 2));

  const zipped = zipSync(zipEntries, { level: 6 });
  fs.mkdirSync(path.dirname(path.resolve(targetPath)), { recursive: true });
  fs.writeFileSync(targetPath, Buffer.from(zipped));

  return prepared;
}

/**
 * Open either `.slv` (JSON) or `.slvz` (ZIP container) from disk.
 */
export function openProjectFromFile(filePath: string): {
  format: 'slv' | 'slvz';
  project: SlivieProject;
  assetStatuses: Record<string, AssetAvailabilityInfo>;
} {
  const absPath = path.resolve(filePath);
  const ext = path.extname(absPath).toLowerCase();

  if (ext === '.slvz') {
    const rawZip = new Uint8Array(fs.readFileSync(absPath));
    const unzipped = unzipSync(rawZip);

    const manifestBytes = unzipped['manifest.json'];
    const projectBytes = unzipped['project.slv.json'];
    if (!manifestBytes || !projectBytes) {
      throw new Error('Invalid .slvz archive: missing manifest.json or project.slv.json');
    }

    const manifest = JSON.parse(strFromU8(manifestBytes)) as SlvzManifest;
    if (manifest.format !== 'slivie-package') {
      throw new Error(`Unsupported package format: ${String(manifest.format)}`);
    }

    const project = validateProject(JSON.parse(strFromU8(projectBytes)));
    const cacheDir = path.join(
      SLVZ_CACHE_ROOT,
      `${project.meta.id}_${Date.now().toString(36)}`,
    );
    fs.mkdirSync(cacheDir, { recursive: true });

    const assetStatuses: Record<string, AssetAvailabilityInfo> = {};
    for (const [id, asset] of Object.entries(project.assets)) {
      if (asset.packagedEntry && unzipped[asset.packagedEntry]) {
        const extractedPath = path.join(cacheDir, asset.packagedEntry);
        fs.mkdirSync(path.dirname(extractedPath), { recursive: true });
        fs.writeFileSync(extractedPath, Buffer.from(unzipped[asset.packagedEntry]));
        asset.absolutePath = extractedPath;
        asset.relativePath = path.basename(extractedPath);
        assetStatuses[id] = {
          assetId: id,
          online: true,
          resolvedPath: extractedPath,
          dataUrl: buildAssetDataUrlIfImage(extractedPath, asset.mimeType),
        };
      } else {
        assetStatuses[id] = {
          assetId: id,
          online: false,
          resolvedPath: asset.packagedEntry ?? asset.name,
        };
      }
    }

    return {
      format: 'slvz',
      project,
      assetStatuses,
    };
  }

  // Standard external-reference .slv
  const jsonText = fs.readFileSync(absPath, 'utf8');
  const project = validateProject(JSON.parse(jsonText));
  const assetStatuses = evaluateProjectAssetsAvailability(project, absPath);

  return {
    format: 'slv',
    project,
    assetStatuses,
  };
}

function collectFilesRecursively(
  dir: string,
  maxDepth = 5,
  depth = 0,
  map = new Map<string, string>(),
): Map<string, string> {
  if (depth > maxDepth || !fs.existsSync(dir)) return map;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return map;
  }

  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isFile()) {
      const lowerKey = entry.name.toLowerCase();
      if (!map.has(lowerKey)) {
        map.set(lowerKey, full);
      }
    } else if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
      collectFilesRecursively(full, maxDepth, depth + 1, map);
    }
  }
  return map;
}

/**
 * Batch relink missing offline assets by scanning a user-selected directory.
 */
export function relinkMissingAssetsInDirectory(params: {
  project: SlivieProject;
  missingAssetIds: string[];
  searchFolder: string;
  currentProjectPath?: string | null;
}): {
  relinkedIds: string[];
  updatedAssets: Record<string, AssetRecord>;
  assetStatuses: Record<string, AssetAvailabilityInfo>;
} {
  const { project, missingAssetIds, searchFolder, currentProjectPath } = params;
  const fileIndex = collectFilesRecursively(path.resolve(searchFolder));

  const relinkedIds: string[] = [];
  const updatedAssets: Record<string, AssetRecord> = {};
  const projectClone = structuredClone(project);

  for (const assetId of missingAssetIds) {
    const asset = projectClone.assets[assetId];
    if (!asset) continue;

    const candidateNames = [
      path.basename(asset.absolutePath || '').toLowerCase(),
      path.basename(asset.relativePath || '').toLowerCase(),
      asset.name.toLowerCase(),
    ].filter(Boolean);

    let matchedPath: string | undefined;
    for (const key of candidateNames) {
      const found = fileIndex.get(key);
      if (found) {
        matchedPath = found;
        break;
      }
    }

    if (matchedPath && fs.existsSync(matchedPath)) {
      const updated = structuredClone(asset);
      updated.absolutePath = matchedPath;
      updated.relativePath = currentProjectPath
        ? path.relative(path.dirname(currentProjectPath), matchedPath)
        : path.basename(matchedPath);
      updatedAssets[assetId] = updated;
      projectClone.assets[assetId] = updated;
      relinkedIds.push(assetId);
    }
  }

  const assetStatuses = evaluateProjectAssetsAvailability(
    projectClone,
    currentProjectPath,
  );

  return {
    relinkedIds,
    updatedAssets,
    assetStatuses,
  };
}

export function relinkSingleAssetToFile(params: {
  project: SlivieProject;
  assetId: string;
  targetFilePath: string;
  currentProjectPath?: string | null;
}): {
  relinkedIds: string[];
  updatedAssets: Record<string, AssetRecord>;
  assetStatuses: Record<string, AssetAvailabilityInfo>;
} {
  const { project, assetId, targetFilePath, currentProjectPath } = params;
  const absTarget = path.resolve(targetFilePath);
  const asset = project.assets[assetId];
  if (!asset || !fs.existsSync(absTarget)) {
    return {
      relinkedIds: [],
      updatedAssets: {},
      assetStatuses: evaluateProjectAssetsAvailability(project, currentProjectPath),
    };
  }

  const projectClone = structuredClone(project);
  const updated = structuredClone(asset);
  const { mimeType } = guessMimeType(absTarget);
  updated.name = path.basename(absTarget);
  updated.mimeType = mimeType;
  updated.absolutePath = absTarget;
  updated.relativePath = currentProjectPath
    ? path.relative(path.dirname(currentProjectPath), absTarget)
    : path.basename(absTarget);

  if (updated.kind === 'image') {
    const dims = inspectImageDimensions(fs.readFileSync(absTarget), mimeType);
    if (dims) {
      updated.width = dims.width;
      updated.height = dims.height;
    }
  }

  projectClone.assets[assetId] = updated;
  const assetStatuses = evaluateProjectAssetsAvailability(
    projectClone,
    currentProjectPath,
  );

  return {
    relinkedIds: [assetId],
    updatedAssets: { [assetId]: updated },
    assetStatuses,
  };
}

export function loadUserPresetsFromDisk(storageFilePath: string): MaterialPreset[] {
  try {
    if (!fs.existsSync(storageFilePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(storageFilePath, 'utf8'));
    if (Array.isArray(parsed)) {
      return parsed as MaterialPreset[];
    }
    return [];
  } catch {
    return [];
  }
}

export function saveUserPresetsToDisk(
  storageFilePath: string,
  presets: MaterialPreset[],
): boolean {
  try {
    fs.mkdirSync(path.dirname(storageFilePath), { recursive: true });
    const customOnly = presets.filter((p) => !p.builtIn);
    fs.writeFileSync(storageFilePath, JSON.stringify(customOnly, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}
