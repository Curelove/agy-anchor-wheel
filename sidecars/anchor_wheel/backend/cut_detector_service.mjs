import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicMoveFileSync, atomicWriteFileSync } from './atomic_fs.mjs';
import { canonicalKey, normalizeFilePath, resolveSafeReadPath } from './security.mjs';
import {
  VIDEO_EXTENSIONS,
  detectMediaBinaries,
  parseFfmpegStderrProbe,
} from './video_service.mjs';
import { pruneDirectoryLru } from './waveform_service.mjs';

export const CUT_SENSITIVITY_THRESHOLDS = Object.freeze({
  loose: 18,
  standard: 12,
  sensitive: 7,
});

const MAX_CUT_CACHE_FILES = 140;
const MAX_CUT_CACHE_BYTES = 45 * 1024 * 1024;
const MAX_FRAME_CAPTURE_FILES = 60;
const MAX_FRAME_CAPTURE_BYTES = 100 * 1024 * 1024;
const LONG_VIDEO_GUARD_SEC = 600;
const SCDET_TIMEOUT_MS = 45000;
const STRIP_TIMEOUT_MS = 20000;
const EDGE_MARGIN_SEC = 0.05;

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

function sanitizeBasePrefix(filePath, fallback = 'video') {
  const base = path
    .basename(filePath, path.extname(filePath))
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 42);
  return base || fallback;
}

function formatTimestampCompact(date = new Date()) {
  const pad = (v) => String(v).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function normalizeSensitivity(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'loose' || s === 'standard' || s === 'sensitive') return s;
  return 'standard';
}

function resolveThreshold(sensitivity, threshold) {
  const effSensitivity = normalizeSensitivity(sensitivity);
  if (threshold !== null && threshold !== undefined && threshold !== '') {
    const n = Number(threshold);
    if (Number.isFinite(n) && n >= 2 && n <= 60) {
      return { sensitivity: effSensitivity, threshold: Math.round(n * 100) / 100 };
    }
  }
  return { sensitivity: effSensitivity, threshold: CUT_SENSITIVITY_THRESHOLDS[effSensitivity] };
}

/**
 * Parses FFmpeg `scdet` filter stderr output into debounced scene cut entries.
 * Supports real FFmpeg log lines such as:
 *   [scdet @ 0x...] lavfi.scd.score: 30.800, lavfi.scd.time: 1.333333
 */
export function parseScdetStderr(
  stderrText,
  { minIntervalSec = 0.25, durationSec = 0, fps = 30, rangeStartSec = 0 } = {}
) {
  const text = String(stderrText || '');
  if (!text) return [];

  const effMinInterval =
    Number.isFinite(Number(minIntervalSec)) && Number(minIntervalSec) >= 0
      ? Math.min(10, Number(minIntervalSec))
      : 0.25;
  const effDuration = Number.isFinite(Number(durationSec)) && Number(durationSec) > 0 ? Number(durationSec) : 0;
  const effFps = Number.isFinite(Number(fps)) && Number(fps) > 0 && Number(fps) <= 240 ? Number(fps) : 30;
  const effRangeStart =
    Number.isFinite(Number(rangeStartSec)) && Number(rangeStartSec) > 0 ? Number(rangeStartSec) : 0;

  const rawHits = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.includes('lavfi.scd.')) continue;
    const scoreM = /lavfi\.scd\.score:\s*([+-]?\d+(?:\.\d+)?)/i.exec(line);
    const timeM = /lavfi\.scd\.time:\s*([+-]?\d+(?:\.\d+)?)/i.exec(line);
    if (!scoreM || !timeM) continue;
    const rawScore = Number(scoreM[1]);
    const rawTime = Number(timeM[1]);
    if (!Number.isFinite(rawScore) || !Number.isFinite(rawTime) || rawTime < 0) continue;

    const absTime = rawTime + effRangeStart;
    if (absTime <= EDGE_MARGIN_SEC) continue;
    if (effDuration > EDGE_MARGIN_SEC * 2 && absTime >= effDuration - EDGE_MARGIN_SEC) continue;

    rawHits.push({ timeSec: absTime, score: rawScore });
  }

  if (!rawHits.length) return [];

  rawHits.sort((a, b) => a.timeSec - b.timeSec || b.score - a.score);

  const merged = [];
  for (const hit of rawHits) {
    if (!merged.length) {
      merged.push(hit);
      continue;
    }
    const prev = merged[merged.length - 1];
    if (effMinInterval > 0 && hit.timeSec - prev.timeSec < effMinInterval) {
      if (hit.score > prev.score) {
        merged[merged.length - 1] = hit;
      }
    } else {
      merged.push(hit);
    }
  }

  return merged.map((item, idx) => ({
    index: idx,
    timeSec: Math.round(item.timeSec * 1000) / 1000,
    frameNo: Math.max(0, Math.round(item.timeSec * effFps)),
    score: Math.round(item.score * 100) / 100,
  }));
}

