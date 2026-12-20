import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicMoveFileSync, atomicWriteFileSync } from './atomic_fs.mjs';
import { readZipArchive, decodeXmlEntities } from './zip_xml.mjs';
import { CanvasLayoutStore } from './canvas_layout_store.mjs';
import { getSupportedDocumentMeta, renderDocument } from './document_renderer.mjs';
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
  isSensitiveFilePath,
  normalizeFilePath,
  resolveSafeDirPath,
  resolveSafeReadPath,
  splitPathAndLineRange,
} from './security.mjs';
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, detectMediaBinaries, getMediaMimeForExt, formatBytesShort, formatDurationShort, parseFfmpegStderrProbe } from './video_service.mjs';
import { extractWavWaveformFast, pruneDirectoryLru } from './waveform_service.mjs';

export const BOARD_IMAGE_EXTS = Object.freeze(
  new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.ico', '.svg'])
);

const MARKDOWN_EXTS = new Set(['.md', '.mdx', '.markdown']);
const CODE_EXTS = new Set('js mjs cjs jsx ts tsx vue svelte css scss sass less py rb sh bash zsh fish ps1 bat cmd c h cc cpp cxx hpp cs fs java kt go rs swift php lua r sql json jsonc json5 yaml yml xml toml ini cfg conf diff patch dockerfile'.split(' '));
const TEXT_LIKE_EXTS = new Set('txt log rst csv tsv jsonl ndjson srt ass ssa vtt lrc'.split(' '));
// Pathless web drops are stored under a generated name in our own data directory. Do not
// accept launchers/native executables, links, installers, scripts for the host shell, or macros.
const DROP_EXTS = new Set([
  ...'png jpg jpeg webp gif bmp ico avif svg html htm xhtml md markdown mdx txt log rst csv tsv json srt vtt ass ssa lrc pdf'.split(' '),
  ...'js mjs cjs jsx ts tsx vue svelte css scss sass less jsonc jsonl yaml yml xml toml ini c h cpp hpp cs rs go sql'.split(' '),
  ...'doc docx odt rtf epub eml xls xlsx ods ppt pptx odp ipynb gltf glb obj stl fbx blend vrm usdz'.split(' '),
  ...'psd psb ai aep prproj mogrt indd cube ttf otf woff woff2 zip tar tgz gz bz2 xz zst 7z rar'.split(' '),
  ...Array.from(VIDEO_EXTENSIONS, e=>e.slice(1)), ...Array.from(AUDIO_EXTENSIONS, e=>e.slice(1)),
]);
const HTML_EXTS = new Set(['.html', '.htm', '.xhtml']);
export function classifyBoardItemKind(filePath, isDirectory = false) {
  if (isDirectory) return 'directory';
  const ext = path.extname(filePath).toLowerCase(), suffix = ext.slice(1);
  if (BOARD_IMAGE_EXTS.has(ext)) return 'image';
  if (HTML_EXTS.has(ext)) return 'html';
  if (MARKDOWN_EXTS.has(ext)) return 'markdown';
  // TypeScript shares its extension with an MPEG transport stream.
  if (ext === '.ts' && path.isAbsolute(filePath)) {
    const safe=resolveSafeReadPath(filePath);
    if (safe.ok && safe.stat.size>=377) {
      let fd;
      try {
        fd=fs.openSync(safe.filePath,'r');
        const header=Buffer.alloc(389), n=fs.readSync(fd,header,0,header.length,0);
        if ((n>=377 && header[0]===0x47 && header[188]===0x47 && header[376]===0x47) ||
            (n>=389 && header[4]===0x47 && header[196]===0x47 && header[388]===0x47)) return 'video';
      } catch {} finally { if(fd!==undefined) fs.closeSync(fd); }
    }
  }
  if (CODE_EXTS.has(suffix) || /^(?:makefile|dockerfile)$/i.test(path.basename(filePath))) return 'code';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (ext === '.pdf') return 'pdf';
  const fmt = getSupportedDocumentMeta(filePath)?.format || '';
  if (fmt.startsWith('adobe_') || /^(?:aet|aepx|psdt|aep|prproj)$/.test(suffix)) return 'adobe';
  if (fmt === 'model3d' || /^(?:gltf|fbx|blend|vrm|3ds|usdz)$/.test(suffix)) return 'model3d';
  if (fmt === 'font' || ext === '.ttc') return 'font';
  if (fmt === 'zip' || fmt === 'archive' || /^(?:gz|bz2|xz|zst)$/.test(suffix)) return 'archive';
  if (fmt && fmt !== 'subtitle') return 'rich_doc';
  return 'file';
}

