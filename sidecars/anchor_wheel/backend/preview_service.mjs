import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicMoveFileSync } from './atomic_fs.mjs';
import { getSupportedDocumentMeta, renderDocument } from './document_renderer.mjs';
import { decodeBuffer } from './encoding.mjs';
import { isSensitiveFilePath, resolveSafeDirPath, resolveSafeReadPath } from './security.mjs';
import {
  ALPHA_PIX_FMT_RE,
  AUDIO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  buildAlphaCheckerFilter,
  detectMediaBinaries,
  downsamplePeaks,
  extractWavWaveformFast,
  formatChannelLabel,
  formatDurationShort,
  formatSampleRateShort,
  parseFfmpegStderrProbe,
} from './video_service.mjs';

const IMAGE_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
});

const VIDEO_EXTS = VIDEO_EXTENSIONS;
const AUDIO_EXTS = AUDIO_EXTENSIONS;
const MAX_INLINE_IMAGE_BYTES = 380 * 1024;
const MAX_TEXT_READ_BYTES = 8192;
const MAX_DISK_CACHE_FILES = 150;
const MAX_DISK_CACHE_BYTES = 35 * 1024 * 1024;
const MAX_MEM_ITEMS = 120;
const MAX_FFMPEG_CONCURRENCY = 2;
const MAX_PENDING_CLIPS = 6;
const FAILED_MEDIA_TTL_MS = 60 * 1000;

export function detectFfmpegBinary() {
  return detectMediaBinaries().ffmpegBin || '';
}

function runFfmpeg(ffmpegBin, args, timeoutMs = 5500, activeProcs = null) {
  return new Promise((resolve, reject) => {
    if (!ffmpegBin) {
      reject(new Error('ffmpeg unavailable'));
      return;
    }
    const child = execFile(
      ffmpegBin,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        activeProcs?.delete(child);
        if (err) {
          reject(new Error(stderr?.toString()?.slice(-240) || err.message));
        } else {
          resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
        }
      }
    );
    activeProcs?.add(child);
  });
}

