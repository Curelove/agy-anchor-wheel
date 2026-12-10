import { execFile, execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicMoveFileSync } from './atomic_fs.mjs';
import { resolveSafeReadPath } from './security.mjs';
import {
  DEFAULT_WAVEFORM_BUCKETS,
  computeWaveformMetrics,
  downsamplePeaks,
  extractFfmpegWaveformStream,
  extractWavWaveformFast,
  pruneDirectoryLru,
} from './waveform_service.mjs';

export {
  DEFAULT_WAVEFORM_BUCKETS,
  computeWaveformMetrics,
  downsamplePeaks,
  extractFfmpegWaveformStream,
  extractWavWaveformFast,
};

export const MANAGED_MANIFEST_FILENAME = 'managed_manifest.json';

export function computeFileSha256Sync(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const buf = Buffer.alloc(64 * 1024);
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
    }
    return hash.digest('hex');
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

/**
 * Verifies a managed FFmpeg/FFprobe binary inside `data/bin` against the
 * cryptographically verified `managed_manifest.json` written at install time.
 * Unverified or tampered files are refused without deleting them.
 */
export function verifyManagedBinaryFile(binDir, fileName) {
  if (!binDir || !fileName) return { ok: false, reason: 'invalid_args' };
  const manifestPath = path.join(binDir, MANAGED_MANIFEST_FILENAME);
  const filePath = path.join(binDir, fileName);
  try {
    const mStat = fs.lstatSync(manifestPath);
    if (!mStat.isFile() || mStat.size <= 0 || mStat.size > 128 * 1024) {
      return { ok: false, reason: 'missing_manifest' };
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest || manifest.version !== 1 || !manifest.files || typeof manifest.files !== 'object') {
      return { ok: false, reason: 'invalid_manifest' };
    }
    const entry = Object.prototype.hasOwnProperty.call(manifest.files, fileName) ? manifest.files[fileName] : null;
    const expectedHex = String(entry?.binSha256 || '').trim().toLowerCase();
    const expectedSize = Number(entry?.size || 0);
    if (!/^[0-9a-f]{64}$/.test(expectedHex) || !Number.isFinite(expectedSize) || expectedSize <= 0) {
      return { ok: false, reason: 'missing_manifest_entry' };
    }
    const fStat = fs.lstatSync(filePath);
    if (!fStat.isFile() || fStat.size !== expectedSize) {
      return { ok: false, reason: 'size_or_type_mismatch' };
    }
    const actualHex = computeFileSha256Sync(filePath);
    const eq = crypto.timingSafeEqual(Buffer.from(actualHex, 'hex'), Buffer.from(expectedHex, 'hex'));
    if (!eq) {
      return { ok: false, reason: 'sha256_mismatch' };
    }
    return { ok: true, filePath, sha256: actualHex };
  } catch {
    return { ok: false, reason: 'verification_failed' };
  }
}

export const VIDEO_EXTENSIONS = Object.freeze(
  new Set([
    '.mp4',
    '.m4v',
    '.mov',
    '.qt',
    '.mkv',
    '.webm',
    '.avi',
    '.flv',
    '.f4v',
    '.wmv',
    '.asf',
    '.ts',
    '.mts',
    '.m2ts',
    '.mpg',
    '.mpeg',
    '.m2v',
    '.ogv',
    '.3gp',
    '.3g2',
    '.rmvb',
    '.rm',
    '.vob',
    '.mxf',
    '.divx',
  ])
);

export const AUDIO_EXTENSIONS = Object.freeze(
  new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus', '.wma', '.aiff', '.aif'])
);

export const MEDIA_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.pdf': 'application/pdf',
  // Video: serve .mov / .m4v as video/mp4 in direct fallback so Chromium plays H.264 MOV natively even without ffmpeg
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/mp4',
  '.qt': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.flv': 'video/x-flv',
  '.f4v': 'video/mp4',
  '.wmv': 'video/x-ms-wmv',
  '.asf': 'video/x-ms-asf',
  '.ts': 'video/mp2t',
  '.mts': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.mpg': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.m2v': 'video/mpeg',
  '.3gp': 'video/3gpp',
  '.3g2': 'video/3gpp2',
  '.rmvb': 'application/vnd.rn-realmedia-vbr',
  '.rm': 'application/vnd.rn-realmedia',
  '.vob': 'video/mpeg',
  '.mxf': 'application/mxf',
  '.divx': 'video/x-msvideo',
  // Audio
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.opus': 'audio/opus',
  '.wma': 'audio/x-ms-wma',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
});

const MP4_DIRECT_EXTS = new Set(['.mp4', '.m4v']);
const UNSUPPORTED_NATIVE_CONTAINERS = new Set([
  '.mkv', '.avi', '.wmv', '.asf', '.flv', '.f4v', '.ts', '.mts', '.m2ts',
  '.mpg', '.mpeg', '.m2v', '.3gp', '.3g2', '.rmvb', '.rm', '.vob', '.mxf', '.divx',
]);
const REMUX_CANDIDATE_EXTS = new Set(['.mov', '.qt', '.mkv', '.ts', '.mts', '.m2ts', '.flv', '.f4v', '.3gp', '.3g2', '.m4v', '.mp4']);
const SAFE_MP4_VIDEO_CODECS = new Set(['h264', 'av1', 'vp9']);
const SAFE_WEBM_VIDEO_CODECS = new Set(['vp8', 'vp9', 'av1']);
const SAFE_MP4_AUDIO_CODECS = new Set(['', 'aac', 'mp3', 'flac', 'opus']);
const SAFE_WEBM_AUDIO_CODECS = new Set(['', 'opus', 'vorbis']);
const SAFE_8BIT_PIX_FMTS = new Set(['', 'yuv420p', 'yuvj420p', 'nv12']);
export const ALPHA_PIX_FMT_RE = /^(?:yuva|rgba|bgra|argb|abgr|gbrap|ya)/i;

const MAX_REMUX_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_CACHED_TRANSCODE_DURATION_SEC = 360;
const MAX_CACHED_AUDIO_TRANSCODE_DURATION_SEC = 900;
const MAX_CACHED_TRANSCODE_UNKNOWN_DUR_BYTES = 1024 * 1024 * 1024;
const MAX_RAW_SERVE_BYTES = 128 * 1024 * 1024;
const MAX_INLINE_BLOB_BYTES = 24 * 1024 * 1024;
const MAX_MEDIA_CACHE_FILES = 20;
const MAX_MEDIA_CACHE_BYTES = 300 * 1024 * 1024;
const MAX_WAVEFORM_CACHE_FILES = 300;
const MAX_WAVEFORM_CACHE_BYTES = 60 * 1024 * 1024;
const MAX_FRAME_CAPTURE_FILES = 40;
const MAX_FRAME_CAPTURE_BYTES = 80 * 1024 * 1024;
const MAX_FRAME_INLINE_DATAURL_BYTES = 4 * 1024 * 1024;
const MAX_FRAME_UPLOAD_BYTES = 24 * 1024 * 1024;
const MAX_PROBE_CACHE = 160;
const FAILED_JOB_TTL_MS = 45 * 1000;
const DIRECT_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.opus', '.flac', '.m4a', '.aac']);
const UNSAFE_DIRECT_AUDIO_CODECS = new Set(['alac', 'wmav1', 'wmav2', 'wmapro', 'wmalossless', 'adpcm_ms', 'adpcm_ima_wav', 'dts', 'ac3', 'eac3', 'truehd']);
const LARGE_AUDIO_COMPANION_TAKEOVER_BYTES = 8 * 1024 * 1024;
const FAST_DIRECT_MAX_LONG_EDGE = 1920;
const FAST_DIRECT_MAX_BITRATE = 16_000_000;
const MAX_EXPLICIT_RANGE_BYTES = 16 * 1024 * 1024;

export const MEDIA_QUALITY_PROFILES = Object.freeze({
  fast: Object.freeze({
    id: 'fast',
    label: '极速流畅',
    shortLabel: '极速',
    description: '2MB 轻量分片、按需悬停抽帧；4K/超高码率视频自动转 720p 速览',
    preloadMode: 'metadata',
    lazyEnrich: true,
    chunkBytes: 2 * 1024 * 1024,
    maxLongEdge: 1280,
    crf: '27',
    liveCrf: '29',
    preset: 'ultrafast',
    videoAudioBitrate: '96k',
    audioBitrate: '96k',
    spriteTileW: 120,
    spriteMaxCount: 16,
    spriteJpegQ: '7',
    waveformBuckets: 480,
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: '均衡标准',
    shortLabel: '均衡',
    description: '4MB 智能分片、兼容视频原画直出；转码默认 1080p 清晰均衡',
    preloadMode: 'auto',
    lazyEnrich: false,
    chunkBytes: 4 * 1024 * 1024,
    maxLongEdge: 1440,
    crf: '23',
    liveCrf: '25',
    preset: 'veryfast',
    videoAudioBitrate: '128k',
    audioBitrate: '192k',
    spriteTileW: 160,
    spriteMaxCount: 36,
    spriteJpegQ: '6',
    waveformBuckets: DEFAULT_WAVEFORM_BUCKETS,
  }),
  high: Object.freeze({
    id: 'high',
    label: '原画高保真',
    shortLabel: '原画',
    description: '8MB 积极预缓冲、高清预览条；转码最高保留 4K 画质与 320k 音质',
    preloadMode: 'auto',
    lazyEnrich: false,
    chunkBytes: 8 * 1024 * 1024,
    maxLongEdge: 3840,
    crf: '17',
    liveCrf: '20',
    preset: 'fast',
    videoAudioBitrate: '256k',
    audioBitrate: '320k',
    spriteTileW: 220,
    spriteMaxCount: 36,
    spriteJpegQ: '3',
    waveformBuckets: 1440,
  }),
});

export function normalizeMediaQuality(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'fast' || s === 'balanced' || s === 'high') return s;
  return 'balanced';
}

export function getMediaQualityProfile(raw) {
  return MEDIA_QUALITY_PROFILES[normalizeMediaQuality(raw)];
}

export function isVideoFilePath(filePath) {
  if (!filePath) return false;
  const ext = path.extname(String(filePath).replace(/[\\/]+$/, '')).toLowerCase();
  return VIDEO_EXTENSIONS.has(ext);
}

export function isAudioFilePath(filePath) {
  if (!filePath) return false;
  const ext = path.extname(String(filePath).replace(/[\\/]+$/, '')).toLowerCase();
  return AUDIO_EXTENSIONS.has(ext);
}

export function getMediaMimeForExt(ext) {
  const clean = String(ext || '').toLowerCase();
  const normalized = clean.startsWith('.') ? clean : `.${clean}`;
  return MEDIA_MIME_BY_EXT[normalized] || 'application/octet-stream';
}

function findBinaryRecursive(rootDir, exeName, maxDepth = 3, curDepth = 0) {
  if (curDepth > maxDepth) return '';
  try {
    if (!fs.existsSync(rootDir)) return '';
    const direct = path.join(rootDir, exeName);
    if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
    const binDirect = path.join(rootDir, 'bin', exeName);
    if (fs.existsSync(binDirect) && fs.statSync(binDirect).isFile()) return binDirect;
    if (curDepth === maxDepth) return '';
    for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const hit = findBinaryRecursive(path.join(rootDir, ent.name), exeName, maxDepth, curDepth + 1);
      if (hit) return hit;
    }
  } catch {}
  return '';
}