export class CutDetectorService {
  constructor(dataDir, { videoService = null, ffmpegBin, ffprobeBin } = {}) {
    this.dataDir = path.resolve(String(dataDir || process.cwd()));
    this.videoService = videoService || null;
    const bins = ffmpegBin === undefined ? detectMediaBinaries({ dataDir: this.dataDir }) : null;
    this.ffmpegBin = ffmpegBin !== undefined ? String(ffmpegBin || '') : bins?.ffmpegBin || '';
    if (ffprobeBin !== undefined) {
      this.ffprobeBin = String(ffprobeBin || '');
    } else if (bins) {
      this.ffprobeBin = bins.ffprobeBin || '';
    } else if (this.ffmpegBin) {
      const exeFfprobe = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
      const sibling = path.join(path.dirname(this.ffmpegBin), exeFfprobe);
      this.ffprobeBin = fs.existsSync(sibling) ? sibling : '';
    } else {
      this.ffprobeBin = '';
    }
    this.cacheDir = path.join(this.dataDir, 'cut_cache');
    this.frameCapturesDir = path.join(this.dataDir, 'frame_captures');
    this.inflightCuts = new Map(); // cacheKey -> Promise
    this.activeByKey = new Map(); // canonicalFileKey -> Set<{ child, cancel }>
    this.activeProcs = new Set();
    this.disposed = false;
  }

  refreshBinaries() {
    const bins = detectMediaBinaries({ dataDir: this.dataDir, force: true });
    this.ffmpegBin = bins.ffmpegBin || '';
    this.ffprobeBin = bins.ffprobeBin || '';
    return bins;
  }

  dispose() {
    this.disposed = true;
    for (const set of this.activeByKey.values()) {
      for (const handle of set) {
        try {
          handle.cancel?.();
        } catch {}
      }
    }
    this.activeByKey.clear();
    for (const child of this.activeProcs) {
      try {
        child.kill();
      } catch {}
    }
    this.activeProcs.clear();
    this.inflightCuts.clear();
  }

