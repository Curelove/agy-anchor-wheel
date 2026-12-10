import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicMoveFileSync, atomicWriteFileSync } from './atomic_fs.mjs';
import { CanvasLayoutStore } from './canvas_layout_store.mjs';
import { inspectFileEncoding } from './encoding.mjs';
import {
  buildBasenameMultiIndex,
  extractMarkdownOutline,
  extractRawMarkdownRefs,
  isRemoteWebUrl,
  resolveMarkdownRef,
} from './md_ref_resolver.mjs';
import { listDirectoryDirectFiles } from './nav_context.mjs';
import {
  canonicalKey,
  normalizeFilePath,
  resolveSafeDirPath,
  resolveSafeReadPath,
  splitPathAndLineRange,
} from './security.mjs';
import { detectMediaBinaries, getMediaMimeForExt } from './video_service.mjs';
import { pruneDirectoryLru } from './waveform_service.mjs';

export const BOARD_IMAGE_EXTS = Object.freeze(
  new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.ico', '.svg'])
);

const MARKDOWN_EXTS = new Set(['.md', '.mdx', '.markdown']);
const MAX_HEADER_READ_BYTES = 65536;
const MAX_SVG_SCAN_BYTES = 4096;
const MAX_INLINE_RAW_BYTES = 160 * 1024;
const MAX_MD_READ_BYTES = 4 * 1024 * 1024;
const MAX_COMPOSITE_BYTES = 24 * 1024 * 1024;
const MAX_PREVIEW_CACHE_FILES = 150;
const MAX_PREVIEW_CACHE_BYTES = 35 * 1024 * 1024;
const MAX_FRAME_CAPTURE_FILES = 60;
const MAX_FRAME_CAPTURE_BYTES = 100 * 1024 * 1024;

function readPngDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return { width: 0, height: 0 };
  if (
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return { width: 0, height: 0 };
  }
  if (buf.toString('ascii', 12, 16) !== 'IHDR') {
    return { width: 0, height: 0 };
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

function readJpegDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { width: 0, height: 0 };
  }
  let offset = 2;
  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (offset + 7 <= buf.length) {
        return {
          height: buf.readUInt16BE(offset + 3),
          width: buf.readUInt16BE(offset + 5),
        };
      }
      break;
    }
    if (offset + segLen > buf.length) break;
    offset += segLen;
  }
  return { width: 0, height: 0 };
}

function readGifDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return { width: 0, height: 0 };
  const sig = buf.toString('ascii', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') return { width: 0, height: 0 };
  return {
    width: buf.readUInt16LE(6),
    height: buf.readUInt16LE(8),
  };
}

function readBmpDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) return { width: 0, height: 0 };
  if (buf[0] !== 0x42 || buf[1] !== 0x4d) return { width: 0, height: 0 };
  const dibSize = buf.readUInt32LE(14);
  if (dibSize === 12) {
    return {
      width: buf.readUInt16LE(18),
      height: buf.readUInt16LE(20),
    };
  }
  if (buf.length < 26) return { width: 0, height: 0 };
  return {
    width: Math.abs(buf.readInt32LE(18)),
    height: Math.abs(buf.readInt32LE(22)),
  };
}

function readWebpDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return { width: 0, height: 0 };
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return { width: 0, height: 0 };
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8 ') {
    if (buf.length < 30) return { width: 0, height: 0 };
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) {
      return { width: 0, height: 0 };
    }
    return {
      width: buf.readUInt16LE(26) & 0x3fff,
      height: buf.readUInt16LE(28) & 0x3fff,
    };
  }
  if (chunk === 'VP8L') {
    if (buf.length < 25 || buf[20] !== 0x2f) return { width: 0, height: 0 };
    const bits = buf.readUInt32LE(21);
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  if (chunk === 'VP8X') {
    if (buf.length < 30) return { width: 0, height: 0 };
    const wMinus1 = buf[24] | (buf[25] << 8) | (buf[26] << 16);
    const hMinus1 = buf[27] | (buf[28] << 8) | (buf[29] << 16);
    return {
      width: wMinus1 + 1,
      height: hMinus1 + 1,
    };
  }
  return { width: 0, height: 0 };
}

function parseSvgNumericAttr(rawVal) {
  const m = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(?:px)?\s*$/i.exec(String(rawVal || ''));
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function readSvgDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 5) return { width: 0, height: 0 };
  const head = buf.subarray(0, Math.min(buf.length, MAX_SVG_SCAN_BYTES)).toString('utf8');
  const svgTag = /<svg\b([^>]*)>/i.exec(head);
  if (!svgTag) return { width: 0, height: 0 };
  const attrs = svgTag[1] || '';

  const wMatch = /(?:^|[\s])width\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
  const hMatch = /(?:^|[\s])height\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
  const vbMatch = /(?:^|[\s])viewBox\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);

  const attrW = parseSvgNumericAttr(wMatch ? (wMatch[1] ?? wMatch[2]) : '');
  const attrH = parseSvgNumericAttr(hMatch ? (hMatch[1] ?? hMatch[2]) : '');

  let vbW = 0;
  let vbH = 0;
  if (vbMatch) {
    const vbRaw = String(vbMatch[1] ?? vbMatch[2] ?? '').trim();
    const parts = vbRaw.split(/[\s,]+/).filter(Boolean);
    if (parts.length === 4) {
      const wNum = Number(parts[2]);
      const hNum = Number(parts[3]);
      if (Number.isFinite(wNum) && wNum > 0 && Number.isFinite(hNum) && hNum > 0) {
        vbW = wNum;
        vbH = hNum;
      }
    }
  }

  if (attrW > 0 && attrH > 0) {
    return { width: Math.round(attrW), height: Math.round(attrH) };
  }
  if (vbW > 0 && vbH > 0) {
    if (attrW > 0) {
      return { width: Math.round(attrW), height: Math.max(1, Math.round((attrW * vbH) / vbW)) };
    }
    if (attrH > 0) {
      return { width: Math.max(1, Math.round((attrH * vbW) / vbH)), height: Math.round(attrH) };
    }
    return { width: Math.round(vbW), height: Math.round(vbH) };
  }
  return { width: 0, height: 0 };
}

function parseImageHeaderBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return { width: 0, height: 0 };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return readPngDimensions(buf);
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    return readJpegDimensions(buf);
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return readGifDimensions(buf);
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return readBmpDimensions(buf);
  }
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) {
    return readWebpDimensions(buf);
  }
  return readSvgDimensions(buf);
}

/**
 * Reads only the leading header bytes (up to 64KB) of an image file via low-level fd I/O
 * and extracts pixel dimensions without loading the full image into memory.
 */
export function readImageHeaderDimensions(filePath) {
  if (!filePath || typeof filePath !== 'string') return { width: 0, height: 0 };
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size <= 0) return { width: 0, height: 0 };
    const toRead = Math.min(MAX_HEADER_READ_BYTES, st.size);
    const buf = Buffer.allocUnsafe(toRead);
    let offset = 0;
    while (offset < toRead) {
      const n = fs.readSync(fd, buf, offset, toRead - offset, offset);
      if (n <= 0) break;
      offset += n;
    }
    const dims = parseImageHeaderBuffer(offset === toRead ? buf : buf.subarray(0, offset));
    const width = Number.isFinite(dims.width) && dims.width > 0 ? Math.round(dims.width) : 0;
    const height = Number.isFinite(dims.height) && dims.height > 0 ? Math.round(dims.height) : 0;
    return width > 0 && height > 0 ? { width, height } : { width: 0, height: 0 };
  } catch {
    return { width: 0, height: 0 };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function matchFenceTransition(line, inFence, fenceChar, fenceLen) {
  const trimmed = String(line || '').trim();
  const fm = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
  if (!fm) return null;
  const run = fm[1];
  const ch = run[0];
  const rest = fm[2] || '';
  if (!inFence) {
    if (ch === '`' && rest.includes('`')) return null;
    return { inFence: true, fenceChar: ch, fenceLen: run.length };
  }
  if (ch === fenceChar && run.length >= fenceLen && /^\s*$/.test(rest)) {
    return { inFence: false, fenceChar: '', fenceLen: 0 };
  }
  return null;
}

function parseMarkdownImageDest(rawInside) {
  let s = String(rawInside || '').trim();
  if (!s) return '';
  if (s.startsWith('<')) {
    const closeIdx = s.indexOf('>');
    if (closeIdx > 1) return s.slice(1, closeIdx).trim();
  }
  const titleMatch = /^(.+?)\s+(?:"[^"]*"|'[^']*')\s*$/.exec(s);
  if (titleMatch) s = titleMatch[1].trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  return s;
}

function hasImageExtension(rawTarget) {
  const s = parseMarkdownImageDest(rawTarget);
  if (!s) return false;
  const { pathPart } = splitPathAndLineRange(s);
  let clean = pathPart || s;
  const qIdx = clean.indexOf('?');
  if (qIdx > 0) clean = clean.slice(0, qIdx);
  const hIdx = clean.indexOf('#');
  if (hIdx > 0) clean = clean.slice(0, hIdx);
  clean = clean.replace(/[\\/]+$/, '');
  const ext = path.extname(clean).toLowerCase();
  return BOARD_IMAGE_EXTS.has(ext);
}

function extractExplicitMarkdownImages(markdownText) {
  const results = [];
  const lines = String(markdownText || '').split(/\r?\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  const MD_IMG_RE = /!\[([^\]]*)\]\(([^)\r\n]+)\)/g;
  const HTML_IMG_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)')[^>]*>/gi;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineText = lines[idx];
    const lineNum = idx + 1;
    const nextFence = matchFenceTransition(lineText, inFence, fenceChar, fenceLen);
    if (nextFence) {
      inFence = nextFence.inFence;
      fenceChar = nextFence.fenceChar;
      fenceLen = nextFence.fenceLen;
      continue;
    }
    if (inFence || lineText.length > 4096) continue;

    MD_IMG_RE.lastIndex = 0;
    let m;
    while ((m = MD_IMG_RE.exec(lineText)) !== null) {
      const alt = String(m[1] || '').trim();
      const rawDest = parseMarkdownImageDest(m[2]);
      if (!rawDest) continue;
      results.push({
        line: lineNum,
        col: m.index,
        kind: 'markdown_image',
        isExplicitImage: true,
        isRemote: isRemoteWebUrl(rawDest) || /^data:/i.test(rawDest),
        label: alt,
        rawTarget: rawDest,
        rawOriginal: String(m[2] || '').trim(),
      });
    }

    HTML_IMG_RE.lastIndex = 0;
    while ((m = HTML_IMG_RE.exec(lineText)) !== null) {
      const rawDest = String(m[1] || m[2] || '').trim();
      if (!rawDest) continue;
      const altM = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
      const alt = String(altM?.[1] || altM?.[2] || '').trim();
      results.push({
        line: lineNum,
        col: m.index,
        kind: 'html_image',
        isExplicitImage: true,
        isRemote: isRemoteWebUrl(rawDest) || /^data:/i.test(rawDest),
        label: alt,
        rawTarget: rawDest,
        rawOriginal: rawDest,
      });
    }
  }

  return results;
}

function findNearestSectionTitle(outline, lineNo) {
  if (!Array.isArray(outline) || !outline.length || !Number.isFinite(Number(lineNo))) return '';
  let best = '';
  for (const h of outline) {
    if (Number(h.line) <= lineNo) {
      best = String(h.text || '');
    } else {
      break;
    }
  }
  return best;
}

function sanitizeFilenamePrefix(rawPath, isDirectory = false) {
  const rawBase = isDirectory ? path.basename(rawPath) : path.basename(rawPath, path.extname(rawPath));
  const cleaned = String(rawBase || '')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return cleaned || 'board';
}