// Count larger text files without retaining their bodies; for huge files the packet explicitly
// identifies the head-only line count rather than presenting a made-up total.
async function countTextLines(filePath, byteSize, encoding) {
  if (byteSize > 64 * 1024 * 1024) return null;
  const decoder = new TextDecoder(encoding === 'utf-8-bom' ? 'utf-8' : encoding);
  let count = 0, prevCR = false, any = false, read = 0;
  const scan = text => {
    if (text.length) any = true;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c === 13 || (c === 10 && !prevCR)) count++;
      prevCR = c === 13;
    }
  };
  for await (const chunk of fs.createReadStream(filePath,{highWaterMark:128*1024})) {
    read += chunk.length;
    if (read > byteSize) return null;
    scan(decoder.decode(chunk,{stream:true}));
  }
  scan(decoder.decode());
  return read === byteSize ? count + (any ? 1 : 0) : null;
}

// Choose the directory filter *before* applying the visible-card limit. Otherwise a
// directory with hundreds of alphabetically earlier text files hides its existing images.
const BOARD_SORT = new Intl.Collator(undefined, {numeric:true,sensitivity:'base'});
function listBoardDirectory(dirPath, limit, includeAllFiles) {
  let handle;
  try {
    handle = fs.opendirSync(dirPath);
    const all = [];
    let scanned = 0, images = 0, capped = false;
    for (let e; (e=handle.readSync())!==null;) {
      if (++scanned>5000) { capped=true; break; }
      if (e.name.startsWith('.') || /^(desktop\.ini|thumbs\.db|\$recycle\.bin|~\$.*)$/i.test(e.name)) continue;
      const full=path.join(dirPath,e.name);
      if (isSensitiveFilePath(full)) continue;
      let real = full;
      if (e.isSymbolicLink()) {
        const resolved=resolveSafeReadPath(full);
        if (!resolved.ok) continue;
        real=resolved.filePath;
      } else if (!e.isFile()) continue;
      const isImage=BOARD_IMAGE_EXTS.has(path.extname(real).toLowerCase());
      all.push({path:real,name:e.name,isImage});
      if (isImage) images++;
    }
    const allMode=includeAllFiles===true || images===0;
    const selection=allMode ? all : all.filter(x=>x.isImage);
    selection.sort((a,b)=>BOARD_SORT.compare(a.name,b.name));
    const files=[];
    for (const item of selection) {
      if (files.length===limit) break;
      const safe=resolveSafeReadPath(item.path);
      if(safe.ok) files.push({name:item.name,path:safe.filePath,sizeBytes:safe.stat.size,mtimeMs:safe.stat.mtimeMs});
    }
    return {ok:true,allMode,files,totalFiles:all.length,totalImages:images,truncated:capped || selection.length>limit};
  } catch (err) {
    return {ok:false,error:'无法读取文件夹：'+String(err?.message||err)};
  } finally { if(handle) handle.closeSync(); }
}