function toDataUrl(filePath, mime) {
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export class PreviewService {
  constructor(dataDir, options = {}) {
    this.dataDir = String(dataDir || process.cwd());
    const bins = detectMediaBinaries({ dataDir: this.dataDir });
    this.cacheDir = path.join(this.dataDir, 'preview_cache');
    this.waveformCacheDir = path.join(this.dataDir, 'waveform_cache');
    this.ffmpegBin = options.ffmpegBin !== undefined ? options.ffmpegBin : bins.ffmpegBin || '';
    this.ffprobeBin = options.ffprobeBin !== undefined ? options.ffprobeBin : bins.ffprobeBin || '';
    this.alphaCache = new Map();
    this.memCache = new Map();
    this.inflightClips = new Map();
    this.inflightHigh = new Map();
    this.highPriorityQueue = [];
    this.lowPriorityQueue = [];
    this.activeJobs = 0;
    this.activeProcs = new Set();
    this.failedCache = new Map(); // key -> timestamp
    this.disposed = false;
  }

  refreshBinaries() {
    const bins = detectMediaBinaries({ dataDir: this.dataDir, force: true });
    this.ffmpegBin = bins.ffmpegBin || '';
    this.ffprobeBin = bins.ffprobeBin || '';
    this.failedCache.clear();
    this.alphaCache.clear();
    return bins;
  }

  dispose() {
    this.disposed = true;
    for (const task of [...this.highPriorityQueue, ...this.lowPriorityQueue]) {
      try { task.reject(new Error('PreviewService disposed')); } catch {}
    }
    this.highPriorityQueue = [];
    this.lowPriorityQueue = [];
    for (const child of this.activeProcs) {
      try { child.kill(); } catch {}
    }
    this.activeProcs.clear();
  }

  #isRecentlyFailed(failKey) {
    const at = this.failedCache.get(failKey);
    if (!at) return false;
    if (Date.now() - at < FAILED_MEDIA_TTL_MS) return true;
    this.failedCache.delete(failKey);
    return false;
  }

  #markFailed(failKey) {
    this.failedCache.set(failKey, Date.now());
    if (this.failedCache.size > 200) {
      const oldest = this.failedCache.keys().next().value;
      if (oldest) this.failedCache.delete(oldest);
    }
  }

  #ensureCacheDir() {
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    } catch {}
  }

  #pruneDiskCacheIfNeeded() {
    try {
      if (!fs.existsSync(this.cacheDir)) return;
      const entries = [];
      let totalBytes = 0;
      for (const name of fs.readdirSync(this.cacheDir)) {
        const full = path.join(this.cacheDir, name);
        try {
          const st = fs.statSync(full);
          if (!st.isFile()) continue;
          totalBytes += st.size;
          entries.push({ full, mtimeMs: st.mtimeMs, size: st.size });
        } catch {}
      }
      if (entries.length <= MAX_DISK_CACHE_FILES && totalBytes <= MAX_DISK_CACHE_BYTES) return;
      entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
      while ((entries.length > MAX_DISK_CACHE_FILES || totalBytes > MAX_DISK_CACHE_BYTES) && entries.length) {
        const oldest = entries.shift();
        try {
          fs.unlinkSync(oldest.full);
          totalBytes -= oldest.size;
        } catch {}
      }
    } catch {}
  }

  #getMem(key) {
    if (!this.memCache.has(key)) return null;
    const val = this.memCache.get(key);
    this.memCache.delete(key);
    this.memCache.set(key, val);
    return val;
  }

  #setMem(key, val) {
    if (this.memCache.has(key)) this.memCache.delete(key);
    this.memCache.set(key, val);
    if (this.memCache.size > MAX_MEM_ITEMS) {
      const oldestKey = this.memCache.keys().next().value;
      if (oldestKey) this.memCache.delete(oldestKey);
    }
  }

  #enqueueFfmpegJob(fn, { priority = 'low' } = {}) {
    if (this.disposed) return Promise.reject(new Error('PreviewService disposed'));
    return new Promise((resolve, reject) => {
      const task = { fn, resolve, reject };
      if (priority === 'high') {
        this.highPriorityQueue.push(task);
      } else {
        // Drop oldest stale queued background clip if user rapidly glides over many videos
        while (this.lowPriorityQueue.length >= MAX_PENDING_CLIPS) {
          const dropped = this.lowPriorityQueue.shift();
          try { dropped?.resolve?.(null); } catch {}
        }
        this.lowPriorityQueue.push(task);
      }
      this.#drainQueue();
    });
  }

  #drainQueue() {
    if (this.disposed) return;
    while (this.activeJobs < MAX_FFMPEG_CONCURRENCY) {
      const task = this.highPriorityQueue.shift() || this.lowPriorityQueue.shift();
      if (!task) break;
      this.activeJobs++;
      Promise.resolve()
        .then(task.fn)
        .then(task.resolve, task.reject)
        .finally(() => {
          this.activeJobs--;
          this.#drainQueue();
        });
    }
  }

  #makeCacheHash(fileKey, stat) {
    return crypto
      .createHash('sha1')
      .update(`${fileKey}|${stat.mtimeMs}|${stat.size}`)
      .digest('hex')
      .slice(0, 20);
  }

  async #buildImageThumb(filePath, hash) {
    this.#ensureCacheDir();
    const outPath = path.join(this.cacheDir, `${hash}_thumb.jpg`);
    if (fs.existsSync(outPath)) {
      return toDataUrl(outPath, 'image/jpeg');
    }
    const failKey = `thumb:${hash}`;
    if (this.#isRecentlyFailed(failKey)) return '';
    const inflightKey = `thumb:${hash}`;
    if (this.inflightHigh.has(inflightKey)) {
      return this.inflightHigh.get(inflightKey);
    }
    const job = this.#enqueueFfmpegJob(
      async () => {
        const tmpPath = `${outPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`;
        try {
          await runFfmpeg(
            this.ffmpegBin,
            ['-hide_banner', '-loglevel', 'error', '-i', filePath, '-vf', 'scale=320:-2', '-frames:v', '1', '-q:v', '6', '-y', tmpPath],
            4000,
            this.activeProcs
          );
          if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 100) {
            atomicMoveFileSync(tmpPath, outPath);
            this.#pruneDiskCacheIfNeeded();
            return toDataUrl(outPath, 'image/jpeg');
          }
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
          this.#markFailed(failKey);
          return '';
        } catch {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
          this.#markFailed(failKey);
          return '';
        }
      },
      { priority: 'high' }
    ).finally(() => {
      if (this.inflightHigh.get(inflightKey) === job) {
        this.inflightHigh.delete(inflightKey);
      }
    });
    this.inflightHigh.set(inflightKey, job);
    return job;
  }

  async #detectVideoHasAlpha(filePath, hash) {
    if (this.alphaCache.has(hash)) return this.alphaCache.get(hash);
    let hasAlpha = false;
    if (this.ffprobeBin) {
      try {
        const { stdout } = await runFfmpeg(
          this.ffprobeBin,
          ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'default=nw=1:nk=1', filePath],
          2200,
          this.activeProcs
        );
        hasAlpha = ALPHA_PIX_FMT_RE.test(String(stdout || '').trim());
      } catch {
        hasAlpha = false;
      }
    } else if (this.ffmpegBin) {
      try {
        const stderr = await new Promise((resolve) => {
          const child = execFile(
            this.ffmpegBin,
            ['-hide_banner', '-i', filePath],
            { timeout: 2200, windowsHide: true, maxBuffer: 256 * 1024 },
            (_err, _out, errStr) => {
              this.activeProcs.delete(child);
              resolve(String(errStr || ''));
            }
          );
          this.activeProcs.add(child);
        });
        hasAlpha = Boolean(parseFfmpegStderrProbe(stderr)?.hasAlpha);
      } catch {
        hasAlpha = false;
      }
    }
    if (this.alphaCache.size > 200) {
      const oldest = this.alphaCache.keys().next().value;
      if (oldest) this.alphaCache.delete(oldest);
    }
    this.alphaCache.set(hash, hasAlpha);
    return hasAlpha;
  }

  async #ensurePosterFrame(filePath, hash, { hasAlpha = false } = {}) {
    this.#ensureCacheDir();
    const outPath = path.join(this.cacheDir, `${hash}_poster_${hasAlpha ? 'a2' : 'v2'}.jpg`);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 200) {
      return toDataUrl(outPath, 'image/jpeg');
    }
    const failKey = `poster:${hash}:${hasAlpha ? 'a2' : 'v2'}`;
    if (this.#isRecentlyFailed(failKey)) return '';
    const inflightKey = failKey;
    if (this.inflightHigh.has(inflightKey)) {
      return this.inflightHigh.get(inflightKey);
    }

    const job = this.#enqueueFfmpegJob(
      async () => {
        const posterScale = "scale='min(640,iw)':-2:force_original_aspect_ratio=decrease";
        // Single-keyframe fast seek avoids decoding 8 full 1080p frames with `thumbnail=8`
        const attempts = hasAlpha
          ? [
              { ss: '0.5', fc: buildAlphaCheckerFilter(posterScale, { cellSize: 12 }) },
              { ss: '0', fc: buildAlphaCheckerFilter(posterScale, { cellSize: 12 }) },
              { ss: '0', vf: `${posterScale},format=yuv420p` },
            ]
          : [
              { ss: '0.5', vf: `${posterScale},format=yuv420p` },
              { ss: '0', vf: `${posterScale},format=yuv420p` },
            ];
        const tmpPath = `${outPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.jpg`;
        try {
          for (const attempt of attempts) {
            try {
              const filterArgs = attempt.fc
                ? ['-filter_complex', attempt.fc, '-map', '[vout]']
                : ['-map', '0:v:0', '-vf', attempt.vf];
              await runFfmpeg(
                this.ffmpegBin,
                [
                  '-hide_banner',
                  '-loglevel',
                  'error',
                  '-ss',
                  attempt.ss,
                  '-i',
                  filePath,
                  ...filterArgs,
                  '-pix_fmt',
                  'yuvj420p',
                  '-frames:v',
                  '1',
                  '-q:v',
                  '5',
                  '-y',
                  tmpPath,
                ],
                4200,
                this.activeProcs
              );
              if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 200) {
                atomicMoveFileSync(tmpPath, outPath);
                this.#pruneDiskCacheIfNeeded();
                return toDataUrl(outPath, 'image/jpeg');
              }
            } catch {}
          }
          this.#markFailed(failKey);
          return '';
        } finally {
          try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
        }
      },
      { priority: 'high' }
    ).finally(() => {
      if (this.inflightHigh.get(inflightKey) === job) {
        this.inflightHigh.delete(inflightKey);
      }
    });
    this.inflightHigh.set(inflightKey, job);
    return job;
  }

  getCachedVideoPosterDataUrl(rawPath, { hasAlpha } = {}) {
    if (!rawPath) return '';
    const safeFile = resolveSafeReadPath(rawPath);
    if (!safeFile.ok) return '';
    const ext = path.extname(safeFile.filePath).toLowerCase();
    if (!VIDEO_EXTS.has(ext)) return '';
    const hash = this.#makeCacheHash(safeFile.key, safeFile.stat);
    const suffixes = typeof hasAlpha === 'boolean' ? [hasAlpha ? 'a2' : 'v2'] : ['v2', 'a2'];
    for (const suf of suffixes) {
      const outPath = path.join(this.cacheDir, `${hash}_poster_${suf}.jpg`);
      try {
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 200) {
          return toDataUrl(outPath, 'image/jpeg');
        }
      } catch {}
    }
    return '';
  }

  async getVideoPosterDataUrl(rawPath, { hasAlpha } = {}) {
    if (!this.ffmpegBin || !rawPath) return '';
    const safeFile = resolveSafeReadPath(rawPath);
    if (!safeFile.ok) return '';
    const ext = path.extname(safeFile.filePath).toLowerCase();
    if (!VIDEO_EXTS.has(ext)) return '';
    const hash = this.#makeCacheHash(safeFile.key, safeFile.stat);
    const alphaFlag = typeof hasAlpha === 'boolean' ? hasAlpha : await this.#detectVideoHasAlpha(safeFile.filePath, hash);
    return this.#ensurePosterFrame(safeFile.filePath, hash, { hasAlpha: alphaFlag });
  }

  #triggerClipGeneration(filePath, hash, { hasAlpha = false } = {}) {
    this.#ensureCacheDir();
    const suffix = hasAlpha ? 'clip_a2' : 'clip_v2';
    const clipPath = path.join(this.cacheDir, `${hash}_${suffix}.webp`);
    if (fs.existsSync(clipPath) && fs.statSync(clipPath).size > 300) {
      return clipPath;
    }
    const failKey = `${suffix}:${hash}`;
    if (this.#isRecentlyFailed(failKey)) return 'failed';
    if (this.inflightClips.has(failKey)) return null;

    const clipScale = "fps=6,scale='min(300,iw)':-2:flags=lanczos:force_original_aspect_ratio=decrease";
    const buildClipArgs = (ss, useAlphaChecker, targetPath) => {
      const filterArgs = useAlphaChecker
        ? ['-filter_complex', buildAlphaCheckerFilter(clipScale, { cellSize: 10 }), '-map', '[vout]']
        : ['-map', '0:v:0', '-vf', `${clipScale},format=yuv420p`];
      return [
        '-hide_banner',
        '-loglevel',
        'error',
        ...(ss ? ['-ss', ss] : []),
        '-t',
        '3.0',
        '-i',
        filePath,
        ...filterArgs,
        '-c:v',
        'libwebp_anim',
        '-loop',
        '0',
        '-q:v',
        '45',
        '-compression_level',
        '3',
        '-an',
        '-f',
        'webp',
        '-y',
        targetPath,
      ];
    };

    const jobPromise = this.#enqueueFfmpegJob(
      async () => {
        const tmpClipPath = `${clipPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp.webp`;
        try {
          const runs = hasAlpha
            ? [
                ['1.0', true],
                ['', true],
                ['', false],
              ]
            : [
                ['1.0', false],
                ['', false],
              ];
          let produced = false;
          for (const [ss, useAlpha] of runs) {
            try {
              await runFfmpeg(this.ffmpegBin, buildClipArgs(ss, useAlpha, tmpClipPath), 7500, this.activeProcs);
              if (fs.existsSync(tmpClipPath) && fs.statSync(tmpClipPath).size > 300) {
                produced = true;
                break;
              }
            } catch {}
          }
          if (produced) {
            atomicMoveFileSync(tmpClipPath, clipPath);
            this.#pruneDiskCacheIfNeeded();
          } else {
            this.#markFailed(failKey);
          }
        } catch {
          this.#markFailed(failKey);
        } finally {
          try { if (fs.existsSync(tmpClipPath)) fs.unlinkSync(tmpClipPath); } catch {}
        }
      },
      { priority: 'low' }
    ).finally(() => {
      // Attached on the outer promise so even low-priority queue eviction ALWAYS clears inflightClips!
      if (this.inflightClips.get(failKey) === jobPromise) {
        this.inflightClips.delete(failKey);
      }
    });
    this.inflightClips.set(failKey, jobPromise);
    return null;
  }

  async getPreview(rawPath, { animated = true } = {}) {
    if (!rawPath) return { ok: false, error: 'Empty path' };

    // Try file first; fallback to directory if target is a folder
    let safeFile = resolveSafeReadPath(rawPath);
    if (!safeFile.ok) {
      const safeDir = resolveSafeDirPath(rawPath);
      if (safeDir.ok) {
        try {
          const dirents = fs.readdirSync(safeDir.dirPath, { withFileTypes: true });
          const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
          const files = [];
          let subdirCount = 0;
          for (const d of dirents) {
            if (!d.name || d.name.startsWith('.') || /^(?:desktop\.ini|thumbs\.db|~\$.*)$/i.test(d.name)) continue;
            const full = path.join(safeDir.dirPath, d.name);
            if (d.isDirectory()) {
              subdirCount++;
              continue;
            }
            if (isSensitiveFilePath(full)) continue;
            if (d.isFile()) files.push({ name: d.name, isDirectory: false });
          }
          files.sort((a, b) => collator.compare(a.name, b.name));
          return {
            ok: true,
            kind: 'directory',
            path: safeDir.dirPath,
            title: path.basename(safeDir.dirPath) || safeDir.dirPath,
            itemCount: files.length,
            subdirCount,
            entries: files.slice(0, 14),
          };
        } catch (err) {
          return { ok: false, error: String(err?.message || err) };
        }
      }
      return safeFile;
    }

    const { filePath, key, stat } = safeFile;
    const ext = path.extname(filePath).toLowerCase();
    const hash = this.#makeCacheHash(key, stat);
    const memKey = `${hash}|${animated ? '1' : '0'}`;
    const memHit = this.#getMem(memKey);
    if (memHit) return memHit;

    // 1. Images
    if (IMAGE_MIME[ext]) {
      let dataUrl = '';
      if (stat.size <= MAX_INLINE_IMAGE_BYTES) {
        dataUrl = toDataUrl(filePath, IMAGE_MIME[ext]);
      } else if (this.ffmpegBin && ext !== '.svg') {
        try {
          dataUrl = await this.#buildImageThumb(filePath, hash);
        } catch {}
      }
      const res = {
        ok: true,
        kind: 'image',
        path: filePath,
        title: path.basename(filePath),
        ext: ext.slice(1),
        sizeBytes: stat.size,
        dataUrl,
        tooLargeWithoutFfmpeg: !dataUrl,
      };
      if (dataUrl) this.#setMem(memKey, res);
      return res;
    }

    // 2. Videos (poster frame avoiding black intro + async 3s compressed animated WebP)
    if (VIDEO_EXTS.has(ext)) {
      if (!this.ffmpegBin) {
        return {
          ok: true,
          kind: 'video',
          path: filePath,
          title: path.basename(filePath),
          ext: ext.slice(1),
          sizeBytes: stat.size,
          noFfmpeg: true,
          posterDataUrl: '',
          animDataUrl: '',
          animPending: false,
        };
      }

      const hasAlpha = await this.#detectVideoHasAlpha(filePath, hash);
      const clipPath = path.join(this.cacheDir, `${hash}_${hasAlpha ? 'clip_a2' : 'clip_v2'}.webp`);
      const hasClip = animated && fs.existsSync(clipPath) && fs.statSync(clipPath).size > 300;
      const animDataUrl = hasClip ? toDataUrl(clipPath, 'image/webp') : '';
      const posterDataUrl = animDataUrl ? '' : await this.#ensurePosterFrame(filePath, hash, { hasAlpha });
      let animPending = false;
      if (animated && !animDataUrl) {
        const trig = this.#triggerClipGeneration(filePath, hash, { hasAlpha });
        animPending = trig !== 'failed';
      }

      const res = {
        ok: true,
        kind: 'video',
        path: filePath,
        title: path.basename(filePath),
        ext: ext.slice(1),
        sizeBytes: stat.size,
        posterDataUrl,
        animDataUrl,
        animPending,
      };
      if (!animPending) this.#setMem(memKey, res);
      return res;
    }

    // 3. Audio metadata + lightweight 64-bucket mini-waveform (strictly <= 350ms, zero audio playback)
    if (AUDIO_EXTS.has(ext)) {
      let duration = 0;
      let sampleRate = 0;
      let channels = 0;
      let bitsPerSample = 0;
      let miniPeaks = [];

      // 3a. Check existing waveform_cache first (< 1ms)
      try {
        const waveCacheFile = path.join(this.waveformCacheDir, `${hash}_wave.json`);
        if (fs.existsSync(waveCacheFile)) {
          const cached = JSON.parse(fs.readFileSync(waveCacheFile, 'utf8'));
          if (cached?.ok && Array.isArray(cached.peaks) && cached.peaks.length) {
            miniPeaks = downsamplePeaks(cached.peaks, 64);
            duration = Number(cached.duration || 0);
            sampleRate = Number(cached.sampleRate || 0);
            channels = Number(cached.channels || 0);
            bitsPerSample = Number(cached.bitsPerSample || 0);
          }
        }
      } catch {}

      // 3b. Pure-Node instant WAV 64-bucket extract (< 15ms even on 200MB WAV)
      if (!miniPeaks.length && ext === '.wav') {
        const fast = extractWavWaveformFast(filePath, { buckets: 64, maxSampleWindowBytes: 1024 });
        if (fast.ok) {
          miniPeaks = Array.isArray(fast.peaks) ? fast.peaks : [];
          duration = Number(fast.duration || 0);
          sampleRate = Number(fast.sampleRate || 0);
          channels = Number(fast.channels || 0);
          bitsPerSample = Number(fast.bitsPerSample || 0);
        }
      }

      // 3c. Fast non-blocking ffprobe for compressed audio metadata (capped at 320ms)
      if ((!duration || !sampleRate) && this.ffprobeBin) {
        try {
          const probed = await Promise.race([
            runFfmpeg(
              this.ffprobeBin,
              ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate,channels,bits_per_raw_sample:format=duration', '-print_format', 'json', filePath],
              320,
              this.activeProcs
            ),
            new Promise((r) => setTimeout(() => r(null), 320)),
          ]);
          if (probed?.stdout) {
            const parsed = JSON.parse(probed.stdout);
            const aStream = Array.isArray(parsed.streams) ? parsed.streams[0] : null;
            const dRaw = Number(parsed.format?.duration || 0);
            if (!duration && Number.isFinite(dRaw) && dRaw > 0) duration = Math.round(dRaw * 100) / 100;
            if (!sampleRate && aStream?.sample_rate) sampleRate = Number(aStream.sample_rate) || 0;
            if (!channels && aStream?.channels) channels = Number(aStream.channels) || 0;
            if (!bitsPerSample && aStream?.bits_per_raw_sample) bitsPerSample = Number(aStream.bits_per_raw_sample) || 0;
          }
        } catch {}
      }

      const res = {
        ok: true,
        kind: 'audio',
        path: filePath,
        title: path.basename(filePath),
        ext: ext.slice(1),
        sizeBytes: stat.size,
        duration,
        durationText: formatDurationShort(duration),
        sampleRate,
        sampleRateText: formatSampleRateShort(sampleRate),
        channels,
        channelLabel: formatChannelLabel(channels),
        bitsPerSample,
        miniPeaks,
      };
      this.#setMem(memKey, res);
      return res;
    }

    // 3.5 Rich Office / E-Book / Table / Archive / PDF quick snippet preview
    // (Skip optionalMarkdown so .md/.mdx/.markdown retain fast bounded 8KB text hover previews)
    const richDocMeta = getSupportedDocumentMeta(filePath);
    if (richDocMeta && !richDocMeta.optionalMarkdown) {
      const parsed = renderDocument(filePath, { snippetOnly: true });
      if (parsed && parsed.ok) {
        const lines = Array.isArray(parsed.snippetLines) ? parsed.snippetLines.slice(0, 14) : [];
        const snippetText = lines.join('\n').trimEnd();
        const res = {
          ok: true,
          kind: 'document',
          format: parsed.format,
          formatLabel: parsed.formatLabel,
          badge: parsed.badge,
          statsLabel: parsed.meta?.statsLabel || '',
          path: filePath,
          title: path.basename(filePath),
          ext: ext.slice(1),
          sizeBytes: stat.size,
          lines,
          snippetText,
          dataUrl: parsed.previewThumbDataUrl || '',
          truncated: true,
        };
        this.#setMem(memKey, res);
        return res;
      }
    }

    // 4. Text / Markdown / Code: strictly read only first 8192 bytes!
    let sliceBuf = Buffer.alloc(0);
    let fd = null;
    try {
      const readLen = Math.min(stat.size, MAX_TEXT_READ_BYTES);
      if (readLen > 0) {
        sliceBuf = Buffer.alloc(readLen);
        fd = fs.openSync(filePath, 'r');
        const bytesRead = fs.readSync(fd, sliceBuf, 0, readLen, 0);
        if (bytesRead < readLen) sliceBuf = sliceBuf.subarray(0, bytesRead);
      }
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
    }

    const decoded = decodeBuffer(sliceBuf, '', { truncated: stat.size > MAX_TEXT_READ_BYTES });
    if (decoded.isBinary) {
      const res = {
        ok: true,
        kind: 'binary',
        path: filePath,
        title: path.basename(filePath),
        ext: ext.slice(1),
        sizeBytes: stat.size,
      };
      this.#setMem(memKey, res);
      return res;
    }

    const allLines = String(decoded.text || '').split(/\r?\n/);
    const lines = allLines.slice(0, 18);
    const snippetText = lines.join('\n').trimEnd();
    const res = {
      ok: true,
      kind: 'text',
      path: filePath,
      title: path.basename(filePath),
      ext: ext.slice(1),
      isMarkdown: ext === '.md' || ext === '.mdx' || ext === '.markdown',
      encoding: decoded.encoding,
      sizeBytes: stat.size,
      lines,
      snippetText,
      truncated: stat.size > MAX_TEXT_READ_BYTES || allLines.length > 18,
    };
    this.#setMem(memKey, res);
    return res;
  }
}