function findExeInAbsolutePathEnv(exeName) {
  const pathVar = String(process.env.PATH || process.env.Path || '');
  if (!pathVar) return '';
  const dirs = pathVar.split(path.delimiter);
  for (const rawDir of dirs) {
    const dir = rawDir.trim().replace(/^"|"$/g, '');
    // Reject empty or relative PATH entries (never trust CWD on Windows)
    if (!dir || !path.isAbsolute(dir)) continue;
    const cand = path.join(dir, exeName);
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    } catch {}
  }
  return '';
}

const cachedBinariesByDir = new Map();

export function detectMediaBinaries({ dataDir = '', force = false } = {}) {
  const cacheKey = dataDir ? path.resolve(String(dataDir)) : '__default__';
  if (!force && cachedBinariesByDir.has(cacheKey)) {
    return cachedBinariesByDir.get(cacheKey);
  }
  const isWin = process.platform === 'win32';
  const exeFfmpeg = isWin ? 'ffmpeg.exe' : 'ffmpeg';
  const exeFfprobe = isWin ? 'ffprobe.exe' : 'ffprobe';

  let ffmpegBin = '';
  let ffprobeBin = '';
  let source = 'missing';

  // On Windows, scan absolute PATH directories directly instead of `where` (which implicitly searches CWD first)
  ffmpegBin = findExeInAbsolutePathEnv(exeFfmpeg);
  if (!ffmpegBin && !isWin) {
    try {
      const out = execFileSync('which', ['ffmpeg'], { encoding: 'utf8', timeout: 2200, windowsHide: true });
      ffmpegBin =
        String(out || '')
          .split(/\r?\n/)
          .map((s) => s.trim())
          .find((s) => s && path.isAbsolute(s) && fs.existsSync(s)) || '';
    } catch {}
  }

  if (!ffmpegBin) {
    const searchRoots = isWin
      ? [
          'C:\\ffmpeg',
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ffmpeg'),
          path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links'),
          path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages'),
          path.join(os.homedir(), 'scoop', 'shims'),
          'C:\\ProgramData\\chocolatey\\bin',
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          '/opt/local/bin',
          '/snap/bin',
          path.join(os.homedir(), '.local', 'bin'),
        ];
    for (const root of searchRoots) {
      if (!root) continue;
      const depth = /ffmpeg|Packages$/i.test(root) ? 3 : 1;
      const hit = findBinaryRecursive(root, exeFfmpeg, depth);
      if (hit) {
        ffmpegBin = hit;
        break;
      }
    }
  }

  if (ffmpegBin) {
    source = 'system';
    const sibling = path.join(path.dirname(ffmpegBin), exeFfprobe);
    if (fs.existsSync(sibling)) ffprobeBin = sibling;
    if (!ffprobeBin) {
      ffprobeBin = findExeInAbsolutePathEnv(exeFfprobe);
    }
    if (!ffprobeBin && !isWin) {
      try {
        const out = execFileSync('which', ['ffprobe'], { encoding: 'utf8', timeout: 2000, windowsHide: true });
        ffprobeBin =
          String(out || '')
            .split(/\r?\n/)
            .map((s) => s.trim())
            .find((s) => s && path.isAbsolute(s) && fs.existsSync(s)) || '';
      } catch {}
    }
  } else if (dataDir) {
    const managedDir = path.join(String(dataDir), 'bin');
    const checkedFfmpeg = verifyManagedBinaryFile(managedDir, exeFfmpeg);
    if (checkedFfmpeg.ok) {
      ffmpegBin = checkedFfmpeg.filePath;
      source = 'managed';
      const checkedFfprobe = verifyManagedBinaryFile(managedDir, exeFfprobe);
      if (checkedFfprobe.ok) {
        ffprobeBin = checkedFfprobe.filePath;
      }
    }
  }

  const result = { ffmpegBin, ffprobeBin, source };
  cachedBinariesByDir.set(cacheKey, result);
  return result;
}

export function formatDurationShort(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return '';
  const total = Math.round(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (v) => String(v).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatBytesShort(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSampleRateShort(hz) {
  const n = Number(hz || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1000) {
    const khz = n / 1000;
    return `${Number.isInteger(khz) ? khz.toFixed(1) : khz.toFixed(1)} kHz`;
  }
  return `${Math.round(n)} Hz`;
}

export function formatChannelLabel(channels, layout = '') {
  const n = Number(channels || 0);
  const lay = String(layout || '').toLowerCase();
  if (n === 1 || lay === 'mono') return '单声道';
  if (n === 2 || lay === 'stereo') return '立体声';
  if (n > 2) return `${n} 声道`;
  return lay ? lay : '';
}

function inferBitsFromAudioCodec(codec = '', sampleFmt = '') {
  const c = String(codec || '').toLowerCase();
  const sf = String(sampleFmt || '').toLowerCase();
  const cm = /(?:s|u|f)(8|16|24|32|64)(?:le|be|p)?/.exec(c);
  if (cm) return Number(cm[1]);
  if (sf.includes('64') || sf.includes('dbl')) return 64;
  if (sf.includes('32') || sf.includes('flt')) return 32;
  if (sf.includes('24')) return 24;
  if (sf.includes('16')) return 16;
  if (sf === 'u8' || sf === 'u8p') return 8;
  return 0;
}

export function decideAudioStrategy({ ext, sizeBytes, probe, hasFfmpeg, quality = 'balanced' }) {
  const lowExt = String(ext || '').toLowerCase();
  const aCodec = String(probe?.audioCodec || '').toLowerCase();
  const duration = Number(probe?.duration || 0);
  const qProf = getMediaQualityProfile(quality);
  const unsafeCodec = Boolean(aCodec && UNSAFE_DIRECT_AUDIO_CODECS.has(aCodec));

  if (DIRECT_AUDIO_EXTS.has(lowExt) && !unsafeCodec) {
    return {
      strategy: 'direct',
      quality: qProf.id,
      reason: `原生 ${lowExt.slice(1).toUpperCase()} 206 流式直出（${qProf.label}）`,
    };
  }

  if (!hasFfmpeg) {
    return {
      strategy: 'native_fallback',
      quality: qProf.id,
      reason: '未检测到本机 ffmpeg，已尝试以兼容 MIME 直接播放',
    };
  }

  const shortEnoughToCache =
    (duration > 0 && duration <= MAX_CACHED_AUDIO_TRANSCODE_DURATION_SEC) ||
    (!duration && sizeBytes <= 256 * 1024 * 1024);

  if (shortEnoughToCache) {
    const note = aCodec ? aCodec.toUpperCase() : lowExt.slice(1).toUpperCase();
    return {
      strategy: 'transcode_audio_cached',
      quality: qProf.id,
      reason: `转码为兼容 AAC ${qProf.audioBitrate}（${qProf.label} · 原编码 ${note}）`,
    };
  }

  return {
    strategy: 'transcode_audio_live',
    quality: qProf.id,
    reason: `长音频实时转码流 ${qProf.audioBitrate}（${aCodec ? aCodec.toUpperCase() : lowExt.slice(1).toUpperCase()}）`,
  };
}

function parseFrameRate(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '0/0') return 0;
  const parts = s.split('/');
  if (parts.length === 2) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) {
      const val = a / b;
      return val > 0 && val <= 240 ? Math.round(val * 100) / 100 : 0;
    }
  }
  const num = Number(s);
  return Number.isFinite(num) && num > 0 && num <= 240 ? Math.round(num * 100) / 100 : 0;
}

export function decideVideoStrategy({ ext, sizeBytes, probe, hasFfmpeg, quality = 'balanced' }) {
  const lowExt = String(ext || '').toLowerCase();
  const vCodec = String(probe?.videoCodec || '').toLowerCase();
  const aCodec = String(probe?.audioCodec || '').toLowerCase();
  const pixFmt = String(probe?.pixFmt || '').toLowerCase();
  const duration = Number(probe?.duration || 0);
  const width = Number(probe?.width || 0);
  const height = Number(probe?.height || 0);
  const bitrate = Number(probe?.bitrate || 0);
  const qProf = getMediaQualityProfile(quality);

  const safePix = SAFE_8BIT_PIX_FMTS.has(pixFmt);
  const safeMp4Video = SAFE_MP4_VIDEO_CODECS.has(vCodec) && safePix;
  const safeWebmVideo = SAFE_WEBM_VIDEO_CODECS.has(vCodec) && safePix;
  const safeMp4Audio = SAFE_MP4_AUDIO_CODECS.has(aCodec);
  const safeWebmAudio = SAFE_WEBM_AUDIO_CODECS.has(aCodec);

  const shortEnoughToCache =
    (duration > 0 && duration <= MAX_CACHED_TRANSCODE_DURATION_SEC) ||
    (!duration && sizeBytes <= MAX_CACHED_TRANSCODE_UNKNOWN_DUR_BYTES);

  // In 'fast' tier, automatically create a lightweight 720p cached proxy ONLY for ultra-heavy (>1080p or >16Mbps) videos
  const ultraHeavyInFastMode =
    qProf.id === 'fast' &&
    hasFfmpeg &&
    shortEnoughToCache &&
    (Math.max(width, height) > FAST_DIRECT_MAX_LONG_EDGE || bitrate > FAST_DIRECT_MAX_BITRATE);

  if (probe && !ultraHeavyInFastMode) {
    if (MP4_DIRECT_EXTS.has(lowExt) && safeMp4Video && safeMp4Audio) {
      return { strategy: 'direct', copyAudio: true, quality: qProf.id, reason: `原生 MP4 兼容流（${qProf.label}）` };
    }
    if (lowExt === '.webm' && safeWebmVideo && safeWebmAudio) {
      return { strategy: 'direct', copyAudio: true, quality: qProf.id, reason: `原生 WebM 兼容流（${qProf.label}）` };
    }
    if (lowExt === '.ogv' && (vCodec === 'theora' || vCodec === 'vp8') && safeWebmAudio) {
      return { strategy: 'direct', copyAudio: true, quality: qProf.id, reason: `原生 Ogg 兼容流（${qProf.label}）` };
    }
  } else if (!probe && !hasFfmpeg && (MP4_DIRECT_EXTS.has(lowExt) || lowExt === '.webm' || lowExt === '.ogv')) {
    return { strategy: 'direct', copyAudio: true, quality: qProf.id, reason: '直接流式播放' };
  }

  if (!hasFfmpeg) {
    return {
      strategy: 'native_fallback',
      copyAudio: false,
      quality: qProf.id,
      reason: '未检测到本机 ffmpeg，已尝试以兼容 MIME 直接播放',
    };
  }

  // Fast lossless video remux (H.264/AV1/VP9 8-bit inside .mov/.mkv/.ts/.flv/.mp4 with non-standard audio)
  if (probe && !ultraHeavyInFastMode && safeMp4Video && REMUX_CANDIDATE_EXTS.has(lowExt) && sizeBytes <= MAX_REMUX_BYTES) {
    const canCopyAudio = aCodec === '' || aCodec === 'aac' || aCodec === 'mp3';
    return {
      strategy: 'remux',
      copyAudio: canCopyAudio,
      quality: qProf.id,
      reason: canCopyAudio
        ? `无损极速封装 ${lowExt.slice(1).toUpperCase()} → MP4`
        : `视频直通 + 音频转 AAC（${aCodec.toUpperCase()}）`,
    };
  }

  if (shortEnoughToCache) {
    const codecNote = vCodec ? `${vCodec.toUpperCase()}${pixFmt && !safePix ? `/${pixFmt}` : ''}` : lowExt.slice(1).toUpperCase();
    return {
      strategy: 'transcode_cached',
      copyAudio: false,
      quality: qProf.id,
      reason: ultraHeavyInFastMode
        ? `极速 720p 代理流（原片 ${width}×${height}）`
        : `转码为侧边栏兼容 MP4（${qProf.label} · 原编码 ${codecNote}）`,
    };
  }

  return {
    strategy: 'transcode_live',
    copyAudio: false,
    quality: qProf.id,
    reason: `长视频实时转码流（${qProf.label} · ${vCodec ? vCodec.toUpperCase() : lowExt.slice(1).toUpperCase()}）`,
  };
}