function formatTimestampCompact(date = new Date()) {
  const pad = (v) => String(v).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function dedupeRoots(roots = []) {
  const out = [];
  const seen = new Set();
  for (const r of roots) {
    const norm = normalizeFilePath(r);
    if (!norm) continue;
    const k = canonicalKey(norm);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(norm);
  }
  return out;
}

export class ImageBoardService {
  constructor(dataDir, { previewService = null, videoService = null, backlinkIndex = null, ffmpegBin } = {}) {
    this.dataDir = path.resolve(String(dataDir || process.cwd()));
    this.layoutStore = new CanvasLayoutStore(this.dataDir);
    this.previewService = previewService || null;
    this.videoService = videoService || null;
    this.backlinkIndex = backlinkIndex || null;
    if (ffmpegBin !== undefined) {
      this.ffmpegBin = String(ffmpegBin || '');
    } else if (this.previewService?.ffmpegBin) {
      this.ffmpegBin = String(this.previewService.ffmpegBin);
    } else if (this.videoService?.ffmpegBin) {
      this.ffmpegBin = String(this.videoService.ffmpegBin);
    } else {
      this.ffmpegBin = detectMediaBinaries({ dataDir: this.dataDir }).ffmpegBin || '';
    }
    this.previewCacheDir = path.join(this.dataDir, 'preview_cache');
    this.frameCapturesDir = path.join(this.dataDir, 'frame_captures');
    this.boardDropsDir = path.join(this.dataDir, 'board_drops');
    this.activeProcs = new Set();
    this.inflightThumbs = new Map();
    this.disposed = false;
  }

  refreshBinaries() {
    const bins = detectMediaBinaries({ dataDir: this.dataDir, force: true });
    this.ffmpegBin = bins.ffmpegBin || '';
    return bins;
  }

  dispose() {
    this.disposed = true;
    for (const child of this.activeProcs) {
      try {
        child.kill();
      } catch {}
    }
    this.activeProcs.clear();
    this.inflightThumbs.clear();
  }

  #buildRawUrls(filePath, mediaBaseUrl = '') {
    const token = String(this.videoService?.mediaToken || '');
    const qs = new URLSearchParams({ token, path: filePath });
    const relRawUrl = `/api/file/raw?${qs.toString()}`;
    const base = String(mediaBaseUrl || '').trim().replace(/\/+$/, '');
    const rawUrl = base ? `${base}${relRawUrl}` : relRawUrl;
    return { rawUrl, relRawUrl };
  }

  #buildBoardItem({
    index,
    itemPath,
    name,
    sizeBytes,
    mtimeMs,
    label,
    sectionTitle = '',
    lineNo = null,
    mediaBaseUrl = '',
    isExternal = false,
    isImportedDrop = false,
  }) {
    const ext = path.extname(name || itemPath).toLowerCase();
    const { rawUrl, relRawUrl } = this.#buildRawUrls(itemPath, mediaBaseUrl);
    const dims = readImageHeaderDimensions(itemPath);
    return {
      index,
      key: canonicalKey(itemPath),
      path: itemPath,
      name,
      ext: ext.replace(/^\./, ''),
      sizeBytes: Number(sizeBytes || 0),
      mtimeMs: Number(mtimeMs || 0),
      naturalWidth: dims.width,
      naturalHeight: dims.height,
      label: label || name,
      sectionTitle,
      lineNo,
      rawUrl,
      relRawUrl,
      ...(isExternal ? { isExternal: true } : {}),
      ...(isImportedDrop ? { isImportedDrop: true } : {}),
    };
  }

  #mergeSavedExtrasAndRemovals(baseItems, layout, mediaBaseUrl = '') {
    const removedSet = new Set(Array.isArray(layout?.removedKeys) ? layout.removedKeys : []);
    const merged = [];
    const seen = new Set();
    for (const it of baseItems) {
      if (!it || !it.key) continue;
      if (removedSet.has(it.key) || seen.has(it.key)) continue;
      seen.add(it.key);
      merged.push({ ...it, index: merged.length });
    }
    const extras = Array.isArray(layout?.extraItems) ? layout.extraItems : [];
    for (const ex of extras) {
      const rawP = String(ex?.path || '').trim();
      if (!rawP) continue;
      const safe = resolveSafeReadPath(rawP);
      if (!safe.ok) continue;
      const ext = path.extname(safe.filePath).toLowerCase();
      if (!BOARD_IMAGE_EXTS.has(ext)) continue;
      if (seen.has(safe.key) || removedSet.has(safe.key)) continue;
      seen.add(safe.key);
      const fname = path.basename(safe.filePath);
      merged.push(
        this.#buildBoardItem({
          index: merged.length,
          itemPath: safe.filePath,
          name: fname,
          sizeBytes: safe.stat?.size,
          mtimeMs: safe.stat?.mtimeMs,
          label: ex?.label || fname,
          mediaBaseUrl,
          isExternal: true,
        })
      );
    }
    return merged;
  }

  #ensureBoardDropsDir() {
    try {
      fs.mkdirSync(this.boardDropsDir, { recursive: true });
    } catch {}
  }

  #pruneBoardDropsIfNeeded() {
    pruneDirectoryLru(this.boardDropsDir, {
      maxFiles: 120,
      maxBytes: 80 * 1024 * 1024,
      skipSuffixes: ['.tmp'],
    });
  }

  #resolveLayoutTarget(rawPath, sourceType = 'auto') {
    const reqType = String(sourceType || 'auto').trim().toLowerCase();
    if (reqType === 'directory') {
      const safeDir = resolveSafeDirPath(rawPath);
      if (!safeDir.ok) return { ok: false, error: safeDir.error };
      return { ok: true, resolvedPath: safeDir.dirPath, effType: 'directory' };
    }
    if (reqType === 'image' || reqType === 'markdown') {
      const safeFile = resolveSafeReadPath(rawPath);
      if (!safeFile.ok) return { ok: false, error: safeFile.error };
      return { ok: true, resolvedPath: safeFile.filePath, effType: reqType };
    }
    const dirCheck = resolveSafeDirPath(rawPath);
    if (dirCheck.ok) {
      return { ok: true, resolvedPath: dirCheck.dirPath, effType: 'directory' };
    }
    const fileCheck = resolveSafeReadPath(rawPath);
    if (!fileCheck.ok) {
      return { ok: false, error: fileCheck.error || dirCheck.error || '无法读取目标路径' };
    }
    const ext = path.extname(fileCheck.filePath).toLowerCase();
    if (BOARD_IMAGE_EXTS.has(ext)) {
      return { ok: true, resolvedPath: fileCheck.filePath, effType: 'image' };
    }
    if (MARKDOWN_EXTS.has(ext)) {
      return { ok: true, resolvedPath: fileCheck.filePath, effType: 'markdown' };
    }
    return {
      ok: false,
      error: `当前文件格式（${ext || '无扩展名'}）不支持图片画板；请选择图片、图片文件夹或 Markdown 文档`,
    };
  }

  #ensurePreviewCacheDir() {
    try {
      fs.mkdirSync(this.previewCacheDir, { recursive: true });
    } catch {}
  }

  #ensureFrameCapturesDir() {
    try {
      fs.mkdirSync(this.frameCapturesDir, { recursive: true });
    } catch {}
  }

  #prunePreviewCacheIfNeeded() {
    pruneDirectoryLru(this.previewCacheDir, {
      maxFiles: MAX_PREVIEW_CACHE_FILES,
      maxBytes: MAX_PREVIEW_CACHE_BYTES,
      skipSuffixes: ['.tmp', '.tmp.jpg'],
    });
  }

  #pruneFrameCapturesIfNeeded() {
    pruneDirectoryLru(this.frameCapturesDir, {
      maxFiles: MAX_FRAME_CAPTURE_FILES,
      maxBytes: MAX_FRAME_CAPTURE_BYTES,
      skipSuffixes: ['.tmp', '.tmp.png', '.tmp.jpg'],
    });
  }

  #runFfmpeg(args, timeoutMs = 6000) {
    return new Promise((resolve, reject) => {
      if (this.disposed) {
        reject(new Error('ImageBoardService disposed'));
        return;
      }
      if (!this.ffmpegBin) {
        reject(new Error('ffmpeg unavailable'));
        return;
      }
      const child = execFile(
        this.ffmpegBin,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 },
        (err, stdout, stderr) => {
          this.activeProcs.delete(child);
          if (err) {
            reject(new Error(String(stderr || err.message || 'ffmpeg failed').slice(-240)));
          } else {
            resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
          }
        }
      );
      this.activeProcs.add(child);
    });
  }

  resolveBoard(
    rawPath,
    { sourceType = 'auto', workspaceRoots = [], maxImages = 200, mediaBaseUrl = '', includeSiblings = false } = {}
  ) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const safeMaxImages = Math.max(1, Math.min(500, Math.round(Number(maxImages) || 200)));
    const reqType = String(sourceType || 'auto').trim().toLowerCase();
    const hasFfmpegThumb = Boolean(this.ffmpegBin);
    const wantSiblings = Boolean(includeSiblings);

    let effType = reqType;
    let safeDir = null;
    let safeFile = null;

    if (reqType === 'directory') {
      safeDir = resolveSafeDirPath(rawPath);
      if (!safeDir.ok) return { ok: false, error: safeDir.error };
    } else if (reqType === 'image' || reqType === 'markdown') {
      safeFile = resolveSafeReadPath(rawPath);
      if (!safeFile.ok) return { ok: false, error: safeFile.error };
    } else {
      const dirCheck = resolveSafeDirPath(rawPath);
      if (dirCheck.ok) {
        effType = 'directory';
        safeDir = dirCheck;
      } else {
        const fileCheck = resolveSafeReadPath(rawPath);
        if (!fileCheck.ok) {
          return { ok: false, error: fileCheck.error || dirCheck.error || '无法读取目标路径' };
        }
        safeFile = fileCheck;
        const ext = path.extname(fileCheck.filePath).toLowerCase();
        if (BOARD_IMAGE_EXTS.has(ext)) {
          effType = 'image';
        } else if (MARKDOWN_EXTS.has(ext)) {
          effType = 'markdown';
        } else {
          return {
            ok: false,
            error: `当前文件格式（${ext || '无扩展名'}）不支持图片画板；请选择图片、图片文件夹或 Markdown 文档`,
          };
        }
      }
    }

    if (effType === 'directory') {
      const dirPath = safeDir.dirPath;
      const scanLimit = Math.min(500, Math.max(safeMaxImages, 200));
      const listing = listDirectoryDirectFiles(dirPath, { maxFiles: scanLimit, includeStats: true });
      if (!listing.ok) return { ok: false, error: listing.error };

      const imgFiles = listing.files.filter((f) =>
        BOARD_IMAGE_EXTS.has(path.extname(f.name || f.path).toLowerCase())
      );
      const totalImages = imgFiles.length;
      const truncated = Boolean(listing.truncated || totalImages > safeMaxImages);
      const sliced = imgFiles.slice(0, safeMaxImages);

      const items = sliced.map((f, idx) =>
        this.#buildBoardItem({
          index: idx,
          itemPath: f.path,
          name: f.name,
          sizeBytes: f.sizeBytes,
          mtimeMs: f.mtimeMs,
          label: f.name,
          mediaBaseUrl,
        })
      );
      const loaded = this.layoutStore.loadLayout(dirPath, 'directory');
      const finalItems = this.#mergeSavedExtrasAndRemovals(items, loaded.layout, mediaBaseUrl);

      return {
        ok: true,
        sourceType: 'directory',
        sourcePath: dirPath,
        parentDir: dirPath,
        focusPath: '',
        title: path.basename(dirPath) || dirPath,
        items: finalItems,
        initialIndex: 0,
        siblingCount: items.length,
        totalImages,
        truncated,
        skippedRemoteCount: 0,
        skippedMissingCount: 0,
        hasFfmpegThumb,
        layout: loaded.layout,
        layoutCorrupt: loaded.corrupt,
      };
    }

    if (effType === 'image') {
      const filePath = safeFile.filePath;
      const fileExt = path.extname(filePath).toLowerCase();
      if (!BOARD_IMAGE_EXTS.has(fileExt)) {
        return { ok: false, error: '目标文件不是支持的图片格式' };
      }
      const parentDir = path.dirname(filePath);
      const targetKey = canonicalKey(filePath);

      if (!wantSiblings) {
        const siblingListing = listDirectoryDirectFiles(parentDir, { maxFiles: 500, includeStats: false });
        const siblingImgFiles = siblingListing.ok
          ? siblingListing.files.filter((f) => BOARD_IMAGE_EXTS.has(path.extname(f.name || f.path).toLowerCase()))
          : [];
        const hasTargetInListing = siblingImgFiles.some((f) => canonicalKey(f.path) === targetKey);
        const siblingCount = Math.max(1, siblingImgFiles.length + (hasTargetInListing ? 0 : 1));
        const fileName = path.basename(filePath);
        const item = this.#buildBoardItem({
          index: 0,
          itemPath: filePath,
          name: fileName,
          sizeBytes: safeFile.stat?.size,
          mtimeMs: safeFile.stat?.mtimeMs,
          label: fileName,
          mediaBaseUrl,
        });
        const loaded = this.layoutStore.loadLayout(filePath, 'image');
        const finalItems = this.#mergeSavedExtrasAndRemovals([item], loaded.layout, mediaBaseUrl);

        return {
          ok: true,
          sourceType: 'image',
          sourcePath: filePath,
          parentDir,
          focusPath: filePath,
          title: fileName,
          items: finalItems.length ? finalItems : [item],
          initialIndex: 0,
          siblingCount,
          totalImages: 1,
          truncated: false,
          skippedRemoteCount: 0,
          skippedMissingCount: 0,
          hasFfmpegThumb,
          layout: loaded.layout,
          layoutCorrupt: loaded.corrupt,
        };
      }

      // includeSiblings === true -> load full sibling directory as directory board with focusPath set
      const scanLimit = Math.min(500, Math.max(safeMaxImages, 200));
      const listing = listDirectoryDirectFiles(parentDir, { maxFiles: scanLimit, includeStats: true });
      let imgFiles = listing.ok
        ? listing.files.filter((f) => BOARD_IMAGE_EXTS.has(path.extname(f.name || f.path).toLowerCase()))
        : [];

      let hitIdx = imgFiles.findIndex((f) => canonicalKey(f.path) === targetKey);
      if (hitIdx === -1) {
        imgFiles = [
          {
            path: filePath,
            name: path.basename(filePath),
            sizeBytes: Number(safeFile.stat?.size || 0),
            mtimeMs: Number(safeFile.stat?.mtimeMs || 0),
          },
          ...imgFiles,
        ];
        hitIdx = 0;
      }

      const totalImages = imgFiles.length;
      let truncated = Boolean((listing.ok && listing.truncated) || totalImages > safeMaxImages);
      let sliced = imgFiles;
      let initialIndex = hitIdx;

      if (imgFiles.length > safeMaxImages) {
        if (hitIdx < safeMaxImages) {
          sliced = imgFiles.slice(0, safeMaxImages);
          initialIndex = hitIdx;
        } else {
          const half = Math.floor(safeMaxImages / 2);
          let winStart = Math.max(0, hitIdx - half);
          let winEnd = winStart + safeMaxImages;
          if (winEnd > imgFiles.length) {
            winEnd = imgFiles.length;
            winStart = Math.max(0, winEnd - safeMaxImages);
          }
          sliced = imgFiles.slice(winStart, winEnd);
          initialIndex = hitIdx - winStart;
        }
        truncated = true;
      }

      const items = sliced.map((f, idx) =>
        this.#buildBoardItem({
          index: idx,
          itemPath: f.path,
          name: f.name,
          sizeBytes: f.sizeBytes,
          mtimeMs: f.mtimeMs,
          label: f.name,
          mediaBaseUrl,
        })
      );
      const loaded = this.layoutStore.loadLayout(parentDir, 'directory');
      const finalItems = this.#mergeSavedExtrasAndRemovals(items, loaded.layout, mediaBaseUrl);

      return {
        ok: true,
        sourceType: 'directory',
        sourcePath: parentDir,
        parentDir,
        focusPath: filePath,
        title: path.basename(parentDir) || parentDir,
        items: finalItems,
        initialIndex,
        siblingCount: items.length,
        totalImages,
        truncated,
        skippedRemoteCount: 0,
        skippedMissingCount: 0,
        hasFfmpegThumb,
        layout: loaded.layout,
        layoutCorrupt: loaded.corrupt,
      };
    }

    // effType === 'markdown'
    const mdPath = safeFile.filePath;
    const decoded = inspectFileEncoding(mdPath, { maxBytes: MAX_MD_READ_BYTES });
    if (!decoded.ok) return { ok: false, error: decoded.error };
    if (decoded.isBinary) return { ok: false, error: '目标文件为二进制内容，无法解析 Markdown 图片引用' };

    const text = String(decoded.text || '');
    const sourceDir = path.dirname(mdPath);
    const outline = extractMarkdownOutline(text);

    const explicitImages = extractExplicitMarkdownImages(text);
    const rawRefs = extractRawMarkdownRefs(text, {
      sourceDir,
      allowExistingDir: false,
      allowWildcard: false,
    });

    const textLines = text.split(/\r?\n/);
    const mergedCandidates = [];
    const seenLineTarget = new Set();
    let seqCounter = 0;

    for (const img of explicitImages) {
      const dedupKey = `${img.line}|${img.rawTarget.toLowerCase()}`;
      if (seenLineTarget.has(dedupKey)) continue;
      seenLineTarget.add(dedupKey);
      if (img.rawOriginal && img.rawOriginal !== img.rawTarget) {
        seenLineTarget.add(`${img.line}|${img.rawOriginal.toLowerCase()}`);
      }
      mergedCandidates.push({
        line: img.line,
        col: img.col,
        seq: seqCounter++,
        kind: img.kind,
        isExplicitImage: true,
        isRemote: img.isRemote,
        label: img.label,
        rawTarget: img.rawTarget,
      });
    }

    for (const ref of rawRefs) {
      const lineNum = Number(ref.line || 0);
      const parsedTarget =
        ref.kind === 'markdown' ? parseMarkdownImageDest(ref.rawTarget) : String(ref.rawTarget || '').trim();
      if (!parsedTarget) continue;
      const dedupKey = `${lineNum}|${parsedTarget.toLowerCase()}`;
      const origDedupKey = `${lineNum}|${String(ref.rawTarget || '').trim().toLowerCase()}`;
      if (seenLineTarget.has(dedupKey) || seenLineTarget.has(origDedupKey)) continue;
      seenLineTarget.add(dedupKey);

      const lineStr = textLines[lineNum - 1] || '';
      const col = lineStr ? Math.max(0, lineStr.indexOf(ref.rawTarget)) : 999999;
      mergedCandidates.push({
        line: lineNum,
        col,
        seq: seqCounter++,
        kind: ref.kind || 'inline_path',
        isExplicitImage: false,
        isRemote: false,
        label: String(ref.label || '').trim(),
        rawTarget: parsedTarget,
      });
    }

    mergedCandidates.sort((a, b) => a.line - b.line || a.col - b.col || a.seq - b.seq);

    const searchRoots = dedupeRoots([
      ...(Array.isArray(workspaceRoots) ? workspaceRoots : []),
      ...(Array.isArray(this.backlinkIndex?.workspaceRoots) ? this.backlinkIndex.workspaceRoots : []),
      ...(Array.isArray(this.backlinkIndex?.extraScanDirs) ? this.backlinkIndex.extraScanDirs : []),
    ]);
    const allFilesMap = this.backlinkIndex?.allFiles || null;
    const basenameMultiMap = allFilesMap && allFilesMap.size ? buildBasenameMultiIndex(allFilesMap) : null;

    const items = [];
    const seenImageKeys = new Set();
    let skippedRemoteCount = 0;
    let skippedMissingCount = 0;
    let totalImages = 0;
    let truncated = false;

    for (const cand of mergedCandidates) {
      if (cand.isRemote) {
        skippedRemoteCount += 1;
        continue;
      }

      const targetHasImageExt = hasImageExtension(cand.rawTarget);
      if (!cand.isExplicitImage && !targetHasImageExt) {
        continue;
      }

      const resolved = resolveMarkdownRef({
        rawTarget: cand.rawTarget,
        kind: cand.kind === 'markdown_image' || cand.kind === 'html_image' ? 'markdown' : cand.kind,
        label: cand.label,
        line: cand.line,
        sourcePath: mdPath,
        sourceDir,
        searchRoots,
        allFilesMap,
        basenameMultiMap,
      });

      if (resolved.category === 'remote_url') {
        skippedRemoteCount += 1;
        continue;
      }
      if (resolved.category === 'blocked_unc_or_device' || resolved.category === 'blocked_sensitive') {
        continue;
      }
      if (!resolved.exists || resolved.isDirectory || !resolved.resolvedPath) {
        skippedMissingCount += 1;
        continue;
      }

      const imgExt = path.extname(resolved.resolvedPath).toLowerCase();
      if (!BOARD_IMAGE_EXTS.has(imgExt)) {
        continue;
      }

      const safeImg = resolveSafeReadPath(resolved.resolvedPath);
      if (!safeImg.ok) {
        skippedMissingCount += 1;
        continue;
      }

      if (seenImageKeys.has(safeImg.key)) {
        continue;
      }
      seenImageKeys.add(safeImg.key);
      totalImages += 1;

      if (items.length >= safeMaxImages) {
        truncated = true;
        continue;
      }

      const imgName = path.basename(safeImg.filePath);
      const cleanLabel =
        cand.label && cand.label !== cand.rawTarget && !/[\\/]/.test(cand.label)
          ? cand.label
          : cand.label && cand.isExplicitImage
          ? cand.label
          : imgName;

      items.push(
        this.#buildBoardItem({
          index: items.length,
          itemPath: safeImg.filePath,
          name: imgName,
          sizeBytes: safeImg.stat?.size,
          mtimeMs: safeImg.stat?.mtimeMs,
          label: cleanLabel || imgName,
          sectionTitle: findNearestSectionTitle(outline, cand.line),
          lineNo: cand.line || null,
          mediaBaseUrl,
        })
      );
    }

    const loaded = this.layoutStore.loadLayout(mdPath, 'markdown');
    const finalItems = this.#mergeSavedExtrasAndRemovals(items, loaded.layout, mediaBaseUrl);

    return {
      ok: true,
      sourceType: 'markdown',
      sourcePath: mdPath,
      parentDir: sourceDir,
      focusPath: '',
      title: path.basename(mdPath),
      items: finalItems,
      initialIndex: 0,
      siblingCount: items.length,
      totalImages,
      truncated,
      skippedRemoteCount,
      skippedMissingCount,
      hasFfmpegThumb,
      layout: loaded.layout,
      layoutCorrupt: loaded.corrupt,
    };
  }

  saveLayout(rawPath, { sourceType = 'auto', viewport = null, items = {}, extraItems, removedKeys, prefs } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const target = this.#resolveLayoutTarget(rawPath, sourceType);
    if (!target.ok) return { ok: false, error: target.error };
    return this.layoutStore.saveLayout(target.resolvedPath, target.effType, {
      viewport,
      items,
      extraItems,
      removedKeys,
      prefs,
    });
  }

  resolveItemOrFolder(rawInput, { mediaBaseUrl = '', maxImages = 60 } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    let cleaned = String(rawInput || '').trim();
    if (!cleaned) return { ok: false, error: '请输入有效的本地图片或文件夹路径' };
    if (
      (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
      (cleaned.startsWith("'") && cleaned.endsWith("'")) ||
      (cleaned.startsWith('`') && cleaned.endsWith('`'))
    ) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    if (/^antigravity-ide:\/\/file/i.test(cleaned)) {
      cleaned = 'file://' + cleaned.replace(/^antigravity-ide:\/\/file/i, '');
    } else if (/^vscode-file:\/\/vscode-app/i.test(cleaned)) {
      cleaned = 'file://' + cleaned.replace(/^vscode-file:\/\/vscode-app/i, '');
    }
    if (/^file:\/\//i.test(cleaned)) {
      try {
        const u = new URL(cleaned);
        let p = decodeURIComponent(u.pathname || '');
        if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
        cleaned = p;
      } catch {
        cleaned = cleaned.replace(/^file:\/+/i, '');
      }
    }
    cleaned = cleaned.trim();
    if (!cleaned) return { ok: false, error: '请输入有效的本地图片或文件夹路径' };

    const safeFile = resolveSafeReadPath(cleaned);
    if (safeFile.ok) {
      const ext = path.extname(safeFile.filePath).toLowerCase();
      if (!BOARD_IMAGE_EXTS.has(ext)) {
        return { ok: false, error: `该文件格式（${ext || '无扩展名'}）不是受支持的图片格式` };
      }
      const fname = path.basename(safeFile.filePath);
      const item = this.#buildBoardItem({
        index: 0,
        itemPath: safeFile.filePath,
        name: fname,
        sizeBytes: safeFile.stat?.size,
        mtimeMs: safeFile.stat?.mtimeMs,
        label: fname,
        mediaBaseUrl,
        isExternal: true,
      });
      return { ok: true, kind: 'image', items: [item] };
    }

    const safeDir = resolveSafeDirPath(cleaned);
    if (safeDir.ok) {
      const safeCap = Math.max(1, Math.min(120, Math.round(Number(maxImages) || 60)));
      const listing = listDirectoryDirectFiles(safeDir.dirPath, { maxFiles: Math.max(safeCap, 200), includeStats: true });
      if (!listing.ok) return { ok: false, error: listing.error };
      const imgFiles = listing.files.filter((f) => BOARD_IMAGE_EXTS.has(path.extname(f.name || f.path).toLowerCase()));
      if (!imgFiles.length) {
        return { ok: false, error: '该文件夹下没有可直接添加的本地图片' };
      }
      const sliced = imgFiles.slice(0, safeCap);
      const items = sliced.map((f, idx) =>
        this.#buildBoardItem({
          index: idx,
          itemPath: f.path,
          name: f.name,
          sizeBytes: f.sizeBytes,
          mtimeMs: f.mtimeMs,
          label: f.name,
          mediaBaseUrl,
          isExternal: true,
        })
      );
      return {
        ok: true,
        kind: 'directory',
        dirPath: safeDir.dirPath,
        totalImages: imgFiles.length,
        truncated: imgFiles.length > sliced.length,
        items,
      };
    }

    return { ok: false, error: safeFile.error || safeDir.error || '找不到该路径或无法读取目标文件' };
  }

  async importDroppedImage({ dataBase64 = '', fileName = '', mediaBaseUrl = '' } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const rawStr = String(dataBase64 || '').trim();
    const headerMatch = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,/i.exec(rawStr);
    if (!headerMatch) {
      return { ok: false, error: '仅支持导入 PNG、JPEG、WebP、GIF 或 BMP 格式图片' };
    }
    const fmt = headerMatch[1].toLowerCase();
    const ext = fmt === 'jpeg' ? '.jpg' : `.${fmt}`;
    const cleanB64 = rawStr.slice(headerMatch[0].length).replace(/\s+/g, '');
    if (!cleanB64 || cleanB64.length > Math.ceil((MAX_COMPOSITE_BYTES * 4) / 3) + 16) {
      return { ok: false, error: '拖入的图片数据为空或超过 24MB 上限' };
    }
    const buf = Buffer.from(cleanB64, 'base64');
    if (!buf.length || buf.length > MAX_COMPOSITE_BYTES) {
      return { ok: false, error: '拖入的图片数据为空或超过 24MB 上限' };
    }

    this.#ensureBoardDropsDir();
    const sha = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20);
    const safePrefix = sanitizeFilenamePrefix(fileName || 'drop', false).slice(0, 28);
    const outFileName = `${safePrefix}_${sha}${ext}`;
    const outPath = path.join(this.boardDropsDir, outFileName);

    try {
      if (!fs.existsSync(outPath)) {
        atomicWriteFileSync(outPath, buf, { mode: 0o600 });
      }
      const dims = readImageHeaderDimensions(outPath);
      if (!dims.width || !dims.height) {
        try {
          fs.unlinkSync(outPath);
        } catch {}
        return { ok: false, error: '图片文件头无效，无法识别尺寸' };
      }
      this.#pruneBoardDropsIfNeeded();
      const st = fs.statSync(outPath);
      const displayName = String(fileName || '').trim() ? path.basename(String(fileName).trim()) : outFileName;
      const item = this.#buildBoardItem({
        index: 0,
        itemPath: outPath,
        name: displayName,
        sizeBytes: st.size,
        mtimeMs: st.mtimeMs,
        label: displayName,
        mediaBaseUrl,
        isExternal: true,
        isImportedDrop: true,
      });
      return { ok: true, item };
    } catch (err) {
      return { ok: false, error: `导入拖入图片失败：${String(err?.message || err)}` };
    }
  }

  resetLayout(rawPath, { sourceType = 'auto' } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const target = this.#resolveLayoutTarget(rawPath, sourceType);
    if (!target.ok) return { ok: false, error: target.error };
    return this.layoutStore.resetLayout(target.resolvedPath, target.effType);
  }

  async getImageThumb(rawPath, { width = 320 } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) return { ok: false, error: safe.error };
    const { filePath, key, stat } = safe;
    const ext = path.extname(filePath).toLowerCase();
    if (!BOARD_IMAGE_EXTS.has(ext)) {
      return { ok: false, error: '目标文件不是支持的图片格式' };
    }

    if (stat.size <= MAX_INLINE_RAW_BYTES && ext !== '.svg') {
      try {
        const buf = fs.readFileSync(filePath);
        const mime = getMediaMimeForExt(ext);
        return {
          ok: true,
          mode: 'inline_raw',
          dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        };
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }

    const reqWidth = Math.round(Number(width) || 320);
    if (!this.ffmpegBin || ext === '.svg') {
      if (ext !== '.svg' && reqWidth >= 600 && stat.size <= 4 * 1024 * 1024) {
        try {
          const buf = fs.readFileSync(filePath);
          const mime = getMediaMimeForExt(ext);
          return {
            ok: true,
            mode: 'inline_raw_capture',
            dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
          };
        } catch (err) {
          return { ok: false, error: String(err?.message || err) };
        }
      }
      return {
        ok: true,
        mode: 'raw_fallback',
        dataUrl: '',
      };
    }

    const effWidth = Math.max(120, Math.min(1280, reqWidth));
    const jpegQ = effWidth > 480 ? '3' : '5';
    const hash = crypto
      .createHash('sha1')
      .update(`${key}|${stat.mtimeMs}|${stat.size}`)
      .digest('hex')
      .slice(0, 20);
    const outPath = path.join(this.previewCacheDir, `${hash}_board_w${effWidth}.jpg`);
    const inflightKey = `${hash}_w${effWidth}`;

    try {
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
        const buf = fs.readFileSync(outPath);
        return {
          ok: true,
          mode: 'thumb_cached',
          dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
        };
      }
    } catch {}

    if (this.inflightThumbs.has(inflightKey)) {
      return this.inflightThumbs.get(inflightKey);
    }

    const job = (async () => {
      this.#ensurePreviewCacheDir();
      const tmpPath = path.join(
        this.previewCacheDir,
        `${hash}_board_w${effWidth}_${process.pid}_${crypto.randomBytes(3).toString('hex')}.tmp.jpg`
      );
      try {
        await this.#runFfmpeg(
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-protocol_whitelist',
            'file,pipe',
            '-i',
            filePath,
            '-vf',
            `scale='min(${effWidth},iw)':-2`,
            '-frames:v',
            '1',
            '-q:v',
            jpegQ,
            '-y',
            tmpPath,
          ],
          6000
        );
        if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 100) {
          atomicMoveFileSync(tmpPath, outPath);
          this.#prunePreviewCacheIfNeeded();
          const buf = fs.readFileSync(outPath);
          return {
            ok: true,
            mode: 'thumb_cached',
            dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
          };
        }
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {}
        return { ok: true, mode: 'raw_fallback', dataUrl: '' };
      } catch {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {}
        return { ok: true, mode: 'raw_fallback', dataUrl: '' };
      }
    })().finally(() => {
      if (this.inflightThumbs.get(inflightKey) === job) {
        this.inflightThumbs.delete(inflightKey);
      }
    });

    this.inflightThumbs.set(inflightKey, job);
    return job;
  }

  async saveCompositeCapture(rawPath, { imageBase64 = '', tag = 'board' } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const safeFile = resolveSafeReadPath(rawPath);
    const safeDir = safeFile.ok ? null : resolveSafeDirPath(rawPath);
    if (!safeFile.ok && !safeDir?.ok) {
      return { ok: false, error: safeFile.error || safeDir?.error || '无效的源路径' };
    }
    const resolvedTarget = safeFile.ok ? safeFile.filePath : safeDir.dirPath;
    const isDir = !safeFile.ok;

    const rawStr = String(imageBase64 || '').trim();
    const headerMatch = /^data:image\/(png|jpe?g);base64,/i.exec(rawStr);
    if (!headerMatch) {
      return { ok: false, error: '仅支持 PNG 或 JPEG 格式的 base64 图片数据' };
    }
    const isJpeg = /^jpe?g$/i.test(headerMatch[1]);
    const cleanB64 = rawStr.slice(headerMatch[0].length).replace(/\s+/g, '');
    if (!cleanB64 || cleanB64.length > Math.ceil((MAX_COMPOSITE_BYTES * 4) / 3) + 16) {
      return { ok: false, error: '合成图数据为空或体积超过 24MB 上限' };
    }

    const buf = Buffer.from(cleanB64, 'base64');
    if (!buf.length || buf.length > MAX_COMPOSITE_BYTES) {
      return { ok: false, error: '合成图体积为空或超过 24MB 上限' };
    }

    const dims = isJpeg ? readJpegDimensions(buf) : readPngDimensions(buf);
    if (!dims.width || !dims.height) {
      return { ok: false, error: '无效的图片文件头，无法识别宽高' };
    }

    this.#ensureFrameCapturesDir();
    const prefix = sanitizeFilenamePrefix(resolvedTarget, isDir);
    const timestamp = formatTimestampCompact();
    const cleanTag = String(tag || 'board').replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 20) || 'board';
    const rand = crypto.randomBytes(3).toString('hex');
    const ext = isJpeg ? 'jpg' : 'png';
    const fileName = `${prefix}_${timestamp}_${cleanTag}_${rand}.${ext}`;
    const capturePath = path.join(this.frameCapturesDir, fileName);

    try {
      atomicWriteFileSync(capturePath, buf, { mode: 0o600 });
      this.#pruneFrameCapturesIfNeeded();
      return {
        ok: true,
        capturePath,
        fileName,
        width: dims.width,
        height: dims.height,
        sizeBytes: buf.length,
      };
    } catch (err) {
      return { ok: false, error: `保存画板合成图失败：${String(err?.message || err)}` };
    }
  }
}