  #ensureCacheDir() {
    try {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    } catch {}
  }

  #ensureFrameCapturesDir() {
    try {
      fs.mkdirSync(this.frameCapturesDir, { recursive: true });
    } catch {}
  }

  #pruneCutCacheIfNeeded() {
    pruneDirectoryLru(this.cacheDir, {
      maxFiles: MAX_CUT_CACHE_FILES,
      maxBytes: MAX_CUT_CACHE_BYTES,
      skipSuffixes: ['.tmp', '.tmp.json', '.tmp.jpg'],
    });
  }

  #pruneFrameCapturesIfNeeded() {
    pruneDirectoryLru(this.frameCapturesDir, {
      maxFiles: MAX_FRAME_CAPTURE_FILES,
      maxBytes: MAX_FRAME_CAPTURE_BYTES,
      skipSuffixes: ['.tmp', '.tmp.png', '.tmp.jpg'],
    });
  }

  #runExecFile(bin, args, timeoutMs = 10000, maxBuffer = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      if (this.disposed) {
        reject(new Error('CutDetectorService disposed'));
        return;
      }
      if (!bin) {
        reject(new Error('Media binary unavailable'));
        return;
      }
      const child = execFile(
        bin,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer },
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

  async #probeVideoMeta(filePath, { fpsHint = 0 } = {}) {
    let durationSec = 0;
    let fps = 0;

    if (this.videoService && typeof this.videoService.probeMedia === 'function') {
      try {
        const res = await this.videoService.probeMedia(filePath);
        if (res?.ok && res.probe) {
          const d = Number(res.probe.duration || 0);
          const f = Number(res.probe.fps || 0);
          if (Number.isFinite(d) && d > 0) durationSec = Math.round(d * 1000) / 1000;
          if (Number.isFinite(f) && f > 0 && f <= 240) fps = Math.round(f * 100) / 100;
        }
      } catch {}
    }

    if ((!durationSec || !fps) && this.ffprobeBin && !this.disposed) {
      try {
        const { stdout } = await this.#runExecFile(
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
        );
        const parsed = JSON.parse(stdout || '{}');
        const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
        const vStream =
          streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1) ||
          streams.find((s) => s.codec_type === 'video') ||
          null;
        if (!durationSec) {
          const d = Number(parsed.format?.duration || vStream?.duration || 0);
          if (Number.isFinite(d) && d > 0) durationSec = Math.round(d * 1000) / 1000;
        }
        if (!fps && vStream) {
          const f = parseFrameRate(vStream.avg_frame_rate) || parseFrameRate(vStream.r_frame_rate);
          if (f > 0) fps = f;
        }
      } catch {}
    }

    if ((!durationSec || !fps) && this.ffmpegBin && !this.disposed) {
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
        const fallback = parseFfmpegStderrProbe(stderrOut);
        if (fallback) {
          if (!durationSec && Number(fallback.duration) > 0) {
            durationSec = Math.round(Number(fallback.duration) * 1000) / 1000;
          }
          if (!fps && Number(fallback.fps) > 0 && Number(fallback.fps) <= 240) {
            fps = Math.round(Number(fallback.fps) * 100) / 100;
          }
        }
      } catch {}
    }

    if (!fps) {
      const hintNum = Number(fpsHint);
      if (Number.isFinite(hintNum) && hintNum > 0 && hintNum <= 240) {
        fps = Math.round(hintNum * 100) / 100;
      } else {
        fps = 30;
      }
    }

    return { durationSec, fps };
  }

  #registerActiveHandle(fileKey, handle) {
    let set = this.activeByKey.get(fileKey);
    if (!set) {
      set = new Set();
      this.activeByKey.set(fileKey, set);
    }
    set.add(handle);
  }

  #unregisterActiveHandle(fileKey, handle) {
    const set = this.activeByKey.get(fileKey);
    if (!set) return;
    set.delete(handle);
    if (set.size === 0) this.activeByKey.delete(fileKey);
  }

  cancelCutDetection(rawPath) {
    const norm = normalizeFilePath(rawPath);
    if (!norm) return { ok: true, cancelled: false };
    const candidateKeys = new Set([canonicalKey(norm)]);
    try {
      const safe = resolveSafeReadPath(rawPath);
      if (safe.ok && safe.key) candidateKeys.add(safe.key);
    } catch {}

    let cancelledAny = false;
    for (const k of candidateKeys) {
      const set = this.activeByKey.get(k);
      if (!set || set.size === 0) continue;
      const handles = Array.from(set);
      this.activeByKey.delete(k);
      for (const h of handles) {
        cancelledAny = true;
        try {
          h.cancel();
        } catch {}
      }
    }
    return { ok: true, cancelled: cancelledAny };
  }

  async detectSceneCuts(
    rawPath,
    {
      sensitivity = 'standard',
      threshold = null,
      minIntervalSec = 0.25,
      rangeStartSec = null,
      rangeEndSec = null,
      force = false,
    } = {}
  ) {
    if (this.disposed) {
      return { ok: false, error: 'CutDetectorService disposed' };
    }
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) return { ok: false, error: safe.error };
    const { filePath, key, stat } = safe;
    const ext = path.extname(filePath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) {
      return { ok: false, error: '目标文件不是支持的视频格式' };
    }

    if (!this.ffmpegBin) {
      return {
        ok: false,
        missingFfmpeg: true,
        error: '未检测到本机 FFmpeg，请先安装或在设置中一键下载内置 FFmpeg 后再检测切点',
      };
    }

    // Track pre-spawn cancellation (e.g. cancelled during probeMedia)
    let cancelledEarly = false;
    const preHandle = {
      child: null,
      cancel: () => {
        cancelledEarly = true;
      },
    };
    this.#registerActiveHandle(key, preHandle);

    let durationSec = 0;
    let fps = 30;
    try {
      ({ durationSec, fps } = await this.#probeVideoMeta(filePath));
    } finally {
      this.#unregisterActiveHandle(key, preHandle);
    }
    if (cancelledEarly || this.disposed) {
      return { ok: false, cancelled: true, error: '已取消切点扫描' };
    }

    const hasRangeStart =
      rangeStartSec !== null && rangeStartSec !== undefined && rangeStartSec !== '' && Number.isFinite(Number(rangeStartSec));
    const hasRangeEnd =
      rangeEndSec !== null && rangeEndSec !== undefined && rangeEndSec !== '' && Number.isFinite(Number(rangeEndSec));

    if (!hasRangeStart && !hasRangeEnd && durationSec > LONG_VIDEO_GUARD_SEC && !force) {
      return {
        ok: false,
        confirmLongVideo: true,
        durationSec,
        fps,
        error:
          '当前视频超过 10 分钟，全片逐帧扫描耗时较长；可选择仅扫描当前位置前后 60 秒，或确认全片扫描',
      };
    }

    let effRangeStart = hasRangeStart ? Math.max(0, Math.round(Number(rangeStartSec) * 1000) / 1000) : null;
    let effRangeEnd = hasRangeEnd ? Math.max(0, Math.round(Number(rangeEndSec) * 1000) / 1000) : null;
    if (durationSec > 0) {
      if (effRangeStart !== null) effRangeStart = Math.min(effRangeStart, Math.max(0, durationSec - EDGE_MARGIN_SEC));
      if (effRangeEnd !== null) effRangeEnd = Math.min(effRangeEnd, durationSec);
    }
    if (effRangeStart !== null && effRangeEnd !== null && effRangeEnd <= effRangeStart) {
      return { ok: false, error: '扫描结束时间必须大于开始时间' };
    }
    if (effRangeStart === null && effRangeEnd !== null && effRangeEnd <= 0) {
      return { ok: false, error: '扫描结束时间必须大于 0' };
    }

    const { sensitivity: effSensitivity, threshold: effThreshold } = resolveThreshold(sensitivity, threshold);
    const effMinInterval =
      Number.isFinite(Number(minIntervalSec)) && Number(minIntervalSec) >= 0
        ? Math.round(Math.min(10, Number(minIntervalSec)) * 1000) / 1000
        : 0.25;

    const rangeTag = `${effRangeStart === null ? 'start' : effRangeStart}-${effRangeEnd === null ? 'end' : effRangeEnd}`;
    const cacheKey = crypto
      .createHash('sha1')
      .update(`${key}|${stat.mtimeMs}|${stat.size}|t=${effThreshold}|r=${rangeTag}|m=${effMinInterval}`)
      .digest('hex')
      .slice(0, 24);
    const cachePath = path.join(this.cacheDir, `${cacheKey}_cuts.json`);

    try {
      if (fs.existsSync(cachePath)) {
        const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
        if (cached && cached.ok && Array.isArray(cached.cuts)) {
          return {
            ok: true,
            path: filePath,
            durationSec: Number(cached.durationSec || durationSec || 0),
            fps: Number(cached.fps || fps || 30),
            sensitivity: effSensitivity,
            threshold: effThreshold,
            rangeStartSec: effRangeStart,
            rangeEndSec: effRangeEnd,
            fromCache: true,
            elapsedMs: 0,
            cuts: cached.cuts,
          };
        }
      }
    } catch {}

    if (this.inflightCuts.has(cacheKey)) {
      return this.inflightCuts.get(cacheKey);
    }

    const job = new Promise((resolve) => {
      const startedAt = Date.now();
      const preArgs = effRangeStart !== null && effRangeStart > 0 ? ['-ss', effRangeStart.toFixed(3)] : [];
      const durArgs = [];
      if (effRangeEnd !== null) {
        const span = effRangeEnd - (effRangeStart ?? 0);
        if (span > 0) durArgs.push('-t', span.toFixed(3));
      }

      const args = [
        '-hide_banner',
        '-loglevel',
        'info',
        '-protocol_whitelist',
        'file,pipe',
        ...preArgs,
        '-i',
        filePath,
        ...durArgs,
        '-an',
        '-sn',
        '-dn',
        '-vf',
        `scale=320:-2,scdet=t=${effThreshold}:s=1`,
        '-f',
        'null',
        '-',
      ];

      let child;
      try {
        child = spawn(this.ffmpegBin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        resolve({ ok: false, error: `无法启动 FFmpeg：${String(err?.message || err)}` });
        return;
      }

      this.activeProcs.add(child);

      let settled = false;
      let cancelled = false;
      let lineBuf = '';
      const matchedLines = [];
      let stderrHead = '';
      let stderrTail = '';

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.activeProcs.delete(child);
        this.#unregisterActiveHandle(key, handle);
        resolve(result);
      };

      const handle = {
        child,
        cancel: () => {
          if (settled) return;
          cancelled = true;
          try {
            if (child.exitCode === null && !child.killed) child.kill();
          } catch {}
          finish({ ok: false, cancelled: true, error: '已取消切点扫描' });
        },
      };
      this.#registerActiveHandle(key, handle);

      const timer = setTimeout(() => {
        if (settled) return;
        try {
          if (child.exitCode === null && !child.killed) child.kill();
        } catch {}
        finish({
          ok: false,
          timeout: true,
          error: '切点扫描超时（超过 45 秒），建议缩小扫描范围或仅扫描当前位置前后 60 秒',
        });
      }, SCDET_TIMEOUT_MS);
      timer.unref?.();

      if (child.stdout) {
        child.stdout.on('data', () => {});
        child.stdout.on('error', () => {});
      }

      const consumeLine = (line) => {
        if (line.includes('lavfi.scd.')) {
          matchedLines.push(line);
        }
      };

      if (child.stderr) {
        child.stderr.on('data', (chunk) => {
          const str = chunk.toString('utf8');
          if (stderrHead.length < 4096) {
            stderrHead += str.slice(0, 4096 - stderrHead.length);
          }
          stderrTail = (stderrTail + str).slice(-1024);
          lineBuf += str;
          const parts = lineBuf.split(/\r?\n/);
          lineBuf = parts.pop() || '';
          for (const line of parts) consumeLine(line);
        });
        child.stderr.on('error', () => {});
      }

      child.on('error', (err) => {
        finish({ ok: false, error: `FFmpeg 切点扫描启动失败：${String(err?.message || err)}` });
      });

      child.on('close', (code, signal) => {
        if (settled) return;
        if (cancelled) {
          finish({ ok: false, cancelled: true, error: '已取消切点扫描' });
          return;
        }
        if (lineBuf) {
          consumeLine(lineBuf);
          lineBuf = '';
        }
        if (code !== 0 || signal) {
          finish({
            ok: false,
            error: `FFmpeg 切点扫描失败（${signal ? `信号 ${signal}` : `退出码 ${code}`}）：${stderrTail.trim().slice(-240) || 'scdet error'}`,
          });
          return;
        }

        let finalDuration = durationSec;
        let finalFps = fps;
        if (!finalDuration && stderrHead) {
          const probed = parseFfmpegStderrProbe(stderrHead);
          if (probed) {
            if (probed.duration > 0) finalDuration = probed.duration;
            if (probed.fps > 0 && finalFps === 30) finalFps = probed.fps;
          }
        }

        const cuts = parseScdetStderr(matchedLines.join('\n'), {
          minIntervalSec: effMinInterval,
          durationSec: finalDuration,
          fps: finalFps,
          rangeStartSec: effRangeStart ?? 0,
        });

        const payload = {
          ok: true,
          path: filePath,
          durationSec: finalDuration,
          fps: finalFps,
          sensitivity: effSensitivity,
          threshold: effThreshold,
          rangeStartSec: effRangeStart,
          rangeEndSec: effRangeEnd,
          fromCache: false,
          elapsedMs: Math.max(0, Date.now() - startedAt),
          cuts,
        };

        try {
          this.#ensureCacheDir();
          atomicWriteFileSync(cachePath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
          this.#pruneCutCacheIfNeeded();
        } catch {}

        finish(payload);
      });
    }).finally(() => {
      if (this.inflightCuts.get(cacheKey) === job) {
        this.inflightCuts.delete(cacheKey);
      }
    });

    this.inflightCuts.set(cacheKey, job);
    return job;
  }

  async extractCutFrameStrip(
    rawPath,
    { centerTimeSec = 0, radius = 3, fpsHint = 0, thumbWidth = 220, saveComposite = false } = {}
  ) {
    if (this.disposed) {
      return { ok: false, error: 'CutDetectorService disposed' };
    }
    const safe = resolveSafeReadPath(rawPath);
    if (!safe.ok) return { ok: false, error: safe.error };
    const { filePath, key, stat } = safe;
    const ext = path.extname(filePath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) {
      return { ok: false, error: '目标文件不是支持的视频格式' };
    }

    if (!this.ffmpegBin) {
      return {
        ok: false,
        missingFfmpeg: true,
        error: '未检测到本机 FFmpeg，请先安装或在设置中一键下载内置 FFmpeg 后再抽取相邻帧',
      };
    }

    const effRadius = Math.max(1, Math.min(4, Math.round(Number(radius) || 3)));
    const effWidth = Math.max(120, Math.min(320, Math.round(Number(thumbWidth) || 220)));

    const { durationSec, fps } = await this.#probeVideoMeta(filePath, { fpsHint });
    const rawCenter = Number.isFinite(Number(centerTimeSec)) ? Math.max(0, Number(centerTimeSec)) : 0;
    const clampedCenter =
      durationSec > 0 ? Math.min(rawCenter, Math.max(0, durationSec - 1 / fps)) : rawCenter;
    const centerFrameNo = Math.max(0, Math.round(clampedCenter * fps));
    const startFrame = Math.max(0, centerFrameNo - effRadius);
    const maxDesiredEndFrame = centerFrameNo + effRadius;
    let count = maxDesiredEndFrame - startFrame + 1;
    if (durationSec > 0) {
      const estTotalFrames = Math.max(1, Math.floor(durationSec * fps));
      const clampedEndFrame = Math.min(maxDesiredEndFrame, Math.max(startFrame, estTotalFrames - 1));
      count = Math.max(1, Math.min(2 * effRadius + 1, clampedEndFrame - startFrame + 1));
    }

    const fileHash = crypto
      .createHash('sha1')
      .update(`${key}|${stat.mtimeMs}|${stat.size}`)
      .digest('hex')
      .slice(0, 20);
    const stripCachePath = path.join(
      this.cacheDir,
      `${fileHash}_strip_f${centerFrameNo}_r${effRadius}_w${effWidth}.json`
    );

    if (!saveComposite) {
      try {
        if (fs.existsSync(stripCachePath)) {
          const cached = JSON.parse(fs.readFileSync(stripCachePath, 'utf8'));
          if (cached && cached.ok && Array.isArray(cached.frames) && cached.frames.length > 0) {
            return {
              ok: true,
              path: filePath,
              centerTimeSec: Math.round(clampedCenter * 1000) / 1000,
              centerFrameNo,
              fps,
              radius: effRadius,
              fromCache: true,
              frames: cached.frames,
              compositePath: '',
            };
          }
        }
      } catch {}
    }

    this.#ensureCacheDir();
    const tmpDir = path.join(this.cacheDir, `_strip_${process.pid}_${crypto.randomBytes(4).toString('hex')}`);
    fs.mkdirSync(tmpDir, { recursive: true });

    try {
      const startSec = startFrame / fps;
      const coarseSec = Math.max(0, startSec - 1.0);
      const fineSec = Math.max(0, startSec - coarseSec);
      const outPattern = path.join(tmpDir, 'f_%02d.jpg');
      const vfScale = `scale=${effWidth}:-2:force_original_aspect_ratio=decrease`;

      const twoStageArgs = [
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'file,pipe',
        ...(coarseSec > 0 ? ['-ss', coarseSec.toFixed(3)] : []),
        '-i',
        filePath,
        ...(fineSec > 0.0005 ? ['-ss', fineSec.toFixed(3)] : []),
        '-frames:v',
        String(count),
        '-vf',
        vfScale,
        '-q:v',
        '4',
        '-y',
        outPattern,
      ];

      await this.#runExecFile(this.ffmpegBin, twoStageArgs, STRIP_TIMEOUT_MS, 512 * 1024);

      let frameFiles = fs
        .readdirSync(tmpDir)
        .filter((name) => /^f_\d+\.jpg$/i.test(name))
        .sort();

      // Fallback to single-stage accurate seek if container quirks yielded 0 frames on two-stage seek
      if (!frameFiles.length) {
        const fallbackArgs = [
          '-hide_banner',
          '-loglevel',
          'error',
          '-protocol_whitelist',
          'file,pipe',
          '-i',
          filePath,
          ...(startSec > 0 ? ['-ss', startSec.toFixed(3)] : []),
          '-frames:v',
          String(count),
          '-vf',
          vfScale,
          '-q:v',
          '4',
          '-y',
          outPattern,
        ];
        await this.#runExecFile(this.ffmpegBin, fallbackArgs, STRIP_TIMEOUT_MS, 512 * 1024);
        frameFiles = fs
          .readdirSync(tmpDir)
          .filter((name) => /^f_\d+\.jpg$/i.test(name))
          .sort();
      }

      if (!frameFiles.length) {
        return { ok: false, error: '未能从视频抽取到相邻帧' };
      }

      const frames = [];
      for (let i = 0; i < frameFiles.length; i++) {
        const fp = path.join(tmpDir, frameFiles[i]);
        const buf = fs.readFileSync(fp);
        const dims = readJpegDimensions(buf);
        const frameNo = startFrame + i;
        frames.push({
          offset: frameNo - centerFrameNo,
          timeSec: Math.round((frameNo / fps) * 1000) / 1000,
          frameNo,
          width: dims.width,
          height: dims.height,
          dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
        });
      }

      let compositePath = '';
      if (saveComposite && frames.length > 0) {
        this.#ensureFrameCapturesDir();
        const prefix = sanitizeBasePrefix(filePath, 'cut');
        const ts = formatTimestampCompact();
        const rand = crypto.randomBytes(2).toString('hex');
        const compFileName = `${prefix}_cut_f${centerFrameNo}_${ts}_${rand}.jpg`;
        const compTarget = path.join(this.frameCapturesDir, compFileName);
        const compTmp = path.join(
          this.frameCapturesDir,
          `${compFileName}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp.jpg`
        );
        try {
          await this.#runExecFile(
            this.ffmpegBin,
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-protocol_whitelist',
              'file,pipe',
              '-i',
              outPattern,
              '-vf',
              `tile=${frames.length}x1`,
              '-frames:v',
              '1',
              '-q:v',
              '3',
              '-y',
              compTmp,
            ],
            12000,
            512 * 1024
          );
          if (fs.existsSync(compTmp) && fs.statSync(compTmp).size > 100) {
            atomicMoveFileSync(compTmp, compTarget);
            compositePath = compTarget;
            this.#pruneFrameCapturesIfNeeded();
          }
        } catch (err) {
          try {
            if (fs.existsSync(compTmp)) fs.unlinkSync(compTmp);
          } catch {}
          throw err;
        }
      }

      const resultPayload = {
        ok: true,
        path: filePath,
        centerTimeSec: Math.round(clampedCenter * 1000) / 1000,
        centerFrameNo,
        fps,
        radius: effRadius,
        fromCache: false,
        frames,
        compositePath,
      };

      try {
        const cachePayload = {
          ok: true,
          path: filePath,
          centerTimeSec: resultPayload.centerTimeSec,
          centerFrameNo,
          fps,
          radius: effRadius,
          frames,
        };
        atomicWriteFileSync(stripCachePath, JSON.stringify(cachePayload), { encoding: 'utf8', mode: 0o600 });
        this.#pruneCutCacheIfNeeded();
      } catch {}

      return resultPayload;
    } catch (err) {
      return { ok: false, error: `切点抽帧失败：${String(err?.message || err)}` };
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }
}