export function parseHttpRangeHeader(rangeHeader, totalSize, { maxOpenEndBytes = 0, maxExplicitBytes = 0 } = {}) {
  if (!rangeHeader || !Number.isFinite(totalSize) || totalSize <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader).trim());
  if (!m) return { invalid: true };
  let start;
  let end;
  let isOpenEnd = false;
  let isSuffixRange = false;
  if (m[1] === '' && m[2] === '') return { invalid: true };
  if (m[1] === '') {
    const rawSuffixLen = Number(m[2]);
    if (!Number.isFinite(rawSuffixLen) || rawSuffixLen <= 0) return { invalid: true };
    isSuffixRange = true;
    // Cap suffix length from the tail so `bytes=-N` ALWAYS includes the true end of the file (critical for tail moov)
    const suffixLen = maxExplicitBytes > 0 ? Math.min(rawSuffixLen, maxExplicitBytes) : rawSuffixLen;
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number(m[1]);
    if (m[2] === '') {
      isOpenEnd = true;
      end = totalSize - 1;
    } else {
      end = Math.min(totalSize - 1, Number(m[2]));
    }
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= totalSize || end < start) {
    return { invalid: true };
  }
  // Cap open-ended `bytes=start-` chunks so large videos never hold a 180MB stalled TCP socket open
  if (isOpenEnd && maxOpenEndBytes > 0 && end - start + 1 > maxOpenEndBytes) {
    end = Math.min(totalSize - 1, start + maxOpenEndBytes - 1);
  } else if (!isOpenEnd && !isSuffixRange && maxExplicitBytes > 0 && end - start + 1 > maxExplicitBytes) {
    end = Math.min(totalSize - 1, start + maxExplicitBytes - 1);
  }
  return { start, end, chunkSize: end - start + 1 };
}

function timingSafeTokenEquals(a, b) {
  const sa = Buffer.from(String(a || ''), 'utf8');
  const sb = Buffer.from(String(b || ''), 'utf8');
  if (sa.length !== sb.length || sa.length === 0) return false;
  return crypto.timingSafeEqual(sa, sb);
}

export function buildAlphaCheckerFilter(scaleExpr, { cellSize = 16 } = {}) {
  const cs = Math.max(6, Math.min(32, Number(cellSize) || 16));
  return `[0:v:0]${scaleExpr},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=rgba[fg];[fg]split[fg_ref][fg_ov];[fg_ref]trim=end_frame=1,geq=r='if(eq(mod(floor(X/${cs})+floor(Y/${cs}),2),0),36,52)':g='if(eq(mod(floor(X/${cs})+floor(Y/${cs}),2),0),39,56)':b='if(eq(mod(floor(X/${cs})+floor(Y/${cs}),2),0),46,64)':a=255,loop=-1:1:0[bg];[bg][fg_ov]overlay=0:0:shortest=1:format=auto,format=yuv420p[vout]`;
}

export function parseFfmpegStderrProbe(stderrText) {
  const text = String(stderrText || '');
  if (!text) return null;
  let duration = 0;
  const durM = /Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/i.exec(text);
  if (durM) {
    duration = Math.round((Number(durM[1]) * 3600 + Number(durM[2]) * 60 + Number(durM[3])) * 100) / 100;
  }
  const totalBitrateM = /Duration:[^\n]*bitrate:\s*(\d+)\s*kb\/s/i.exec(text);
  let bitrate = totalBitrateM ? Number(totalBitrateM[1]) * 1000 : 0;

  const vLineM = /Stream\s+#\d+:\d+[^\n]*Video:\s*([^\n]+)/i.exec(text);
  let videoCodec = '';
  let width = 0;
  let height = 0;
  let fps = 0;
  let pixFmt = '';
  if (vLineM) {
    const vLine = vLineM[1];
    const codecM = /^([a-z0-9_]+)/i.exec(vLine.trim());
    videoCodec = codecM ? codecM[1].toLowerCase() : '';
    const dimM = /,\s*(\d{2,5})x(\d{2,5})(?:\s|\[|,)/i.exec(vLine);
    width = dimM ? Number(dimM[1]) : 0;
    height = dimM ? Number(dimM[2]) : 0;
    const fpsM = /,\s*(\d+(?:\.\d+)?)\s*(?:fps|tbr)\b/i.exec(vLine);
    fps = fpsM ? Math.round(Number(fpsM[1]) * 100) / 100 : 0;
    const pixM = /,\s*((?:yuva?|rgba?|bgra?|argb|abgr|gbrap?|nv12|gray|ya)[a-z0-9_]*)(?:\(|,|\s)/i.exec(vLine);
    pixFmt = pixM ? pixM[1].toLowerCase() : '';
  }

  const aLineM = /Stream\s+#\d+:\d+[^\n]*Audio:\s*([^\n]+)/i.exec(text);
  let audioCodec = '';
  let sampleRate = 0;
  let channels = 0;
  let channelLayout = '';
  let bitsPerSample = 0;
  let audioBitrate = 0;
  if (aLineM) {
    const aLine = aLineM[1].trim();
    const acM = /^([a-z0-9_]+)/i.exec(aLine);
    audioCodec = acM ? acM[1].toLowerCase() : '';
    const srM = /(\d{4,6})\s*Hz\b/i.exec(aLine);
    sampleRate = srM ? Number(srM[1]) : 0;
    if (/\bmono\b/i.test(aLine)) {
      channels = 1;
      channelLayout = 'mono';
    } else if (/\bstereo\b/i.test(aLine)) {
      channels = 2;
      channelLayout = 'stereo';
    } else {
      const chM = /\b(5\.1|7\.1|quad|(\d+)\s*channels?)\b/i.exec(aLine);
      if (chM) {
        channelLayout = chM[1].toLowerCase();
        channels = chM[2] ? Number(chM[2]) : channelLayout.startsWith('7.1') ? 8 : channelLayout.startsWith('5.1') ? 6 : 4;
      }
    }
    const sfM = /,\s*(u8p?|s16p?|s24p?|s32p?|fltp?|dblp?)(?:\s|\(|,|$)/i.exec(aLine);
    bitsPerSample = inferBitsFromAudioCodec(audioCodec, sfM ? sfM[1] : '');
    const abM = /(\d+)\s*kb\/s/i.exec(aLine);
    if (abM) {
      audioBitrate = Number(abM[1]) * 1000;
      if (!bitrate) bitrate = audioBitrate;
    }
  }

  const hasAlpha = ALPHA_PIX_FMT_RE.test(pixFmt);
  if (!videoCodec && !audioCodec && !width && !duration) return null;
  return {
    duration,
    width,
    height,
    fps,
    videoCodec,
    audioCodec,
    pixFmt,
    hasAlpha,
    bitrate,
    audioBitrate,
    sampleRate,
    channels,
    channelLayout,
    bitsPerSample,
    formatName: '',
  };
}

function buildScaleExprForMaxEdge(maxEdge = 1440) {
  const edge = Math.max(640, Math.min(4096, Number(maxEdge) || 1440));
  return `scale=w=if(gt(iw\\,ih)\\,min(${edge}\\,iw)\\,-2):h=if(gt(iw\\,ih)\\,-2\\,min(${edge}\\,ih))`;
}

function buildTranscodeArgs(filePath, outTarget, { hasAlpha = false, live = false, startSec = 0, quality = 'balanced' } = {}) {
  const safeStart = Number.isFinite(startSec) && startSec > 0 ? startSec : 0;
  const qProf = getMediaQualityProfile(quality);
  const scaleExpr = buildScaleExprForMaxEdge(qProf.maxLongEdge);
  const scaleVf = `${scaleExpr},scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p`;
  const inputArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    ...(live && safeStart > 0 ? ['-ss', String(safeStart)] : []),
    '-i',
    filePath,
  ];
  const filterArgs = hasAlpha
    ? ['-filter_complex', buildAlphaCheckerFilter(scaleExpr, { cellSize: 16 }), '-map', '[vout]', '-map', '0:a:0?']
    : ['-map', '0:v:0', '-map', '0:a:0?', '-vf', scaleVf];
  const encodeArgs = [
    '-c:v',
    'libx264',
    '-preset',
    live ? 'ultrafast' : qProf.preset,
    '-crf',
    live ? qProf.liveCrf : qProf.crf,
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '4',
    '-c:a',
    'aac',
    '-b:a',
    qProf.videoAudioBitrate,
    '-ac',
    '2',
    '-movflags',
    live ? 'frag_keyframe+empty_moov+default_base_moof' : '+faststart',
    '-f',
    'mp4',
    ...(live ? [outTarget] : ['-y', outTarget]),
  ];
  return [...inputArgs, ...filterArgs, ...encodeArgs];
}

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
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 7 <= buf.length) {
        return {
          height: buf.readUInt16BE(offset + 3),
          width: buf.readUInt16BE(offset + 5),
        };
      }
      break;
    }
    offset += segLen;
  }
  return { width: 0, height: 0 };
}

function buildAudioTranscodeArgs(filePath, outTarget, { live = false, startSec = 0, quality = 'balanced' } = {}) {
  const safeStart = Number.isFinite(startSec) && startSec > 0 ? startSec : 0;
  const qProf = getMediaQualityProfile(quality);
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    'file,pipe',
    ...(live && safeStart > 0 ? ['-ss', String(safeStart)] : []),
    '-i',
    filePath,
    '-vn',
    '-c:a',
    'aac',
    '-b:a',
    qProf.audioBitrate,
    '-movflags',
    live ? 'frag_keyframe+empty_moov+default_base_moof' : '+faststart',
    '-f',
    'mp4',
    ...(live ? [outTarget] : ['-y', outTarget]),
  ];
}

function formatCaptureTimeTag(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.floor((s - Math.floor(s)) * 1000);
  return `${String(mins).padStart(2, '0')}m${String(secs).padStart(2, '0')}s${String(ms).padStart(3, '0')}`;
}

function buildMediaStreamCorsHeaders(req, res) {
  const headers = {
    'Timing-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };
  const already = typeof res?.getHeader === 'function' ? res.getHeader('Access-Control-Allow-Origin') : '';
  if (!already) {
    const origin = String(req?.headers?.origin || '').trim();
    if (
      origin &&
      origin !== 'null' &&
      /^(?:https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?|vscode-file:\/\/[^\s]+|vscode-webview:\/\/[^\s]+|antigravity-ide:\/\/[^\s]+|app:\/\/[^\s]+)$/i.test(
        origin
      )
    ) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    } else {
      // Token-authenticated media stream: allow anonymous CORS for WebAudio & canvas frame capture
      headers['Access-Control-Allow-Origin'] = '*';
    }
  }
  return headers;
}