function freeBoardSlot(rawPath, workspaceRoots = []) {
  const raw = String(rawPath || '').trim();
  if (/^aw-board:\/\/[a-z0-9_-]{1,100}$/i.test(raw)) return raw.toLowerCase();
  const seed = raw || (Array.isArray(workspaceRoots) && workspaceRoots[0]) || '';
  return seed ? 'aw-board://'+crypto.createHash('sha256').update(canonicalKey(String(seed))).digest('hex').slice(0,32) : 'aw-board://default';
}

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
    this.cardCache = new Map();
    this.cardBytes = 0;
    this.cardInflight = new Map();
    this.cardQueue = [];
    this.cardRunning = 0;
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
    this.cardCache.clear();
    this.cardBytes = 0;
    this.cardInflight.clear();
    for (const job of this.cardQueue.splice(0)) job.resolve({ok:false,error:'画板已关闭'});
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
    isDirectory = false,
  }) {
    const ext = path.extname(name || itemPath).toLowerCase();
    const { rawUrl, relRawUrl } = this.#buildRawUrls(itemPath, mediaBaseUrl);
    const itemKind = classifyBoardItemKind(itemPath, isDirectory);
    const dims = itemKind === 'image' ? readImageHeaderDimensions(itemPath) : {width:480,height:300};
    return {
      index,
      itemKind, isDirectory,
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
      const file = resolveSafeReadPath(rawP);
      const safe = file.ok ? file : resolveSafeDirPath(rawP);
      if (!safe.ok) continue;
      const itemPath = safe.filePath || safe.dirPath;
      if (seen.has(safe.key) || removedSet.has(safe.key)) continue;
      seen.add(safe.key);
      const fname = path.basename(itemPath);
      merged.push(
        this.#buildBoardItem({
          index: merged.length,
          itemPath, isDirectory: Boolean(safe.dirPath),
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
    if (reqType === 'board' || !String(rawPath || '').trim() || /^aw-board:\/\//i.test(String(rawPath))) {
      return {ok:true, resolvedPath:freeBoardSlot(rawPath), effType:'board'};
    }
    if (reqType === 'directory') {
      const safeDir = resolveSafeDirPath(rawPath);
      if (!safeDir.ok) return { ok: false, error: safeDir.error };
      return { ok: true, resolvedPath: safeDir.dirPath, effType: 'directory' };
    }
    if (reqType === 'image' || reqType === 'markdown' || reqType === 'file') {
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
    return {ok:true, resolvedPath:fileCheck.filePath, effType:'file'};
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

  #runFfmpeg(args, timeoutMs = 6000, binary = false) {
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
        { timeout: timeoutMs, windowsHide: true, encoding: binary ? 'buffer' : 'utf8', maxBuffer: binary ? 2 * 1024 * 1024 : 512 * 1024 },
        (err, stdout, stderr) => {
          this.activeProcs.delete(child);
          if (err) {
            reject(new Error(String(stderr || err.message || 'ffmpeg failed').slice(-240)));
          } else {
            resolve({ stdout: binary ? stdout : String(stdout || ''), stderr: String(stderr || '') });
          }
        }
      );
      this.activeProcs.add(child);
    });
  }

  // Downmix into a bounded, whole-file peak envelope. Adjacent bins fold as the stream
  // grows, so a two-hour recording takes the same JS memory as a two-second one.
  #audioCard(inputArgs) {
    return new Promise((resolve, reject) => {
      if (this.disposed || !this.ffmpegBin) { reject(new Error('音频工具不可用')); return; }
      const rate=4000, levels=new Float32Array(256);
      let samples=0, binSize=1, odd=-1, stderr='', timedOut=false;
      const args=inputArgs.concat(['-map','0:a:0','-vn','-sn','-ac','1','-ar',String(rate),
        '-c:a','pcm_s16le','-f','s16le','pipe:1']);
      const child=spawn(this.ffmpegBin,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});
      this.activeProcs.add(child);
      const finish=()=>{clearTimeout(timer);this.activeProcs.delete(child);};
      const timer=setTimeout(()=>{timedOut=true;child.kill();},12000);
      function put(value) {
        if (samples===levels.length*binSize) {
          for(let i=0;i<128;i++) levels[i]=Math.max(levels[i*2],levels[i*2+1]);
          levels.fill(0,128);
          binSize*=2;
        }
        const bin=Math.floor(samples++/binSize);
        levels[bin]=Math.max(levels[bin],Math.abs(value)/32768);
      }
      child.stderr.on('data',chunk=>{if(stderr.length<8192) stderr+=chunk.toString('utf8').slice(0,8192-stderr.length);});
      child.stdout.on('data',buf=>{
        let i=0;
        if(odd>=0 && buf.length) {const u=odd+(buf[0]<<8);put(u>=32768?u-65536:u);odd=-1;i++;}
        for(;i+1<buf.length;i+=2) put(buf.readInt16LE(i));
        if(i<buf.length) odd=buf[i];
      });
      child.once('error',err=>{finish();reject(err);});
      child.once('close',code=>{
        finish();
        if((code!==0 && !timedOut) || !samples) {reject(new Error('暂时无法读取波形'));return;}
        const used=Math.ceil(samples/binSize), count=Math.min(128,used), peaks=new Array(count).fill(0);
        for(let i=0;i<used;i++) {
          const idx=Math.floor(i*count/used);
          peaks[idx]=Math.max(peaks[idx],levels[i]);
        }
        resolve({stderr,peaks,waveformSeconds:samples/rate,truncated:timedOut});
      });
    });
  }

  resolveBoard(
    rawPath,
    { sourceType = 'auto', workspaceRoots = [], maxImages = 200, mediaBaseUrl = '', includeSiblings = false, includeAllFiles = false } = {}
  ) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    const safeMaxImages = Math.max(1, Math.min(500, Math.round(Number(maxImages) || 200)));
    const reqType = String(sourceType || 'auto').trim().toLowerCase();
    const hasFfmpegThumb = Boolean(this.ffmpegBin);
    const wantSiblings = Boolean(includeSiblings);

    if (reqType === 'board' || !String(rawPath || '').trim() || /^aw-board:\/\//i.test(String(rawPath))) {
      const sourcePath = freeBoardSlot(rawPath,workspaceRoots);
      const loaded = this.layoutStore.loadLayout(sourcePath,'board');
      const items = this.#mergeSavedExtrasAndRemovals([],loaded.layout,mediaBaseUrl);
      return {ok:true, sourceType:'board', sourcePath, parentDir:'', focusPath:'', title:'自由画板', items,
        initialIndex:0, siblingCount:0, totalImages:items.filter(x=>x.itemKind==='image').length, truncated:false,
        skippedRemoteCount:0, skippedMissingCount:0, hasFfmpegThumb, layout:loaded.layout, layoutCorrupt:loaded.corrupt};
    }
    const target = this.#resolveLayoutTarget(rawPath, sourceType);
    if (!target.ok) return target;
    const effType = target.effType;
    const safeDir = effType === 'directory' ? resolveSafeDirPath(target.resolvedPath) : null;
    const safeFile = safeDir ? null : resolveSafeReadPath(target.resolvedPath);
    if (!(safeDir || safeFile).ok) return safeDir || safeFile;
    if (effType === 'directory') {
      const dirPath = safeDir.dirPath;
      const listing = listBoardDirectory(dirPath, safeMaxImages, includeAllFiles);
      if (!listing.ok) return {ok:false,error:listing.error};
      const {files:sliced,totalImages,truncated,allMode:all} = listing;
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
        includeAllFiles: all, totalFiles: listing.totalFiles,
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

    if (effType === 'image' || effType === 'file') {
      const filePath = safeFile.filePath;
      const fileExt = path.extname(filePath).toLowerCase();
      if (effType === 'image' && !BOARD_IMAGE_EXTS.has(fileExt)) {
        return { ok: false, error: '目标文件不是支持的图片格式' };
      }
      const parentDir = path.dirname(filePath);
      const targetKey = canonicalKey(filePath);

      if (!wantSiblings || effType === 'file') {
        const siblingListing = listDirectoryDirectFiles(parentDir, { maxFiles: 500, includeStats: false });
        const siblingImgFiles = siblingListing.ok
          ? siblingListing.files.filter((f) => effType === 'file' || BOARD_IMAGE_EXTS.has(path.extname(f.name || f.path).toLowerCase()))
          : [];
        const hasTargetInListing = siblingImgFiles.some((f) => canonicalKey(f.path) === targetKey);
        const siblingCount = Math.max(1, effType === 'file' && siblingListing.ok ? siblingListing.totalFiles : siblingImgFiles.length + (hasTargetInListing ? 0 : 1));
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
        const loaded = this.layoutStore.loadLayout(filePath, effType);
        const finalItems = this.#mergeSavedExtrasAndRemovals([item], loaded.layout, mediaBaseUrl);

        return {
          ok: true,
          sourceType: effType,
          sourcePath: filePath,
          parentDir,
          focusPath: filePath,
          title: fileName,
          items: finalItems.length ? finalItems : [item],
          initialIndex: 0,
          siblingCount,
          totalImages: BOARD_IMAGE_EXTS.has(fileExt) ? 1 : 0,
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

  resolveItemOrFolder(rawInput, { mediaBaseUrl = '', maxImages = 60, asFolderCard = false } = {}) {
    if (this.disposed) {
      return { ok: false, error: 'ImageBoardService disposed' };
    }
    let cleaned = String(rawInput || '').trim();
    if (!cleaned) return { ok: false, error: '请输入本地文件或文件夹路径' };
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
        const url = new URL(cleaned);
        if (url.hostname && url.hostname.toLowerCase() !== 'localhost') return {ok:false,error:'不能读取网络共享路径'};
      } catch { return {ok:false,error:'无效的文件路径'}; }
    }
    const safeFile = resolveSafeReadPath(cleaned);
    if (safeFile.ok) {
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
      return { ok: true, kind: item.itemKind, items: [item] };
    }

    const safeDir = resolveSafeDirPath(cleaned);
    if (safeDir.ok) {
      const safeCap = Math.max(1, Math.min(120, Math.round(Number(maxImages) || 60)));
      const listing = asFolderCard ? null : listDirectoryDirectFiles(safeDir.dirPath, {maxFiles:safeCap,includeStats:true});
      if (listing && !listing.ok) return {ok:false,error:listing.error};
      if (!listing?.files.length) {
        const name = path.basename(safeDir.dirPath) || safeDir.dirPath;
        const item = this.#buildBoardItem({index:0,itemPath:safeDir.dirPath,name,isDirectory:true,mediaBaseUrl,isExternal:true,
          sizeBytes:0,mtimeMs:safeDir.stat.mtimeMs});
        return {ok:true,kind:'directory',dirPath:safeDir.dirPath,totalImages:0,truncated:false,items:[item]};
      }
      const sliced = listing.files;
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
        totalImages: sliced.filter(f=>BOARD_IMAGE_EXTS.has(path.extname(f.name).toLowerCase())).length,
        totalFiles: listing.totalFiles, truncated: listing.truncated,
        items,
      };
    }

    return { ok: false, error: safeFile.error || safeDir.error || '找不到该路径或无法读取目标文件' };
  }

  // Card packets contain bounded plain strings and passive raster images only. Never ship rich HTML
  // from document parsers to the card canvas. Opening a full document is a separate user action.
  async getCardPreview(rawPath, { isDirectory = false } = {}) {
    if (this.disposed) return {ok:false,error:'画板已关闭'};
    const file = isDirectory === true ? null : resolveSafeReadPath(rawPath);
    const safe = file?.ok ? file : resolveSafeDirPath(rawPath);
    if (!safe.ok) return {ok:false,error:file?.error || safe.error};
    const key = [safe.key, safe.stat.size, safe.stat.mtimeMs, safe.stat.ctimeMs, Boolean(safe.dirPath)].join('|');
    const cached = !safe.dirPath && this.cardCache.get(key);
    if (cached) {
      this.cardCache.delete(key);
      this.cardCache.set(key, cached);
      return cached.value;
    }
    if (this.cardInflight.has(key)) return this.cardInflight.get(key);
    if (this.cardQueue.length >= 500) return {ok:false,error:'正在读取其他卡片，请稍后重试'};
    let settle;
    const promise = new Promise(resolve => { settle = resolve; });
    this.cardInflight.set(key, promise);
    this.cardQueue.push({key, safe, resolve:settle});
    this.#drainCardQueue();
    return promise;
  }

  #drainCardQueue() {
    while (!this.disposed && this.cardRunning < 3 && this.cardQueue.length) {
      const job=this.cardQueue.shift();
      this.cardRunning++;
      Promise.resolve().then(() => {
        const now=job.safe.dirPath ? resolveSafeDirPath(job.safe.dirPath) : resolveSafeReadPath(job.safe.filePath);
        if(!now.ok || now.key!==job.safe.key || now.stat.mtimeMs!==job.safe.stat.mtimeMs || now.stat.ctimeMs!==job.safe.stat.ctimeMs)
          return {ok:false,error:'文件有变化，请重新打开'};
        return this.#renderCardPreview(now);
      }).then(value => {
        if (!this.disposed && !job.safe.dirPath && value.ok && !value.previewUnavailable) {
          const bytes=Buffer.byteLength(JSON.stringify(value));
          this.cardCache.set(job.key,{value,bytes});
          this.cardBytes+=bytes;
          while (this.cardCache.size>96 || this.cardBytes>8*1024*1024) {
            const oldest=this.cardCache.keys().next().value;
            this.cardBytes-=this.cardCache.get(oldest).bytes;
            this.cardCache.delete(oldest);
          }
        }
        job.resolve(value);
      }).catch(() => job.resolve({ok:false,error:'无法读取文件预览'})).finally(() => {
        this.cardInflight.delete(job.key);
        this.cardRunning--;
        this.#drainCardQueue();
      });
    }
  }

  async #renderCardPreview(safe) {
    const filePath=safe.dirPath || safe.filePath;
    const name=path.basename(filePath) || filePath;
    const itemKind=classifyBoardItemKind(filePath,Boolean(safe.dirPath));
    const ext=path.extname(name).slice(1).toLowerCase();
    const meta=getSupportedDocumentMeta(filePath);
    const preview={ok:true,itemKind,path:filePath,name,title:name,isDirectory:!!safe.dirPath,
      badge:safe.dirPath?'文件夹':meta?.badge || ext.toUpperCase().slice(0,16) || '文件',
      sizeBytes:safe.dirPath ? 0 : safe.stat.size,summary:safe.dirPath?'':formatBytesShort(safe.stat.size)};
    try {
      if (safe.dirPath) {
        let fileCount=0, dirCount=0, scanned=0, truncated=false;
        const entries=[];
        const dir=await fs.promises.opendir(filePath);
        // opendir iterator closes its handle on normal completion and on break.
        for await (const e of dir) {
          if (++scanned>5000) { truncated=true; break; }
          if (e.name.startsWith('.') || /^(desktop\.ini|thumbs\.db|\$recycle\.bin|~\$.*)$/i.test(e.name)) continue;
          const childPath=path.join(filePath,e.name);
          if (isSensitiveFilePath(childPath)) continue;
          let folder=e.isDirectory(), actual=childPath;
          if (e.isSymbolicLink()) {
            const safeFile=resolveSafeReadPath(childPath), resolved=safeFile.ok?safeFile:resolveSafeDirPath(childPath);
            if (!resolved.ok) continue;
            folder=!!resolved.dirPath; actual=resolved.dirPath||resolved.filePath;
          } else if (!folder && !e.isFile()) continue;
          if (folder) dirCount++; else fileCount++;
          if (entries.length<10) entries.push({name:e.name,path:actual,isDirectory:folder,itemKind:classifyBoardItemKind(actual,folder)});
        }
        return {...preview,fileCount,dirCount,entries,truncated,
          summary:(truncated?'至少 ':'')+fileCount+' 个文件 · '+dirCount+' 个文件夹'};
      }

      if (itemKind==='image') {
        const dims=readImageHeaderDimensions(filePath);
        return {...preview,...dims,summary:dims.width ? dims.width+' × '+dims.height : preview.summary};
      }

      if (itemKind==='video' || itemKind==='audio') {
        const details=itemKind==='audio' && ext==='wav' ? extractWavWaveformFast(filePath,{buckets:128}) : null;
        if (details?.ok) return {...preview,peaks:details.peaks,channels:details.channels,sampleRate:details.sampleRate,
          duration:details.duration,summary:formatDurationShort(details.duration)+' · '+details.sampleRate+' Hz'};
        if (!this.ffmpegBin) return {...preview,previewUnavailable:true};
        // Don't let a file extension turn a playlist/manifest into a request for another local file
        // or URL. MOV external data references stay disabled (FFmpeg's default).
        const input=['-nostdin','-hide_banner','-nostats','-loglevel','info','-threads','1',
          '-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,ogg,wav,flac,mp3,aac,aiff,avi,flv,asf,mpeg,mpegts,mpegvideo,mxf,rm',
          '-probesize','2097152','-analyzeduration','2000000','-i',filePath];
        const media=itemKind==='audio' ? await this.#audioCard(input) :
          await this.#runFfmpeg(input.concat(['-map','0:v:0','-an','-sn','-frames:v','1',
            '-vf','scale=480:300:force_original_aspect_ratio=decrease','-threads','1','-c:v','mjpeg','-q:v','4','-f','image2pipe','pipe:1']),9000,true);
        const info=parseFfmpegStderrProbe(media.stderr)||{};
        for (const k of ['duration','width','height','sampleRate','channels']) if (info[k]>0) preview[k]=info[k];
        if (itemKind==='video' && media.stdout[0]===0xff && media.stdout[1]===0xd8) {
          preview.dataUrl='data:image/jpeg;base64,'+media.stdout.toString('base64');
        } else if (itemKind==='audio') {
          preview.peaks=media.peaks;
          preview.waveformSeconds=media.waveformSeconds;
          preview.waveformTruncated=media.truncated;
        }
        preview.summary=[preview.duration?formatDurationShort(preview.duration):'',preview.width?preview.width+' × '+preview.height:'',
          preview.sampleRate?preview.sampleRate+' Hz':'',preview.waveformTruncated?'波形前 '+formatDurationShort(preview.waveformSeconds):''].filter(Boolean).join(' · ') || preview.summary;
        return preview;
      }

      if (itemKind==='html' || itemKind==='markdown' || itemKind==='code' || itemKind==='file' || TEXT_LIKE_EXTS.has(ext)) {
        const decoded=inspectFileEncoding(filePath,{maxBytes:1024*1024});
        if (!decoded.ok || decoded.isBinary) return preview;
        const text=decoded.text;
        const lines=text.split(/\r\n|\r|\n/,20).map(line=>line.slice(0,220));
        const headings=[];
        if (itemKind==='markdown') {
          for (const m of text.matchAll(/^#{1,6}\s+(.{1,160})/gm)) {
            headings.push(m[1].trim()); if (headings.length===8) break;
          }
        }
        const counted=decoded.truncated ? await countTextLines(filePath,safe.stat.size,decoded.encoding) : decoded.lineCount;
        Object.assign(preview,{lines,lineCount:counted ?? decoded.lineCount,lineCountApproximate:counted === null,truncated:!!decoded.truncated,encoding:decoded.encoding,
          language:meta?.badge || ext.toUpperCase(),headings});
        if (itemKind==='html') {
          const titleMatch=/<title(?:\s[^>]{0,512})?>([\s\S]{0,2048}?)<\/title\s*>/i.exec(text.slice(0,65536));
          if(titleMatch) preview.title=decodeXmlEntities(titleMatch[1].replace(/<[^>]*>/g,'')).replace(/\s+/g,' ').trim().slice(0,160) || name;
          preview.mount={filePath}; preview.badge='HTML';
        } else if (headings.length) preview.title=headings[0];
        preview.summary=(preview.lineCountApproximate?'至少 ':'')+preview.lineCount+' 行 · '+decoded.encoding;
        return preview;
      }

      // The regular document viewer handles the heavy/full parse on demand; cap work for thumbnails.
      if (meta && (meta.boundedRead || safe.stat.size<=16*1024*1024)) {
        const doc=renderDocument(filePath,{snippetOnly:true});
        if (doc.ok) {
          preview.title=String(doc.meta?.title||doc.title||name).slice(0,180);
          preview.summary=String(doc.meta?.statsLabel||doc.statsLabel||doc.formatLabel||preview.summary).slice(0,220);
          preview.lines=(Array.isArray(doc.snippetLines)?doc.snippetLines:String(doc.plainText||'').split(/\r?\n/,6)).slice(0,6).map(x=>String(x).slice(0,180));
          for (const k of ['pageCount','sheetCount','compCount','slideCount','fileCount']) {
            if (Number.isSafeInteger(doc.meta?.[k])) preview[k]=doc.meta[k];
          }
          if (Array.isArray(doc.sections) && doc.meta?.sheetCount) {
            preview.sheetNames=doc.sections.slice(0,12).map(s=>String(s.title||'').slice(0,80)).filter(Boolean);
            if (preview.sheetNames.length) preview.summary=(preview.summary+' · '+preview.sheetNames.slice(0,3).join(' / ')).slice(0,220);
          }
          const thumb=doc.previewThumbDataUrl;
          if (typeof thumb==='string' && thumb.length<512*1024 && /^data:image\/(?:jpeg|png|webp);base64,/.test(thumb)) preview.dataUrl=thumb;
          if(!preview.dataUrl && ['docx','xlsx','pptx','odt','ods','odp'].includes(meta.format) && safe.stat.size<=4*1024*1024) {
            const zip=readZipArchive(fs.readFileSync(filePath),{maxEntryBytes:256*1024,maxTotalBytes:512*1024,maxEntries:1000});
            for(const entry of ['docProps/thumbnail.jpeg','docProps/thumbnail.jpg','docProps/thumbnail.png','Thumbnails/thumbnail.png']) {
              const bytes=zip.getEntryBuffer(entry);
              if(bytes?.length && bytes.length<=256*1024) {
                const jpg=bytes[0]===255 && bytes[1]===216 && readJpegDimensions(bytes)?.width;
                if(jpg || readPngDimensions(bytes)?.width) preview.dataUrl='data:image/'+(jpg?'jpeg':'png')+';base64,'+bytes.toString('base64');
                break;
              }
            }
          }
        }
      }
      return preview;
    } catch {
      // A broken optional parser/codec never prevents placing a regular, safely resolved file on the board.
      return {...preview,previewUnavailable:true};
    }
  }

  async importDroppedImage(payload) { return this.importDroppedFile(payload); }

  async importDroppedFile({ dataBase64 = '', fileName = '', mediaBaseUrl = '' } = {}) {
    if (this.disposed) return {ok:false,error:'画板已关闭'};
    const maxLen = Math.ceil(MAX_COMPOSITE_BYTES / 3) * 4;
    if (typeof dataBase64 !== 'string' || dataBase64.length > maxLen + 160) return {ok:false,error:'文件超过 24 MB'};
    const raw = dataBase64.trim();
    const match = /^data:([\w.+-]+\/[\w.+-]+)?(?:;charset=[\w.-]+)?;base64,/i.exec(raw);
    const encoded = match ? raw.slice(match[0].length) : raw;
    const payloadEnd = encoded.endsWith('==') ? encoded.length-2 : encoded.endsWith('=') ? encoded.length-1 : encoded.length;
    if (!encoded || encoded.length > maxLen || encoded.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(encoded.slice(0,payloadEnd))) return {ok:false,error:'无效的文件数据'};
    const mime = (match?.[1] || '').toLowerCase();
    const base = String(fileName || '').replaceAll('\\','/').split('/').pop().trim().slice(0,180);
    const inferred = ({'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/bmp':'bmp'})[mime];
    const suffix = path.extname(base).slice(1).toLowerCase() || inferred;
    if (!DROP_EXTS.has(suffix) || (base && isSensitiveFilePath(base))) return {ok:false,error:'该文件不能从浏览器导入，请直接添加本地路径'};
    const buf = Buffer.from(encoded,'base64');
    if (!buf.length || buf.length > MAX_COMPOSITE_BYTES) return {ok:false,error:'文件为空或超过 24 MB'};
    if (['png','jpg','jpeg','gif','bmp','webp'].includes(suffix)) {
      const header = buf.subarray(0,MAX_HEADER_READ_BYTES);
      const dim = ({png:readPngDimensions,jpg:readJpegDimensions,jpeg:readJpegDimensions,gif:readGifDimensions,bmp:readBmpDimensions,webp:readWebpDimensions})[suffix](header);
      if (!dim?.width || !dim.height) return {ok:false,error:'图片文件头与格式不符'};
    }
    const safePrefix = sanitizeFilenamePrefix(base || 'drop',false).slice(0,28);
    const sha = crypto.createHash('sha256').update(buf).digest('hex').slice(0,24);
    const outName = safePrefix+'_'+sha+'.'+suffix, outPath=path.join(this.boardDropsDir,outName);
    try {
      this.#ensureBoardDropsDir();
      const safeDir=resolveSafeDirPath(this.boardDropsDir);
      if (!safeDir.ok || path.relative(fs.realpathSync(this.dataDir),safeDir.dirPath)!=='board_drops') return {ok:false,error:'文件暂存目录不可用'};
      if (!fs.existsSync(outPath)) atomicWriteFileSync(outPath,buf,{mode:0o600});
      const safe=resolveSafeReadPath(outPath);
      if (!safe.ok || path.dirname(safe.filePath)!==safeDir.dirPath) return {ok:false,error:'无法读取暂存文件'};
      const displayName=base || outName;
      const item=this.#buildBoardItem({index:0,itemPath:safe.filePath,name:displayName,sizeBytes:safe.stat.size,mtimeMs:safe.stat.mtimeMs,
        label:displayName,mediaBaseUrl,isExternal:true,isImportedDrop:true});
      this.#pruneBoardDropsIfNeeded();
      return {ok:true,item};
    } catch(err) { return {ok:false,error:'导入文件失败：'+String(err?.message||err)}; }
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
    const virtual = /^aw-board:\/\/[a-z0-9_-]{1,100}$/i.test(String(rawPath || ''));
    const safeFile = virtual ? null : resolveSafeReadPath(rawPath);
    const safeDir = virtual || safeFile?.ok ? null : resolveSafeDirPath(rawPath);
    if (!virtual && !safeFile.ok && !safeDir?.ok) return {ok:false,error:safeFile.error || safeDir?.error || '无效的源路径'};
    const resolvedTarget = virtual ? 'board' : (safeFile.ok ? safeFile.filePath : safeDir.dirPath);
    const isDir = !safeFile?.ok;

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