export class VideoService {
  constructor(dataDir, options = {}) {
    this.dataDir = String(dataDir || process.cwd());
    const bins = detectMediaBinaries({ dataDir: this.dataDir });
    this.cacheDir = path.join(this.dataDir, 'media_cache');
    this.waveformCacheDir = path.join(this.dataDir, 'waveform_cache');
    this.frameCapturesDir = path.join(this.dataDir, 'frame_captures');
    this.ffmpegBin = options.ffmpegBin !== undefined ? options.ffmpegBin : bins.ffmpegBin;
    this.ffprobeBin = options.ffprobeBin !== undefined ? options.ffprobeBin : bins.ffprobeBin;
    this.binarySource = options.ffmpegBin !== undefined ? (options.ffmpegBin ? 'custom' : 'missing') : bins.source;
    this.mediaToken = options.mediaToken || crypto.randomBytes(24).toString('hex');
    this.probeCache = new Map();
    this.inflightProbes = new Map();
    this.inflightJobs = new Map();
    this.inflightWaveforms = new Map();
    this.inflightSprites = new Map();
    this.failedJobs = new Map();
    this.activeProcs = new Set();
    this.activeStreams = new Set();
    this.activeLiveTranscodes = new Set();
    this.disposed = false;
  }

  refreshBinaries() {
    const bins = detectMediaBinaries({ dataDir: this.dataDir, force: true });
    this.ffmpegBin = bins.ffmpegBin;
    this.ffprobeBin = bins.ffprobeBin;
    this.binarySource = bins.source;
    this.failedJobs.clear();
    this.probeCache.clear();
    return bins;
  }

  verifyMediaToken(token) {
    return timingSafeTokenEquals(token, this.mediaToken);
  }

  dispose() {
    this.disposed = true;
    for (const stream of this.activeStreams) {
      try { stream.destroy(); } catch {}
    }
    this.activeStreams.clear();
    for (const child of this.activeProcs) {
      try { child.kill(); } catch {}
    }
    this.activeProcs.clear();
    this.activeLiveTranscodes.clear();
  }

  #ensureCacheDir() {
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    } catch {}
  }

  #ensureWaveformCacheDir() {
    try {
      fs.mkdirSync(this.waveformCacheDir, { recursive: true });
    } catch {}
  }

  #ensureFrameCapturesDir() {
    try {
      fs.mkdirSync(this.frameCapturesDir, { recursive: true });
    } catch {}
  }

  #makeCacheHash(fileKey, stat) {
    return crypto
      .createHash('sha1')
      .update(`${fileKey}|${stat.mtimeMs}|${stat.size}`)
      .digest('hex')
      .slice(0, 20);
  }

  #pruneDiskCacheIfNeeded() {
    pruneDirectoryLru(this.cacheDir, {
      maxFiles: MAX_MEDIA_CACHE_FILES,
      maxBytes: MAX_MEDIA_CACHE_BYTES,
      skipSuffixes: ['.tmp.mp4', '.tmp.m4a'],
    });
  }

  #pruneWaveformCacheIfNeeded() {
    pruneDirectoryLru(this.waveformCacheDir, {
      maxFiles: MAX_WAVEFORM_CACHE_FILES,
      maxBytes: MAX_WAVEFORM_CACHE_BYTES,
      skipSuffixes: ['.tmp.json', '.tmp.jpg'],
    });
  }

  #pruneFrameCapturesIfNeeded() {
    pruneDirectoryLru(this.frameCapturesDir, {
      maxFiles: MAX_FRAME_CAPTURE_FILES,
      maxBytes: MAX_FRAME_CAPTURE_BYTES,
      skipSuffixes: ['.tmp.png', '.tmp.jpg'],
    });
  }

  #setProbeCache(cacheKey, val) {
    if (this.probeCache.has(cacheKey)) this.probeCache.delete(cacheKey);
    this.probeCache.set(cacheKey, val);
    if (this.probeCache.size > MAX_PROBE_CACHE) {
      const oldest = this.probeCache.keys().next().value;
      if (oldest) this.probeCache.delete(oldest);
    }
  }

  #runCommand(bin, args, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.disposed) {
        reject(new Error('VideoService disposed'));
        return;
      }
      if (!bin) {
        reject(new Error('Media binary unavailable'));
        return;
      }
      const child = execFile(
        bin,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout, stderr) => {
          this.activeProcs.delete(child);
          if (err) {
            reject(new Error(String(stderr || err.message || 'Process failed').slice(-320)));
          } else {
            resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
          }
        }
      );
      this.activeProcs.add(child);
    });
  }

  async probeMedia(rawPath) {
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) return { ok: false, error: safe.error };
    const { filePath, key, stat } = safe;
    const ext = path.extname(filePath).toLowerCase();
    const cacheKey = `${key}|${stat.mtimeMs}|${stat.size}`;
    if (this.probeCache.has(cacheKey)) {
      return this.probeCache.get(cacheKey);
    }
    if (this.inflightProbes.has(cacheKey)) {
      return this.inflightProbes.get(cacheKey);
    }

    const job = Promise.resolve()
      .then(async () => {
        let probe = null;
        const isAudioExt = AUDIO_EXTENSIONS.has(ext);

        // Zero-spawn fast header probe for standard uncompressed WAV files
        if (ext === '.wav') {
          const fast = extractWavWaveformFast(filePath, { buckets: 16, maxSampleWindowBytes: 256 });
          if (fast.ok) {
            probe = {
              duration: Math.round((fast.duration || 0) * 100) / 100,
              width: 0,
              height: 0,
              fps: 0,
              videoCodec: '',
              audioCodec: fast.audioCodec || 'pcm_s16le',
              pixFmt: '',
              hasAlpha: false,
              bitrate: fast.bitrate || 0,
              audioBitrate: fast.bitrate || 0,
              sampleRate: fast.sampleRate || 0,
              channels: fast.channels || 0,
              channelLayout: fast.channelLayout || '',
              bitsPerSample: fast.bitsPerSample || 0,
              formatName: 'wav',
            };
          }
        }

        if (!probe && this.ffprobeBin) {
          try {
            let stdout = '';
            try {
              // Fast bounded header probe (1s / 2MB) avoids scanning deep into large high-bitrate MP4/MOV files
              ({ stdout } = await this.#runCommand(
                this.ffprobeBin,
                [
                  '-v',
                  'error',
                  '-protocol_whitelist',
                  'file,pipe',
                  '-analyzeduration',
                  '1000000',
                  '-probesize',
                  '2000000',
                  '-print_format',
                  'json',
                  '-show_format',
                  '-show_streams',
                  filePath,
                ],
                7500
              ));
            } catch {
              stdout = '';
            }
            let parsed = stdout ? JSON.parse(stdout || '{}') : {};
            let streams = Array.isArray(parsed.streams) ? parsed.streams : [];
            const quickV =
              streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1) ||
              (!isAudioExt ? streams.find((s) => s.codec_type === 'video') : null) ||
              null;
            const quickA = streams.find((s) => s.codec_type === 'audio') || null;
            const quickDur = Number(parsed.format?.duration || quickV?.duration || quickA?.duration || 0);
            const videoIncomplete =
              !isAudioExt &&
              (!quickV?.codec_name || !Number(quickV?.width) || !Number(quickV?.height) || !(quickDur > 0));
            const audioIncomplete =
              isAudioExt && (!quickA?.codec_name || !Number(quickA?.sample_rate) || !Number(quickA?.channels));
            if (!streams.length || videoIncomplete || audioIncomplete) {
              ({ stdout } = await this.#runCommand(
                this.ffprobeBin,
                ['-v', 'error', '-protocol_whitelist', 'file,pipe', '-print_format', 'json', '-show_format', '-show_streams', filePath],
                8000
              ));
              parsed = JSON.parse(stdout || '{}');
              streams = Array.isArray(parsed.streams) ? parsed.streams : [];
            }
            const vStream =
              streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1) ||
              (!isAudioExt ? streams.find((s) => s.codec_type === 'video') : null) ||
              null;
            const aStream = streams.find((s) => s.codec_type === 'audio') || null;
            const durationRaw = Number(parsed.format?.duration || vStream?.duration || aStream?.duration || 0);
            const duration = Number.isFinite(durationRaw) && durationRaw > 0 ? Math.round(durationRaw * 100) / 100 : 0;
            const width = Number(vStream?.width || 0);
            const height = Number(vStream?.height || 0);
            const pixFmt = String(vStream?.pix_fmt || '').toLowerCase();
            const videoCodec = String(vStream?.codec_name || '').toLowerCase();
            const audioCodec = String(aStream?.codec_name || '').toLowerCase();
            const fps = parseFrameRate(vStream?.avg_frame_rate) || parseFrameRate(vStream?.r_frame_rate);
            const bitrate = Number(parsed.format?.bit_rate || 0);
            const audioBitrate = Number(aStream?.bit_rate || 0);
            const sampleRate = Number(aStream?.sample_rate || 0);
            const channels = Number(aStream?.channels || 0);
            const channelLayout = String(
              aStream?.channel_layout || (channels === 1 ? 'mono' : channels === 2 ? 'stereo' : channels ? `${channels}ch` : '')
            );
            const bitsRaw = Number(aStream?.bits_per_raw_sample || aStream?.bits_per_sample || 0);
            const bitsPerSample = bitsRaw > 0 ? bitsRaw : inferBitsFromAudioCodec(audioCodec, aStream?.sample_fmt || '');
            const hasAlpha = ALPHA_PIX_FMT_RE.test(pixFmt);

            probe = {
              duration,
              width,
              height,
              fps,
              videoCodec,
              audioCodec,
              pixFmt,
              hasAlpha,
              bitrate: Number.isFinite(bitrate) ? bitrate : 0,
              audioBitrate: Number.isFinite(audioBitrate) ? audioBitrate : 0,
              sampleRate: Number.isFinite(sampleRate) ? sampleRate : 0,
              channels: Number.isFinite(channels) ? channels : 0,
              channelLayout,
              bitsPerSample: Number.isFinite(bitsPerSample) ? bitsPerSample : 0,
              formatName: String(parsed.format?.format_name || ''),
            };
          } catch {
            probe = null;
          }
        }

        // Fallback when ffprobe binary is missing (e.g. single-binary ffmpeg install)
        if (!probe && this.ffmpegBin) {
          try {
            const stderrOut = await new Promise((resolve) => {
              const child = execFile(
                this.ffmpegBin,
                ['-hide_banner', '-protocol_whitelist', 'file,pipe', '-i', filePath],
                { timeout: 6000, windowsHide: true, maxBuffer: 512 * 1024 },
                (_err, _stdout, stderr) => {
                  this.activeProcs.delete(child);
                  resolve(String(stderr || ''));
                }
              );
              this.activeProcs.add(child);
            });
            probe = parseFfmpegStderrProbe(stderrOut);
          } catch {
            probe = null;
          }
        }

        const parts = [];
        if (isAudioExt) {
          parts.push(ext.slice(1).toUpperCase());
          if (probe?.duration) parts.push(formatDurationShort(probe.duration));
          parts.push(formatBytesShort(stat.size));
        } else {
          if (probe?.width && probe?.height) parts.push(`${probe.width}×${probe.height}`);
          if (probe?.duration) parts.push(formatDurationShort(probe.duration));
          if (probe?.fps) parts.push(`${probe.fps} fps`);
          if (probe?.videoCodec) parts.push(probe.videoCodec.toUpperCase());
          if (probe?.audioCodec) parts.push(probe.audioCodec.toUpperCase());
          parts.push(formatBytesShort(stat.size));
        }

        const out = {
          ok: true,
          path: filePath,
          key,
          ext,
          isAudio: isAudioExt,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
          probe,
          statsLabel: parts.filter(Boolean).join(' · '),
        };
        this.#setProbeCache(cacheKey, out);
        return out;
      })
      .finally(() => {
        if (this.inflightProbes.get(cacheKey) === job) {
          this.inflightProbes.delete(cacheKey);
        }
      });

    this.inflightProbes.set(cacheKey, job);
    return job;
  }

  #getCachedMp4Path(hash, strategy, hasAlpha = false, quality = 'balanced') {
    const q = normalizeMediaQuality(quality);
    const qTag = strategy === 'remux' || q === 'balanced' ? '' : `_${q}`;
    const suffix = strategy === 'remux' ? 'remux' : hasAlpha ? `trans_a2${qTag}` : `trans${qTag}`;
    return path.join(this.cacheDir, `${hash}_${suffix}.mp4`);
  }

  #getCachedAudioPath(hash, quality = 'balanced') {
    const q = normalizeMediaQuality(quality);
    const qTag = q === 'balanced' ? '' : `_${q}`;
    return path.join(this.cacheDir, `${hash}_aud${qTag}.m4a`);
  }

  #getWaveformCachePath(hash, buckets = DEFAULT_WAVEFORM_BUCKETS) {
    const bTag = Number(buckets) === DEFAULT_WAVEFORM_BUCKETS ? '' : `_b${Number(buckets) || DEFAULT_WAVEFORM_BUCKETS}`;
    return path.join(this.waveformCacheDir, `${hash}_wave${bTag}.json`);
  }

  #getSpriteCachePaths(hash, quality = 'balanced') {
    const q = normalizeMediaQuality(quality);
    const qTag = q === 'balanced' ? '' : `_${q}`;
    return {
      imgPath: path.join(this.waveformCacheDir, `${hash}_sprite${qTag}.jpg`),
      metaPath: path.join(this.waveformCacheDir, `${hash}_sprite${qTag}.json`),
    };
  }

  #readCachedWaveform(hash, buckets = DEFAULT_WAVEFORM_BUCKETS) {
    const p = this.#getWaveformCachePath(hash, buckets);
    try {
      if (!fs.existsSync(p)) return null;
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && parsed.ok && Array.isArray(parsed.peaks)) return parsed;
    } catch {}
    return null;
  }

  #writeCachedWaveform(hash, payload, buckets = DEFAULT_WAVEFORM_BUCKETS) {
    this.#ensureWaveformCacheDir();
    const outPath = this.#getWaveformCachePath(hash, buckets);
    const tmpPath = path.join(this.waveformCacheDir, `${hash}_${process.pid}_${crypto.randomBytes(3).toString('hex')}.tmp.json`);
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      try {
        fs.renameSync(tmpPath, outPath);
      } catch {
        fs.copyFileSync(tmpPath, outPath);
        try { fs.unlinkSync(tmpPath); } catch {}
      }
      this.#pruneWaveformCacheIfNeeded();
    } catch {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    }
  }

  #startAudioPrepareJob(filePath, hash, { quality = 'balanced' } = {}) {
    this.#ensureCacheDir();
    const q = normalizeMediaQuality(quality);
    const outPath = this.#getCachedAudioPath(hash, q);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 256) {
      return { ready: true, filePath: outPath };
    }
    const failKey = `${hash}:transcode_audio_cached:${q}`;
    const failedRec = this.failedJobs.get(failKey);
    if (failedRec && Date.now() - failedRec.at < FAILED_JOB_TTL_MS) {
      return { ready: false, failed: true, error: failedRec.error };
    }
    if (this.inflightJobs.has(failKey)) {
      return { ready: false, preparing: true };
    }

    const tmpPath = path.join(this.cacheDir, `${hash}_aud_${q}_${process.pid}_${crypto.randomBytes(3).toString('hex')}.tmp.m4a`);
    const job = (async () => {
      try {
        await this.#runCommand(this.ffmpegBin, buildAudioTranscodeArgs(filePath, tmpPath, { live: false, quality: q }), 90000);
        if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size <= 256) {
          throw new Error('音频转码产物为空');
        }
        atomicMoveFileSync(tmpPath, outPath);
        this.failedJobs.delete(failKey);
        this.#pruneDiskCacheIfNeeded();
      } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        this.failedJobs.set(failKey, { at: Date.now(), error: String(err?.message || err) });
      } finally {
        this.inflightJobs.delete(failKey);
      }
    })();

    this.inflightJobs.set(failKey, job);
    return { ready: false, preparing: true };
  }

  #resolveReadyCachedMp4Path(hash, strategy, hasAlpha = false, quality = 'balanced') {
    const q = normalizeMediaQuality(quality);
    const primary = this.#getCachedMp4Path(hash, strategy, hasAlpha, q);
    if (fs.existsSync(primary) && fs.statSync(primary).size > 256) return primary;
    if (hasAlpha) {
      const noAlpha = this.#getCachedMp4Path(hash, strategy, false, q);
      if (fs.existsSync(noAlpha) && fs.statSync(noAlpha).size > 256) return noAlpha;
    }
    // If stream-copy remux previously fell back to tier-isolated transcode, resolve only that tier's transcode cache
    if (strategy === 'remux') {
      const tierTrans = this.#getCachedMp4Path(hash, 'transcode_cached', hasAlpha, q);
      if (fs.existsSync(tierTrans) && fs.statSync(tierTrans).size > 256) return tierTrans;
      if (hasAlpha) {
        const tierTransNoAlpha = this.#getCachedMp4Path(hash, 'transcode_cached', false, q);
        if (fs.existsSync(tierTransNoAlpha) && fs.statSync(tierTransNoAlpha).size > 256) return tierTransNoAlpha;
      }
    }
    return '';
  }

  #startPrepareJob(filePath, hash, decision, { hasAlpha = false, quality = 'balanced' } = {}) {
    this.#ensureCacheDir();
    const q = normalizeMediaQuality(quality);
    const existingReady = this.#resolveReadyCachedMp4Path(hash, decision.strategy, hasAlpha, q);
    if (existingReady) {
      return { ready: true, filePath: existingReady };
    }
    const remuxOutPath = this.#getCachedMp4Path(hash, 'remux', hasAlpha, q);
    const transOutPath = this.#getCachedMp4Path(hash, 'transcode_cached', hasAlpha, q);

    const failKey = `${hash}:${decision.strategy}:${hasAlpha ? 'a' : 'o'}:${q}`;
    const failedRec = this.failedJobs.get(failKey);
    if (failedRec && Date.now() - failedRec.at < FAILED_JOB_TTL_MS) {
      return { ready: false, failed: true, error: failedRec.error };
    }

    if (this.inflightJobs.has(failKey)) {
      return { ready: false, preparing: true };
    }

    const tmpPath = path.join(this.cacheDir, `${hash}_${decision.strategy}_${q}_${process.pid}_${crypto.randomBytes(3).toString('hex')}.tmp.mp4`);
    const runTranscodeWithAlphaFallback = async () => {
      if (hasAlpha) {
        try {
          await this.#runCommand(this.ffmpegBin, buildTranscodeArgs(filePath, tmpPath, { hasAlpha: true, live: false, quality: q }), 90000);
          return;
        } catch {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        }
      }
      await this.#runCommand(this.ffmpegBin, buildTranscodeArgs(filePath, tmpPath, { hasAlpha: false, live: false, quality: q }), 90000);
    };

    const job = (async () => {
      try {
        let finalOutPath = decision.strategy === 'remux' ? remuxOutPath : transOutPath;
        if (decision.strategy === 'remux') {
          const args = [
            '-hide_banner',
            '-loglevel',
            'error',
            '-protocol_whitelist',
            'file,pipe',
            '-i',
            filePath,
            '-map',
            '0:v:0',
            '-map',
            '0:a:0?',
            '-c:v',
            'copy',
            ...(decision.copyAudio ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2']),
            '-movflags',
            '+faststart',
            '-f',
            'mp4',
            '-y',
            tmpPath,
          ];
          try {
            await this.#runCommand(this.ffmpegBin, args, 25000);
          } catch {
            // Stream-copy remux failed: fall back to quality-isolated H.264 transcode (never pollute shared remux path!)
            finalOutPath = transOutPath;
            await runTranscodeWithAlphaFallback();
          }
        } else {
          await runTranscodeWithAlphaFallback();
        }

        if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size <= 256) {
          throw new Error('转码产物为空');
        }
        atomicMoveFileSync(tmpPath, finalOutPath);
        this.failedJobs.delete(failKey);
        this.#pruneDiskCacheIfNeeded();
      } catch (err) {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        this.failedJobs.set(failKey, { at: Date.now(), error: String(err?.message || err) });
      } finally {
        this.inflightJobs.delete(failKey);
      }
    })();

    this.inflightJobs.set(failKey, job);
    return { ready: false, preparing: true };
  }

  async inspectMediaCompatibility(rawPath, { quality = 'balanced' } = {}) {
    const probed = await this.probeMedia(rawPath);
    if (!probed.ok) return probed;
    const { path: filePath, ext, isAudio, sizeBytes, probe, statsLabel } = probed;
    const hasFfmpeg = Boolean(this.ffmpegBin);
    const qProf = getMediaQualityProfile(quality);

    if (isAudio) {
      const decision = decideAudioStrategy({ ext, sizeBytes, probe, hasFfmpeg, quality: qProf.id });
      const aCodec = String(probe?.audioCodec || '').toLowerCase();
      const needsTranscode =
        decision.strategy === 'transcode_audio_cached' ||
        decision.strategy === 'transcode_audio_live' ||
        (decision.strategy === 'native_fallback' && (!DIRECT_AUDIO_EXTS.has(ext) || UNSAFE_DIRECT_AUDIO_CODECS.has(aCodec)));
      return {
        ok: true,
        path: filePath,
        ext: ext.slice(1),
        isAudio: true,
        isVideo: false,
        sizeBytes,
        largeAudio: sizeBytes > LARGE_AUDIO_COMPANION_TAKEOVER_BYTES,
        ffmpegAvailable: hasFfmpeg,
        quality: qProf.id,
        strategy: decision.strategy,
        strategyReason: decision.reason,
        needsTranscode,
        hasAlpha: false,
        videoCodec: '',
        audioCodec: aCodec,
        sampleRate: probe?.sampleRate || 0,
        channels: probe?.channels || 0,
        bitsPerSample: probe?.bitsPerSample || 0,
        pixFmt: '',
        statsLabel,
      };
    }

    const decision = decideVideoStrategy({ ext, sizeBytes, probe, hasFfmpeg, quality: qProf.id });
    const vCodec = String(probe?.videoCodec || '').toLowerCase();
    const pixFmt = String(probe?.pixFmt || '').toLowerCase();
    const knownIncompatibleCodec = Boolean(
      vCodec && (!SAFE_MP4_VIDEO_CODECS.has(vCodec) || !SAFE_8BIT_PIX_FMTS.has(pixFmt))
    );
    const knownIncompatibleContainer = UNSUPPORTED_NATIVE_CONTAINERS.has(ext);
    const needsTranscode =
      decision.strategy === 'remux' ||
      decision.strategy === 'transcode_cached' ||
      decision.strategy === 'transcode_live' ||
      (decision.strategy === 'native_fallback' && (knownIncompatibleCodec || knownIncompatibleContainer));
    return {
      ok: true,
      path: filePath,
      ext: ext.slice(1),
      isAudio: false,
      isVideo: true,
      sizeBytes,
      ffmpegAvailable: hasFfmpeg,
      quality: qProf.id,
      strategy: decision.strategy,
      strategyReason: decision.reason,
      needsTranscode,
      hasAlpha: Boolean(probe?.hasAlpha),
      videoCodec: vCodec,
      audioCodec: String(probe?.audioCodec || '').toLowerCase(),
      pixFmt,
      statsLabel,
    };
  }

  async inspectVideoCompatibility(rawPath, opts = {}) {
    return this.inspectMediaCompatibility(rawPath, opts);
  }

  async getWaveform(rawPath, { buckets = 0, quality = 'balanced' } = {}) {
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) return { ok: false, error: safe.error };
    const { filePath, key, stat } = safe;
    const ext = path.extname(filePath).toLowerCase();
    const qProf = getMediaQualityProfile(quality);
    const effBuckets = Math.max(120, Math.min(2048, Number(buckets) || qProf.waveformBuckets || DEFAULT_WAVEFORM_BUCKETS));
    const hash = this.#makeCacheHash(key, stat);
    const inflightKey = `${hash}:b${effBuckets}`;

    const cached = this.#readCachedWaveform(hash, effBuckets);
    if (cached) {
      return { ...cached, fromCache: true };
    }

    if (this.inflightWaveforms.has(inflightKey)) {
      return this.inflightWaveforms.get(inflightKey);
    }

    // Wrap with Promise.resolve().then(...) so inflightWaveforms.set(inflightKey, job) ALWAYS executes
    // before finally() even on the synchronous pure-Node WAV fast path!
    const job = Promise.resolve()
      .then(async () => {
        // 1. Pure-Node ultra-fast WAV extractor
        if (ext === '.wav') {
          const wav = extractWavWaveformFast(filePath, { buckets: effBuckets });
          if (wav.ok) {
            this.#writeCachedWaveform(hash, wav, effBuckets);
            return wav;
          }
          if (!wav.unsupportedCodec && !this.ffmpegBin) {
            return wav;
          }
        }

        // 2. Check probe metadata for video audio presence / durationHint
        const probed = await this.probeMedia(filePath);
        const probe = probed.ok ? probed.probe : null;
        if (VIDEO_EXTENSIONS.has(ext) && probe && !probe.audioCodec) {
          const silentPayload = {
            ok: true,
            hasAudio: false,
            empty: true,
            source: 'no_audio_track',
            duration: probe.duration || 0,
            buckets: 0,
            peaks: [],
            peaksL: [],
            peaksR: null,
            peakDb: -96,
            clipBuckets: [],
            clipRatio: 0,
            silenceRanges: [],
          };
          this.#writeCachedWaveform(hash, silentPayload, effBuckets);
          return silentPayload;
        }

        if (!this.ffmpegBin) {
          return {
            ok: false,
            unavailable: true,
            error: '未检测到本机 ffmpeg，暂无法为压缩格式生成波形包络',
          };
        }

        const streamed = await extractFfmpegWaveformStream(this.ffmpegBin, filePath, {
          buckets: effBuckets,
          durationHint: probe?.duration || 0,
          channelsHint: probe?.channels || 2,
          activeProcs: this.activeProcs,
        });
        if (streamed.ok) {
          const enriched = {
            ...streamed,
            sampleRate: probe?.sampleRate || 0,
            channels: probe?.channels || (streamed.peaksR ? 2 : 1),
            channelLayout: probe?.channelLayout || (streamed.peaksR ? 'stereo' : 'mono'),
            bitsPerSample: probe?.bitsPerSample || 0,
            audioCodec: probe?.audioCodec || '',
          };
          this.#writeCachedWaveform(hash, enriched, effBuckets);
          return enriched;
        }
        return streamed;
      })
      .finally(() => {
        if (this.inflightWaveforms.get(inflightKey) === job) {
          this.inflightWaveforms.delete(inflightKey);
        }
      });

    this.inflightWaveforms.set(inflightKey, job);
    return job;
  }

  async getVideoSprite(rawPath, { mediaBaseUrl = '', quality = 'balanced' } = {}) {
    const probed = await this.probeMedia(rawPath);
    if (!probed.ok) return probed;
    const { path: filePath, key, sizeBytes, mtimeMs, probe } = probed;
    if (!this.ffmpegBin) {
      return { ok: false, unavailable: true, error: '未检测到本机 ffmpeg' };
    }
    const duration = Number(probe?.duration || 0);
    if (!Number.isFinite(duration) || duration <= 0.15) {
      return { ok: false, unavailable: true, error: '无法确定视频时长' };
    }

    const qProf = getMediaQualityProfile(quality);
    const hash = this.#makeCacheHash(key, { mtimeMs, size: sizeBytes });
    const inflightKey = `${hash}:${qProf.id}`;
    const { imgPath, metaPath } = this.#getSpriteCachePaths(hash, qProf.id);
    if (fs.existsSync(imgPath) && fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        const imgBuf = fs.readFileSync(imgPath);
        if (meta && imgBuf.length > 200) {
          const spriteDataUrl = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;
          return { ok: true, ...meta, quality: qProf.id, spriteDataUrl, fromCache: true };
        }
      } catch {}
    }

    if (this.inflightSprites.has(inflightKey)) {
      return this.inflightSprites.get(inflightKey);
    }

    const job = (async () => {
      this.#ensureWaveformCacheDir();
      const baseCount = duration <= 25 ? 16 : duration <= 120 ? 24 : 36;
      const count = Math.max(12, Math.min(qProf.spriteMaxCount, baseCount));
      const cols = count <= 16 ? 4 : 6;
      const rows = Math.ceil(count / cols);
      const tileW = qProf.spriteTileW;
      const aspect = probe?.width && probe?.height ? probe.height / probe.width : 9 / 16;
      const tileH = Math.max(64, Math.min(200, Math.round((tileW * aspect) / 2) * 2));
      const fpsRate = Math.max(0.01, count / duration);
      const intervalSec = duration / count;
      const hasAlpha = Boolean(probe?.hasAlpha);
      const tmpImg = path.join(this.waveformCacheDir, `${hash}_spr_${qProf.id}_${process.pid}_${crypto.randomBytes(3).toString('hex')}.tmp.jpg`);

      try {
        const scalePad = `fps=${fpsRate.toFixed(4)},scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2:color=0x14151a`;
        const runSprite = async (useAlpha, { keyframeOnly = true } = {}) => {
          const filterArgs = useAlpha
            ? [
                '-filter_complex',
                `${buildAlphaCheckerFilter(scalePad, { cellSize: 8 })};[vout]tile=${cols}x${rows}[tout]`,
                '-map',
                '[tout]',
              ]
            : ['-map', '0:v:0', '-vf', `${scalePad},format=yuv420p,tile=${cols}x${rows}`];
          // `-skip_frame nokey` decodes only I-frames (30x+ faster on 1080p/4K videos, avoiding CPU/IO storms)
          const decodePreArgs = keyframeOnly ? ['-skip_frame', 'nokey'] : [];
          await this.#runCommand(
            this.ffmpegBin,
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-protocol_whitelist',
              'file,pipe',
              '-threads',
              '2',
              ...decodePreArgs,
              '-i',
              filePath,
              ...filterArgs,
              '-frames:v',
              '1',
              '-q:v',
              qProf.spriteJpegQ,
              '-y',
              tmpImg,
            ],
            keyframeOnly ? 14000 : 20000
          );
        };

        const runWithFallback = async (useAlpha) => {
          try {
            await runSprite(useAlpha, { keyframeOnly: true });
            if (fs.existsSync(tmpImg) && fs.statSync(tmpImg).size > 200) return;
          } catch {}
          try { if (fs.existsSync(tmpImg)) fs.unlinkSync(tmpImg); } catch {}
          await runSprite(useAlpha, { keyframeOnly: false });
        };

        if (hasAlpha) {
          try {
            await runWithFallback(true);
          } catch {
            try { if (fs.existsSync(tmpImg)) fs.unlinkSync(tmpImg); } catch {}
            await runWithFallback(false);
          }
        } else {
          await runWithFallback(false);
        }

        if (!fs.existsSync(tmpImg) || fs.statSync(tmpImg).size <= 200) {
          return { ok: false, unavailable: true, error: '雪碧图生成失败' };
        }
        try {
          fs.renameSync(tmpImg, imgPath);
        } catch {
          fs.copyFileSync(tmpImg, imgPath);
          try { fs.unlinkSync(tmpImg); } catch {}
        }

        const meta = {
          cols,
          rows,
          tileW,
          tileH,
          count,
          intervalSec: Math.round(intervalSec * 1000) / 1000,
          duration,
          quality: qProf.id,
        };
        try {
          fs.writeFileSync(metaPath, JSON.stringify(meta), 'utf8');
        } catch {}
        this.#pruneWaveformCacheIfNeeded();

        const imgBuf = fs.readFileSync(imgPath);
        const spriteDataUrl = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;
        const qs = new URLSearchParams({ token: this.mediaToken, path: filePath, mode: 'sprite', hash, quality: qProf.id });
        const relUrl = `/api/media/stream?${qs.toString()}`;
        const spriteUrl = mediaBaseUrl ? `${mediaBaseUrl.replace(/\/+$/, '')}${relUrl}` : relUrl;
        return { ok: true, ...meta, spriteDataUrl, spriteUrl };
      } catch (err) {
        try { if (fs.existsSync(tmpImg)) fs.unlinkSync(tmpImg); } catch {}
        return { ok: false, unavailable: true, error: String(err?.message || err) };
      } finally {
        this.inflightSprites.delete(inflightKey);
      }
    })();

    this.inflightSprites.set(inflightKey, job);
    return job;
  }

  async captureVideoFrame(rawPath, { timeSec = 0, saveToCache = true, pngBase64 = '', imageBase64 = '', tag = '' } = {}) {
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) return { ok: false, error: safe.error };
    const { filePath } = safe;
    const safeTime = Math.max(0, Number.isFinite(Number(timeSec)) ? Number(timeSec) : 0);
    const uploadedRaw = String(imageBase64 || pngBase64 || '');
    const isJpegUpload = /^data:image\/jpe?g;base64,/i.test(uploadedRaw);
    const ext = isJpegUpload ? 'jpg' : 'png';
    const mime = isJpegUpload ? 'image/jpeg' : 'image/png';

    const base = path.basename(filePath, path.extname(filePath)).replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_').slice(0, 42) || 'frame';
    const timeTag = formatCaptureTimeTag(safeTime);
    const cleanTag = String(tag || '').replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 16);
    const rand = crypto.randomBytes(2).toString('hex');

    this.#ensureFrameCapturesDir();
    let fileName = cleanTag ? `${base}_${timeTag}_${cleanTag}.${ext}` : `${base}_${timeTag}_${rand}.${ext}`;
    if (cleanTag && fs.existsSync(path.join(this.frameCapturesDir, fileName))) {
      fileName = `${base}_${timeTag}_${cleanTag}_${rand}.${ext}`;
    }
    const outPath = path.join(this.frameCapturesDir, fileName);
    const tmpPath = path.join(this.frameCapturesDir, `${fileName}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.${ext}`);

    try {
      let wrote = false;
      if (this.ffmpegBin && !uploadedRaw) {
        try {
          await this.#runCommand(
            this.ffmpegBin,
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-protocol_whitelist',
              'file,pipe',
              '-ss',
              safeTime.toFixed(3),
              '-i',
              filePath,
              '-frames:v',
              '1',
              '-f',
              'image2',
              '-c:v',
              'png',
              '-y',
              tmpPath,
            ],
            14000
          );
          if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 64) {
            wrote = true;
          }
        } catch {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        }
      }

      if (!wrote && uploadedRaw) {
        const cleanB64 = uploadedRaw.replace(/^data:image\/(?:png|jpe?g);base64,/i, '').trim();
        const buf = Buffer.from(cleanB64, 'base64');
        const dims = isJpegUpload ? readJpegDimensions(buf) : readPngDimensions(buf);
        if (!dims.width || !dims.height || buf.length > MAX_FRAME_UPLOAD_BYTES) {
          return { ok: false, error: '无效的图片帧数据或体积超限' };
        }
        fs.writeFileSync(tmpPath, buf);
        wrote = true;
      }

      if (!wrote) {
        return { ok: false, error: '截帧失败：本机未检测到 ffmpeg 且未收到画布图片数据' };
      }

      const buf = fs.readFileSync(tmpPath);
      const dims = isJpegUpload ? readJpegDimensions(buf) : readPngDimensions(buf);
      let finalPath = '';
      if (saveToCache) {
        try {
          fs.renameSync(tmpPath, outPath);
        } catch {
          fs.copyFileSync(tmpPath, outPath);
          try { fs.unlinkSync(tmpPath); } catch {}
        }
        finalPath = outPath;
        this.#pruneFrameCapturesIfNeeded();
      } else {
        try { fs.unlinkSync(tmpPath); } catch {}
      }

      const dataUrl = buf.length <= MAX_FRAME_INLINE_DATAURL_BYTES ? `data:${mime};base64,${buf.toString('base64')}` : '';
      return {
        ok: true,
        capturePath: finalPath,
        fileName,
        width: dims.width,
        height: dims.height,
        sizeBytes: buf.length,
        timeSec: Math.round(safeTime * 1000) / 1000,
        dataUrl,
      };
    } catch (err) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      return { ok: false, error: String(err?.message || err) };
    }
  }

  async prepareMedia(rawPath, { mediaBaseUrl = '', posterDataUrl = '', quality = 'balanced' } = {}) {
    const probed = await this.probeMedia(rawPath);
    if (!probed.ok) return probed;

    const { path: filePath, key, ext, isAudio, sizeBytes, mtimeMs, probe, statsLabel } = probed;
    const hash = this.#makeCacheHash(key, { mtimeMs, size: sizeBytes });
    const hasFfmpeg = Boolean(this.ffmpegBin);
    const qProf = getMediaQualityProfile(quality);

    if (isAudio) {
      const decision = decideAudioStrategy({ ext, sizeBytes, probe, hasFfmpeg, quality: qProf.id });
      let ready = true;
      let preparing = false;
      let failedError = '';
      let playablePath = filePath;
      const streamMode = decision.strategy === 'native_fallback' ? 'direct' : decision.strategy;

      if (decision.strategy === 'transcode_audio_cached') {
        const st = this.#startAudioPrepareJob(filePath, hash, { quality: qProf.id });
        if (st.ready) {
          playablePath = st.filePath;
          ready = true;
        } else if (st.failed) {
          ready = false;
          failedError = st.error || 'ffmpeg 音频转码失败';
        } else {
          ready = false;
          preparing = true;
        }
      }

      // Fast synchronous WAV waveform or cache hit so playback + waveform both open instantly
      let waveform = this.#readCachedWaveform(hash, qProf.waveformBuckets);
      if (!waveform && ext === '.wav') {
        const wav = extractWavWaveformFast(filePath, { buckets: qProf.waveformBuckets });
        if (wav.ok) {
          this.#writeCachedWaveform(hash, wav, qProf.waveformBuckets);
          waveform = wav;
        }
      }

      const qs = new URLSearchParams({
        token: this.mediaToken,
        path: filePath,
        mode: streamMode,
        hash,
        quality: qProf.id,
      });
      const relStreamUrl = `/api/media/stream?${qs.toString()}`;
      const fullStreamUrl = mediaBaseUrl ? `${mediaBaseUrl.replace(/\/+$/, '')}${relStreamUrl}` : relStreamUrl;

      let playableSize = sizeBytes;
      if (ready && playablePath !== filePath) {
        try { playableSize = fs.statSync(playablePath).size; } catch {}
      }

      const canInlineBlob =
        ready &&
        streamMode !== 'transcode_audio_live' &&
        playableSize > 0 &&
        playableSize <= MAX_INLINE_BLOB_BYTES;

      const duration = Number(waveform?.duration || probe?.duration || 0);
      const sampleRate = Number(waveform?.sampleRate || probe?.sampleRate || 0);
      const channels = Number(waveform?.channels || probe?.channels || 0);
      const channelLayout = waveform?.channelLayout || probe?.channelLayout || '';
      const bitsPerSample = Number(waveform?.bitsPerSample || probe?.bitsPerSample || 0);
      const audioCodec = waveform?.audioCodec || probe?.audioCodec || '';

      const warnings = [];
      if (decision.strategy === 'native_fallback') {
        warnings.push('本机未检测到 ffmpeg：若此音频编码不受内置播放器支持，可安装 ffmpeg 或点击右上角「打开」使用系统播放器收听。');
      } else if (decision.strategy === 'transcode_audio_live') {
        warnings.push('音频时长较长且需实时转码：拖动进度或选区将自动重新定位流起点。');
      }

      return {
        ok: true,
        format: 'audio',
        formatLabel: `${ext.slice(1).toUpperCase()} 音频`,
        badge: ext.slice(1).toUpperCase(),
        path: filePath,
        title: path.basename(filePath),
        ext: ext.slice(1),
        sizeBytes,
        mtimeMs,
        autoRender: true,
        supportsPaperMode: false,
        ffmpegAvailable: hasFfmpeg,
        quality: qProf.id,
        qualityLabel: qProf.label,
        qualityShortLabel: qProf.shortLabel,
        preloadMode: qProf.preloadMode,
        lazyEnrich: qProf.lazyEnrich,
        chunkBytes: qProf.chunkBytes,
        strategy: decision.strategy,
        strategyReason: decision.reason,
        ready,
        preparing,
        failedError,
        streamUrl: fullStreamUrl,
        relStreamUrl,
        canInlineBlob,
        waveform: waveform || null,
        waveformPending: !waveform && Boolean(hasFfmpeg),
        audioMeta: {
          duration,
          durationText: formatDurationShort(duration),
          sampleRate,
          sampleRateText: formatSampleRateShort(sampleRate),
          channels,
          channelLayout,
          channelLabel: formatChannelLabel(channels, channelLayout),
          bitsPerSample,
          audioCodec,
          bitrate: Number(probe?.bitrate || waveform?.bitrate || 0),
          peakDb: typeof waveform?.peakDb === 'number' ? waveform.peakDb : null,
          sizeText: formatBytesShort(sizeBytes),
        },
        meta: {
          title: path.basename(filePath),
          statsLabel,
        },
        outline: [],
        bodyHtml: '',
        plainText: '',
        warnings,
      };
    }

    const hasAlpha = Boolean(probe?.hasAlpha);
    const decision = decideVideoStrategy({ ext, sizeBytes, probe, hasFfmpeg, quality: qProf.id });

    let ready = true;
    let preparing = false;
    let failedError = '';
    let playablePath = filePath;
    const streamMode = decision.strategy === 'native_fallback' ? 'direct' : decision.strategy;

    if (decision.strategy === 'remux' || decision.strategy === 'transcode_cached') {
      const st = this.#startPrepareJob(filePath, hash, decision, { hasAlpha, quality: qProf.id });
      if (st.ready) {
        playablePath = st.filePath;
        ready = true;
      } else if (st.failed) {
        ready = false;
        failedError = st.error || 'ffmpeg 转码失败';
      } else {
        ready = false;
        preparing = true;
      }
    }

    const qs = new URLSearchParams({
      token: this.mediaToken,
      path: filePath,
      mode: streamMode,
      hash,
      quality: qProf.id,
      ...(hasAlpha ? { alpha: '1' } : {}),
    });
    const relStreamUrl = `/api/media/stream?${qs.toString()}`;
    const fullStreamUrl = mediaBaseUrl ? `${mediaBaseUrl.replace(/\/+$/, '')}${relStreamUrl}` : relStreamUrl;

    let playableSize = sizeBytes;
    if (ready && playablePath !== filePath) {
      try { playableSize = fs.statSync(playablePath).size; } catch {}
    }

    const canInlineBlob =
      ready &&
      streamMode !== 'transcode_live' &&
      playableSize > 0 &&
      playableSize <= MAX_INLINE_BLOB_BYTES;

    const cachedWave = this.#readCachedWaveform(hash, qProf.waveformBuckets);

    const warnings = [];
    if (decision.strategy === 'native_fallback') {
      warnings.push('本机未检测到 ffmpeg：若此视频编码不受内置播放器支持，可安装 ffmpeg 或点击右上角「打开」使用系统播放器查看。');
    } else if (decision.strategy === 'transcode_live') {
      warnings.push('视频时长较长且原编码需转码：当前采用实时流式转码播放，拖动进度条或点击时间点将重新定位。');
    } else if (hasAlpha) {
      warnings.push('检测到透明通道（Alpha）视频：侧边栏已叠加棋盘格透明底预览，原始透明通道不受影响。');
    }

    return {
      ok: true,
      format: 'video',
      formatLabel: `${ext.slice(1).toUpperCase()} 视频`,
      badge: ext.slice(1).toUpperCase(),
      path: filePath,
      title: path.basename(filePath),
      ext: ext.slice(1),
      sizeBytes,
      mtimeMs,
      autoRender: true,
      supportsPaperMode: false,
      ffmpegAvailable: hasFfmpeg,
      quality: qProf.id,
      qualityLabel: qProf.label,
      qualityShortLabel: qProf.shortLabel,
      preloadMode: qProf.preloadMode,
      lazyEnrich: qProf.lazyEnrich,
      chunkBytes: qProf.chunkBytes,
      strategy: decision.strategy,
      strategyReason: decision.reason,
      ready,
      preparing,
      failedError,
      streamUrl: fullStreamUrl,
      relStreamUrl,
      canInlineBlob,
      posterDataUrl: posterDataUrl || '',
      waveform: cachedWave || null,
      videoMeta: {
        duration: probe?.duration || 0,
        durationText: formatDurationShort(probe?.duration || 0),
        width: probe?.width || 0,
        height: probe?.height || 0,
        fps: probe?.fps || 0,
        videoCodec: probe?.videoCodec || '',
        audioCodec: probe?.audioCodec || '',
        hasAudio: Boolean(probe?.audioCodec),
        sampleRate: probe?.sampleRate || 0,
        channels: probe?.channels || 0,
        pixFmt: probe?.pixFmt || '',
        hasAlpha: Boolean(probe?.hasAlpha),
        sizeText: formatBytesShort(sizeBytes),
      },
      meta: {
        title: path.basename(filePath),
        statsLabel,
      },
      outline: [],
      bodyHtml: '',
      plainText: '',
      warnings,
    };
  }

  async prepareVideo(rawPath, opts = {}) {
    return this.prepareMedia(rawPath, opts);
  }

  async readMediaBlob(rawPath, { mode = '', quality = 'balanced' } = {}) {
    const probed = await this.probeMedia(rawPath);
    if (!probed.ok) return probed;
    const { path: filePath, key, ext, isAudio, sizeBytes, mtimeMs, probe } = probed;
    const hash = this.#makeCacheHash(key, { mtimeMs, size: sizeBytes });
    const q = normalizeMediaQuality(quality);
    const decision = isAudio
      ? decideAudioStrategy({ ext, sizeBytes, probe, hasFfmpeg: Boolean(this.ffmpegBin), quality: q })
      : decideVideoStrategy({ ext, sizeBytes, probe, hasFfmpeg: Boolean(this.ffmpegBin), quality: q });
    const effectiveMode = mode || decision.strategy;

    let targetFile = filePath;
    let mime = getMediaMimeForExt(ext);
    if (effectiveMode === 'remux' || effectiveMode === 'transcode_cached') {
      const cached = this.#resolveReadyCachedMp4Path(hash, effectiveMode, Boolean(probe?.hasAlpha), q);
      if (cached) {
        targetFile = cached;
        mime = 'video/mp4';
      } else {
        return { ok: false, preparing: true, error: '视频仍在准备中' };
      }
    } else if (effectiveMode === 'transcode_audio_cached') {
      const cached = this.#getCachedAudioPath(hash, q);
      if (fs.existsSync(cached) && fs.statSync(cached).size > 256) {
        targetFile = cached;
        mime = 'audio/mp4';
      } else {
        return { ok: false, preparing: true, error: '音频仍在准备中' };
      }
    }

    const st = fs.statSync(targetFile);
    if (st.size > MAX_INLINE_BLOB_BYTES) {
      return { ok: false, tooLarge: true, error: `媒体体积 ${formatBytesShort(st.size)} 超过内联回退上限` };
    }
    const buf = fs.readFileSync(targetFile);
    return {
      ok: true,
      mime,
      sizeBytes: st.size,
      base64: buf.toString('base64'),
    };
  }

  #sendFileRange(
    req,
    res,
    filePath,
    contentType,
    extraHeaders = null,
    { openEndChunkBytes = 0, disableHttpCache = false } = {}
  ) {
    let fd = null;
    let st;
    try {
      fd = fs.openSync(filePath, 'r');
      st = fs.fstatSync(fd);
      if (!st.isFile()) {
        try { fs.closeSync(fd); } catch {}
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('File not found');
        return;
      }
    } catch {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File not found');
      return;
    }

    const closeFdSafe = () => {
      if (fd !== null) {
        const cur = fd;
        fd = null;
        try { fs.closeSync(cur); } catch {}
      }
    };

    const totalSize = st.size;
    const etag = `"${totalSize.toString(16)}-${Math.floor(st.mtimeMs || 0).toString(16)}"`;
    const lastModified = new Date(st.mtimeMs || Date.now()).toUTCString();
    const baseHeaders = {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': disableHttpCache ? 'no-store, no-transform' : 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
      'Last-Modified': lastModified,
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ...(extraHeaders || {}),
    };

    const rangeHeader = req.headers?.range;
    const ifRange = String(req.headers?.['if-range'] || '').trim();
    const ifRangeMatches = !ifRange || ifRange === etag || ifRange === lastModified;
    const isHead = String(req.method || 'GET').toUpperCase() === 'HEAD';

    const pipeFdStream = (opts) => {
      const streamFd = fd;
      fd = null;
      let stream;
      try {
        stream = fs.createReadStream('', { fd: streamFd, autoClose: true, highWaterMark: 256 * 1024, ...opts });
      } catch {
        try { fs.closeSync(streamFd); } catch {}
        try { res.destroy(); } catch {}
        return;
      }
      this.activeStreams.add(stream);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        this.activeStreams.delete(stream);
        try { stream.destroy(); } catch {}
      };
      stream.on('close', () => {
        this.activeStreams.delete(stream);
      });
      stream.on('end', () => {
        this.activeStreams.delete(stream);
      });
      stream.on('error', () => {
        cleanup();
        try { res.destroy(); } catch {}
      });
      req.on('aborted', cleanup);
      res.on('close', cleanup);
      stream.pipe(res);
    };

    if (!isHead && rangeHeader && ifRangeMatches) {
      const parsed = parseHttpRangeHeader(rangeHeader, totalSize, {
        maxOpenEndBytes: openEndChunkBytes,
        // Never silently truncate explicit browser Range requests (prevents Chromium sparse-cache / Range stalls)
        maxExplicitBytes: 0,
      });
      if (!parsed || parsed.invalid) {
        closeFdSafe();
        res.writeHead(416, { ...baseHeaders, 'Content-Range': `bytes */${totalSize}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
        'Content-Length': String(parsed.chunkSize),
      });
      pipeFdStream({ start: parsed.start, end: parsed.end });
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': String(totalSize),
    });
    if (isHead || totalSize === 0) {
      closeFdSafe();
      res.end();
      return;
    }
    pipeFdStream({});
  }

  #streamLiveTranscode(req, res, filePath, startSec = 0, { hasAlpha = false, audioOnly = false, quality = 'balanced' } = {}) {
    if (!this.ffmpegBin) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('ffmpeg unavailable');
      return;
    }
    const isHead = String(req.method || 'GET').toUpperCase() === 'HEAD';
    if (!isHead && this.activeLiveTranscodes.size >= 3) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '2' });
      res.end('Too many concurrent live transcodes');
      return;
    }
    const args = audioOnly
      ? buildAudioTranscodeArgs(filePath, 'pipe:1', { live: true, startSec, quality })
      : buildTranscodeArgs(filePath, 'pipe:1', { hasAlpha, live: true, startSec, quality });

    const corsHeaders = buildMediaStreamCorsHeaders(req, res);
    res.writeHead(200, {
      'Content-Type': audioOnly ? 'audio/mp4' : 'video/mp4',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
    });

    if (isHead) {
      res.end();
      return;
    }

    const child = spawn(this.ffmpegBin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.activeProcs.add(child);
    this.activeLiveTranscodes.add(child);

    let cleaned = false;
    let killEscalateTimer = null;
    const clearEscalate = () => {
      if (killEscalateTimer) {
        clearTimeout(killEscalateTimer);
        killEscalateTimer = null;
      }
    };
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      this.activeLiveTranscodes.delete(child);
      try {
        if (child.exitCode === null && !child.killed) {
          child.kill();
          killEscalateTimer = setTimeout(() => {
            killEscalateTimer = null;
            try {
              if (child.exitCode === null) child.kill('SIGKILL');
            } catch {}
          }, 2000);
          killEscalateTimer.unref?.();
        }
      } catch {}
    };

    // Actively drain stderr so FFmpeg never deadlocks on a full 64KB OS pipe buffer
    if (child.stderr) {
      child.stderr.on('data', () => {});
      child.stderr.on('error', () => {});
    }
    if (child.stdout) {
      child.stdout.on('error', () => {
        cleanup();
        try { res.end(); } catch {}
      });
      child.stdout.pipe(res);
    }
    child.on('close', () => {
      clearEscalate();
      this.activeProcs.delete(child);
      this.activeLiveTranscodes.delete(child);
      cleanup();
    });
    child.on('error', () => {
      clearEscalate();
      this.activeProcs.delete(child);
      this.activeLiveTranscodes.delete(child);
      cleanup();
      try { res.end(); } catch {}
    });
    req.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  }

  handleMediaStreamHttp(req, res, url) {
    const method = String(req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const token = url.searchParams.get('token') || '';
    if (!timingSafeTokenEquals(token, this.mediaToken)) {
      console.error(`[anchor-wheel:media] rejected 403 reason=invalid_token method=${method}`);
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid media token');
      return;
    }

    const rawPath = url.searchParams.get('path') || '';
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(safe.error || 'Not found');
      return;
    }

    const ext = path.extname(safe.filePath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext) && !AUDIO_EXTENSIONS.has(ext)) {
      res.writeHead(415, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Unsupported media extension');
      return;
    }

    const corsHeaders = buildMediaStreamCorsHeaders(req, res);
    const rawMode = String(url.searchParams.get('mode') || 'direct').trim();
    const ALLOWED_STREAM_MODES = new Set([
      'direct',
      'native_fallback',
      'sprite',
      'transcode_live',
      'transcode_audio_live',
      'transcode_audio_cached',
      'remux',
      'transcode_cached',
    ]);
    if (!ALLOWED_STREAM_MODES.has(rawMode)) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Invalid stream mode');
      return;
    }
    const mode = rawMode === 'native_fallback' ? 'direct' : rawMode;

    const hasAlpha = url.searchParams.get('alpha') === '1';
    const quality = normalizeMediaQuality(url.searchParams.get('quality'));
    const qProf = getMediaQualityProfile(quality);
    const hash = this.#makeCacheHash(safe.key, safe.stat);

    if (mode === 'sprite') {
      const { imgPath } = this.#getSpriteCachePaths(hash, quality);
      if (fs.existsSync(imgPath)) {
        this.#sendFileRange(req, res, imgPath, 'image/jpeg', corsHeaders);
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...corsHeaders });
      res.end('Sprite not ready');
      return;
    }

    if (mode === 'transcode_live') {
      const startSec = Number(url.searchParams.get('start') || 0);
      this.#streamLiveTranscode(req, res, safe.filePath, startSec, { hasAlpha, audioOnly: false, quality });
      return;
    }

    if (mode === 'transcode_audio_live') {
      const startSec = Number(url.searchParams.get('start') || 0);
      this.#streamLiveTranscode(req, res, safe.filePath, startSec, { audioOnly: true, quality });
      return;
    }

    if (mode === 'transcode_audio_cached') {
      const cached = this.#getCachedAudioPath(hash, quality);
      if (fs.existsSync(cached) && fs.statSync(cached).size > 256) {
        this.#sendFileRange(req, res, cached, 'audio/mp4', corsHeaders, {
          openEndChunkBytes: qProf.chunkBytes,
          disableHttpCache: true,
        });
        return;
      }
      res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8', ...corsHeaders });
      res.end('Audio still preparing');
      return;
    }

    if (mode === 'remux' || mode === 'transcode_cached') {
      const resolvedCached = this.#resolveReadyCachedMp4Path(hash, mode, hasAlpha, quality);
      if (resolvedCached) {
        this.#sendFileRange(req, res, resolvedCached, 'video/mp4', corsHeaders, {
          openEndChunkBytes: qProf.chunkBytes,
          disableHttpCache: true,
        });
        return;
      }
      res.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8', ...corsHeaders });
      res.end('Media still preparing');
      return;
    }

    this.#sendFileRange(req, res, safe.filePath, getMediaMimeForExt(ext), corsHeaders, {
      openEndChunkBytes: qProf.chunkBytes,
      disableHttpCache: true,
    });
  }

  handleRawFileHttp(req, res, url) {
    const method = String(req.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') return false;
    const token = url.searchParams.get('token') || '';
    if (!this.verifyMediaToken(token)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid media token');
      return true;
    }
    const rawPath = url.searchParams.get('path') || '';
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(safe.error || 'Not found');
      return true;
    }
    if (safe.stat.size > MAX_RAW_SERVE_BYTES) {
      res.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('File too large for direct raw serve');
      return true;
    }
    const ext = path.extname(safe.filePath).toLowerCase();
    const SAFE_CROSS_ORIGIN_RAW_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.ico']);
    const allowCrossOriginCorp =
      VIDEO_EXTENSIONS.has(ext) || AUDIO_EXTENSIONS.has(ext) || SAFE_CROSS_ORIGIN_RAW_IMAGE_EXTS.has(ext);
    const corsExtra = allowCrossOriginCorp ? buildMediaStreamCorsHeaders(req, res) : {};
    const extraHeaders = {
      ...corsExtra,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': allowCrossOriginCorp ? 'cross-origin' : 'same-origin',
    };
    if (ext === '.svg') {
      extraHeaders['Content-Disposition'] = 'attachment';
    }
    this.#sendFileRange(req, res, safe.filePath, getMediaMimeForExt(ext), extraHeaders);
    return true;
  }
}
