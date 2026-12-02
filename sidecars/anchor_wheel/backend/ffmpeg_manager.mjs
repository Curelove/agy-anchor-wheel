import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { atomicMoveFileSync, atomicWriteFileSync } from './atomic_fs.mjs';
import { MANAGED_MANIFEST_FILENAME, detectMediaBinaries, formatBytesShort } from './video_service.mjs';

export const DEFAULT_FFMPEG_RELEASE_BASE =
  'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';

export const MAX_COMPRESSED_ARCHIVE_BYTES = 120 * 1024 * 1024; // 120 MiB compressed archive ceiling
export const MAX_DECOMPRESSED_BIN_BYTES = 220 * 1024 * 1024; // 220 MiB gzip bomb ceiling
export const DOWNLOAD_STALL_TIMEOUT_MS = 45 * 1000;
export const DOWNLOAD_TOTAL_TIMEOUT_MS = 10 * 60 * 1000;

// Pinned SHA-256 digests of the compressed `.gz` release assets from eugeneware/ffmpeg-static@b6.1.1.
// Downloaded archives MUST match these digests before chmod, execution, or installation.
export const PINNED_FFMPEG_GZ_SHA256 = Object.freeze({
  'ffmpeg-win32-x64.gz': '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
  'ffprobe-win32-x64.gz': 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d',
  'ffmpeg-darwin-arm64.gz': '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa',
  'ffprobe-darwin-arm64.gz': 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be',
  'ffmpeg-darwin-x64.gz': '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
  'ffprobe-darwin-x64.gz': 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186',
  'ffmpeg-linux-x64.gz': 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa',
  'ffprobe-linux-x64.gz': '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067',
  'ffmpeg-linux-arm64.gz': '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0',
  'ffprobe-linux-arm64.gz': '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8',
});

function isLoopbackUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    const h = u.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
  } catch {
    return false;
  }
}

function isAllowedDownloadUrl(rawUrl, { allowLoopbackHttp = false } = {}) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol === 'https:') return true;
    if (allowLoopbackHttp && u.protocol === 'http:' && isLoopbackUrl(rawUrl)) return true;
    return false;
  } catch {
    return false;
  }
}

function timingSafeHexEqual(a, b) {
  const sA = String(a || '').trim().toLowerCase();
  const sB = String(b || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sA) || !/^[0-9a-f]{64}$/.test(sB)) return false;
  return crypto.timingSafeEqual(Buffer.from(sA, 'hex'), Buffer.from(sB, 'hex'));
}

export function getManagedBinDir(dataDir) {
  return path.join(String(dataDir || process.cwd()), 'bin');
}

export function resolveFfmpegPlatformSpec(platform = process.platform, arch = process.arch) {
  const plat = String(platform || process.platform).toLowerCase();
  const cpu = String(arch || process.arch).toLowerCase();

  if (plat === 'win32') {
    const targetArch = cpu === 'arm64' || cpu === 'x64' ? 'x64' : '';
    if (!targetArch) {
      return { supported: false, platformKey: `${plat}-${cpu}`, reason: `暂不支持 ${plat}/${cpu} 架构` };
    }
    return {
      supported: true,
      platformKey: `win32-${targetArch}`,
      isWin: true,
      ffmpegAsset: `ffmpeg-win32-${targetArch}.gz`,
      ffprobeAsset: `ffprobe-win32-${targetArch}.gz`,
      ffmpegName: 'ffmpeg.exe',
      ffprobeName: 'ffprobe.exe',
    };
  }

  if (plat === 'darwin' && (cpu === 'arm64' || cpu === 'x64')) {
    return {
      supported: true,
      platformKey: `darwin-${cpu}`,
      isWin: false,
      ffmpegAsset: `ffmpeg-darwin-${cpu}.gz`,
      ffprobeAsset: `ffprobe-darwin-${cpu}.gz`,
      ffmpegName: 'ffmpeg',
      ffprobeName: 'ffprobe',
    };
  }

  if (plat === 'linux' && (cpu === 'x64' || cpu === 'arm64')) {
    return {
      supported: true,
      platformKey: `linux-${cpu}`,
      isWin: false,
      ffmpegAsset: `ffmpeg-linux-${cpu}.gz`,
      ffprobeAsset: `ffprobe-linux-${cpu}.gz`,
      ffmpegName: 'ffmpeg',
      ffprobeName: 'ffprobe',
    };
  }

  return {
    supported: false,
    platformKey: `${plat}-${cpu}`,
    reason: `暂不支持当前系统架构（${plat}/${cpu}），请通过系统包管理器安装 ffmpeg`,
  };
}

function defaultVerifyBinary(binPath, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFile(
      binPath,
      ['-version'],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, error: String(stderr || err.message || 'binary verification failed').slice(0, 200) });
        } else {
          const firstLine = String(stdout || '').split(/\r?\n/)[0]?.trim() || '';
          resolve({ ok: true, versionLine: firstLine });
        }
      }
    );
  });
}

function measureManagedBytes(binDir, spec) {
  if (!binDir || !spec?.ffmpegName) return 0;
  let total = 0;
  for (const name of [spec.ffmpegName, spec.ffprobeName].filter(Boolean)) {
    try {
      const st = fs.statSync(path.join(binDir, name));
      if (st.isFile()) total += st.size;
    } catch {}
  }
  return total;
}

function atomicMoveFile(srcPath, dstPath) {
  atomicMoveFileSync(srcPath, dstPath);
}

export class FfmpegManager {
  constructor({
    dataDir,
    baseUrl = DEFAULT_FFMPEG_RELEASE_BASE,
    platform = process.platform,
    arch = process.arch,
    detectBinaries = detectMediaBinaries,
    verifyBinary = defaultVerifyBinary,
    expectedSha256Map = PINNED_FFMPEG_GZ_SHA256,
    maxCompressedBytes = MAX_COMPRESSED_ARCHIVE_BYTES,
    maxDecompressedBytes = MAX_DECOMPRESSED_BIN_BYTES,
    stallTimeoutMs = DOWNLOAD_STALL_TIMEOUT_MS,
    totalTimeoutMs = DOWNLOAD_TOTAL_TIMEOUT_MS,
    fetchImpl = null,
    onChanged = null,
  } = {}) {
    this.dataDir = String(dataDir || process.cwd());
    this.binDir = getManagedBinDir(this.dataDir);
    this.baseUrl = String(baseUrl || DEFAULT_FFMPEG_RELEASE_BASE).replace(/\/+$/, '');
    this._allowLoopbackHttp = isLoopbackUrl(this.baseUrl);
    this.platform = platform;
    this.arch = arch;
    this.spec = resolveFfmpegPlatformSpec(platform, arch);
    this._detectBinaries = typeof detectBinaries === 'function' ? detectBinaries : detectMediaBinaries;
    this._verifyBinary = typeof verifyBinary === 'function' ? verifyBinary : defaultVerifyBinary;
    this._expectedSha256Map =
      expectedSha256Map && typeof expectedSha256Map === 'object' ? expectedSha256Map : PINNED_FFMPEG_GZ_SHA256;
    this._maxCompressedBytes = Math.max(1024, Number(maxCompressedBytes) || MAX_COMPRESSED_ARCHIVE_BYTES);
    this._maxDecompressedBytes = Math.max(1024, Number(maxDecompressedBytes) || MAX_DECOMPRESSED_BIN_BYTES);
    this._stallTimeoutMs = Math.max(500, Number(stallTimeoutMs) || DOWNLOAD_STALL_TIMEOUT_MS);
    this._totalTimeoutMs = Math.max(1000, Number(totalTimeoutMs) || DOWNLOAD_TOTAL_TIMEOUT_MS);
    this._fetch = typeof fetchImpl === 'function' ? fetchImpl : (...args) => fetch(...args);
    this._onChanged = typeof onChanged === 'function' ? onChanged : null;

    this.downloading = false;
    this.step = '';
    this.percent = 0;
    this.downloadedBytes = 0;
    this.totalBytes = 0;
    this.error = '';
    this._abortCtrl = null;
    this._activePromise = null;
    this._runSeq = 0;
    this._activeRunId = 0;
    this._tmpFiles = new Set();
  }

  _notifyChanged() {
    if (!this._onChanged) return;
    try {
      this._onChanged(this.getStatus({ force: true }));
    } catch {}
  }

  _cleanupTempFiles() {
    for (const p of this._tmpFiles) {
      try {
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
    this._tmpFiles.clear();
  }

  getStatus({ force = false } = {}) {
    const bins = this._detectBinaries({ dataDir: this.dataDir, force });
    const source = bins?.source || (bins?.ffmpegBin ? 'system' : 'missing');
    const available = Boolean(bins?.ffmpegBin);
    const managedBytes = measureManagedBytes(this.binDir, this.spec);
    return {
      ok: true,
      available,
      source, // 'system' | 'managed' | 'missing'
      ffmpegPath: bins?.ffmpegBin || '',
      ffprobePath: bins?.ffprobeBin || '',
      managedDir: this.binDir,
      managedBytes,
      managedSizeText: managedBytes > 0 ? formatBytesShort(managedBytes) : '',
      platformKey: this.spec.platformKey,
      supported: Boolean(this.spec.supported),
      unsupportedReason: this.spec.reason || '',
      downloading: this.downloading,
      step: this.step,
      percent: this.percent,
      downloadedBytes: this.downloadedBytes,
      totalBytes: this.totalBytes,
      error: this.error,
    };
  }

  _recordVerifiedManifestEntry(destName, meta) {
    const manifestPath = path.join(this.binDir, MANAGED_MANIFEST_FILENAME);
    let existing = { version: 1, releaseBase: this.baseUrl, files: {} };
    try {
      if (fs.existsSync(manifestPath)) {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (parsed && parsed.version === 1 && parsed.files && typeof parsed.files === 'object') {
          existing = { version: 1, releaseBase: this.baseUrl, files: { ...parsed.files } };
        }
      }
    } catch {}
    existing.files[destName] = {
      assetName: meta.assetName,
      gzSha256: meta.gzSha256,
      binSha256: meta.binSha256,
      size: meta.size,
      installedAt: Date.now(),
    };
    atomicWriteFileSync(manifestPath, JSON.stringify(existing, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  }

  async _downloadAndInstallSingle({ assetName, destName, optional = false, progressBase = 0, progressSpan = 100, signal, runId, runTmpFiles }) {
    const isStale = () => Boolean(signal?.aborted || (runId && this._activeRunId !== runId));
    const assertActive = () => {
      if (isStale()) {
        const e = new Error('Download cancelled');
        e.name = 'AbortError';
        throw e;
      }
    };

    const expectedGzSha256 = Object.prototype.hasOwnProperty.call(this._expectedSha256Map, assetName)
      ? String(this._expectedSha256Map[assetName] || '').trim().toLowerCase()
      : '';
    if (!/^[0-9a-f]{64}$/.test(expectedGzSha256)) {
      if (optional) return { ok: true, skipped: true };
      throw new Error(`缺少受信任的 SHA-256 校验指纹，已拒绝下载未签名组件：${assetName}`);
    }

    const initialUrl = `${this.baseUrl}/${encodeURIComponent(assetName)}`;
    if (!isAllowedDownloadUrl(initialUrl, { allowLoopbackHttp: this._allowLoopbackHttp })) {
      throw new Error(`拒绝使用非 HTTPS 下载源：${initialUrl}`);
    }

    const innerAbort = new AbortController();
    const onOuterAbort = () => innerAbort.abort(new Error('Download cancelled'));
    if (signal) {
      if (signal.aborted) onOuterAbort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }

    let stallTimer = null;
    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        innerAbort.abort(new Error(`下载超时无进展：${assetName}`));
      }, this._stallTimeoutMs);
      stallTimer.unref?.();
    };
    const totalTimer = setTimeout(() => {
      innerAbort.abort(new Error(`下载总耗时超出限制：${assetName}`));
    }, this._totalTimeoutMs);
    totalTimer.unref?.();
    resetStallTimer();

    let tmpPath = '';
    try {
      // Manual hop-by-hop redirect loop so EVERY hop enforces HTTPS/allowlist before sending requests
      const MAX_REDIRECT_HOPS = 5;
      let curUrl = initialUrl;
      let res = null;
      for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
        resetStallTimer();
        res = await this._fetch(curUrl, {
          method: 'GET',
          redirect: 'manual',
          signal: innerAbort.signal,
          headers: {
            'User-Agent': 'agy-anchor-wheel/ffmpeg-manager',
            Accept: 'application/octet-stream, */*',
          },
        });
        const status = Number(res?.status || 0);
        const loc = res?.headers?.get?.('location') || '';
        if ([301, 302, 303, 307, 308].includes(status) && loc) {
          try { await res.body?.cancel?.(); } catch {}
          if (hop === MAX_REDIRECT_HOPS) {
            throw new Error(`下载重定向次数过多：${assetName}`);
          }
          const nextUrl = new URL(loc, curUrl).toString();
          if (!isAllowedDownloadUrl(nextUrl, { allowLoopbackHttp: this._allowLoopbackHttp })) {
            throw new Error(`下载重定向到了不安全的非 HTTPS 地址：${nextUrl}`);
          }
          curUrl = nextUrl;
          continue;
        }
        break;
      }
      if (res?.url && !isAllowedDownloadUrl(res.url, { allowLoopbackHttp: this._allowLoopbackHttp })) {
        try { await res.body?.cancel?.(); } catch {}
        throw new Error(`下载重定向到了不安全的非 HTTPS 地址：${res.url}`);
      }
      if (!res?.ok) {
        try { await res?.body?.cancel?.(); } catch {}
        if (optional && (res?.status === 404 || res?.status === 403)) {
          return { ok: true, skipped: true };
        }
        throw new Error(`下载失败（HTTP ${res?.status || 0}）：${assetName}`);
      }
      if (!res.body) {
        throw new Error(`下载响应体为空：${assetName}`);
      }

      const contentLen = Number(res.headers?.get?.('content-length') || 0);
      if (contentLen > this._maxCompressedBytes) {
        try { await res.body?.cancel?.(); } catch {}
        throw new Error(`下载压缩包声明体积超出安全上限（${formatBytesShort(this._maxCompressedBytes)}）：${assetName}`);
      }

      fs.mkdirSync(this.binDir, { recursive: true });
      const rand = crypto.randomBytes(6).toString('hex');
      tmpPath = path.join(this.binDir, `${destName}.${process.pid}.${rand}.tmp`);
      runTmpFiles?.add(tmpPath);
      this._tmpFiles.add(tmpPath);

      if (contentLen > 0 && !isStale()) {
        this.totalBytes = contentLen;
      }
      let received = 0;
      let decompressedBytes = 0;
      const gzHasher = crypto.createHash('sha256');
      const rawHasher = crypto.createHash('sha256');

      const maxCompressed = this._maxCompressedBytes;
      const maxBytes = this._maxDecompressedBytes;

      const progressMeter = new Transform({
        transform: (chunk, _enc, cb) => {
          resetStallTimer();
          received += chunk.length;
          if (received > maxCompressed) {
            cb(new Error(`下载压缩流体积超出安全上限（${formatBytesShort(maxCompressed)}）：${assetName}`));
            return;
          }
          gzHasher.update(chunk);
          if (!isStale()) {
            this.downloadedBytes = received;
            if (this.totalBytes > 0) {
              const frac = Math.min(1, received / this.totalBytes);
              this.percent = Math.min(99, Math.round(progressBase + frac * (progressSpan * 0.88)));
            }
          }
          cb(null, chunk);
        },
      });

      const rawVerifyMeter = new Transform({
        transform: (chunk, _enc, cb) => {
          decompressedBytes += chunk.length;
          if (decompressedBytes > maxBytes) {
            cb(new Error(`解压后的组件体积超出安全上限（${formatBytesShort(maxBytes)}）：${destName}`));
            return;
          }
          rawHasher.update(chunk);
          cb(null, chunk);
        },
      });

      const webReadable = typeof res.body.getReader === 'function' ? Readable.fromWeb(res.body) : res.body;
      const gunzip = zlib.createGunzip();
      const outStream = fs.createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 });
      await pipeline(webReadable, progressMeter, gunzip, rawVerifyMeter, outStream, { signal: innerAbort.signal });

      assertActive();

      const actualGzSha256 = gzHasher.digest('hex');
      const actualRawSha256 = rawHasher.digest('hex');

      // Cryptographic integrity check MUST pass BEFORE chmod or executing the binary!
      if (!timingSafeHexEqual(actualGzSha256, expectedGzSha256)) {
        if (optional) {
          try { fs.unlinkSync(tmpPath); } catch {}
          runTmpFiles?.delete(tmpPath);
          this._tmpFiles.delete(tmpPath);
          return { ok: true, skipped: true };
        }
        throw new Error(`组件 SHA-256 完整性校验失败（已拦截未验证执行）：${assetName}`);
      }

      const st = fs.statSync(tmpPath);
      if (!st.isFile() || st.size < 16) {
        throw new Error(`解压后的组件文件异常：${destName}`);
      }

      if (!this.spec.isWin) {
        try { fs.chmodSync(tmpPath, 0o755); } catch {}
      }

      if (!isStale()) {
        this.step = `正在校验 ${destName}...`;
        this.percent = Math.min(99, Math.round(progressBase + progressSpan * 0.94));
      }
      const check = await this._verifyBinary(tmpPath);
      // Re-verify runId & cancellation AFTER async binary verification before committing to binDir!
      assertActive();
      if (!check?.ok) {
        if (optional) {
          try { fs.unlinkSync(tmpPath); } catch {}
          runTmpFiles?.delete(tmpPath);
          this._tmpFiles.delete(tmpPath);
          return { ok: true, skipped: true };
        }
        throw new Error(`组件校验失败（${destName}）：${check?.error || '无法执行'}`);
      }

      const finalPath = path.join(this.binDir, destName);
      atomicMoveFile(tmpPath, finalPath);
      runTmpFiles?.delete(tmpPath);
      this._tmpFiles.delete(tmpPath);
      if (!this.spec.isWin) {
        try { fs.chmodSync(finalPath, 0o755); } catch {}
      }
      this._recordVerifiedManifestEntry(destName, {
        assetName,
        gzSha256: actualGzSha256,
        binSha256: actualRawSha256,
        size: st.size,
      });
      return { ok: true, path: finalPath, sha256: actualRawSha256 };
    } catch (err) {
      if (tmpPath) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {}
        runTmpFiles?.delete(tmpPath);
        this._tmpFiles.delete(tmpPath);
      }
      throw err;
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      clearTimeout(totalTimer);
      if (signal) {
        try { signal.removeEventListener('abort', onOuterAbort); } catch {}
      }
    }
  }

  startDownload() {
    if (this.downloading) {
      return { ok: true, started: false, alreadyDownloading: true, status: this.getStatus() };
    }
    const cur = this.getStatus({ force: true });
    if (cur.source === 'system') {
      return { ok: true, started: false, alreadyAvailable: true, status: cur };
    }
    if (!this.spec.supported) {
      this.error = this.spec.reason || '当前平台暂不支持自动下载';
      return { ok: false, error: this.error, status: this.getStatus() };
    }

    const runId = ++this._runSeq;
    this._activeRunId = runId;
    this.downloading = true;
    this.step = '正在连接下载源...';
    this.percent = 1;
    this.downloadedBytes = 0;
    this.totalBytes = 0;
    this.error = '';
    const ctrl = new AbortController();
    this._abortCtrl = ctrl;
    const runTmpFiles = new Set();

    const cleanupRunTmp = () => {
      for (const p of runTmpFiles) {
        try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
        this._tmpFiles.delete(p);
      }
      runTmpFiles.clear();
    };

    const runPromise = (async () => {
      try {
        if (this._activeRunId === runId) this.step = '正在下载 FFmpeg 主组件...';
        await this._downloadAndInstallSingle({
          assetName: this.spec.ffmpegAsset,
          destName: this.spec.ffmpegName,
          optional: false,
          progressBase: 2,
          progressSpan: 86,
          signal: ctrl.signal,
          runId,
          runTmpFiles,
        });

        if (this._activeRunId !== runId || ctrl.signal.aborted) return;

        this.step = '正在获取配套探测组件（可选）...';
        this.percent = 90;
        this.downloadedBytes = 0;
        this.totalBytes = 0;
        try {
          await this._downloadAndInstallSingle({
            assetName: this.spec.ffprobeAsset,
            destName: this.spec.ffprobeName,
            optional: true,
            progressBase: 90,
            progressSpan: 9,
            signal: ctrl.signal,
            runId,
            runTmpFiles,
          });
        } catch (probeErr) {
          if (ctrl.signal.aborted || this._activeRunId !== runId) throw probeErr;
          // ffprobe is optional; VideoService falls back cleanly to ffmpeg stderr probing
        }

        if (this._activeRunId !== runId || ctrl.signal.aborted) return;
        this.downloading = false;
        this.step = '安装完成';
        this.percent = 100;
        this.error = '';
        if (this._abortCtrl === ctrl) this._abortCtrl = null;
        this._notifyChanged();
      } catch (err) {
        cleanupRunTmp();
        if (this._activeRunId !== runId) {
          // Superseded by cancelDownload(), removeManaged(), or a newer startDownload()
          return;
        }
        const aborted = Boolean(ctrl.signal.aborted || err?.name === 'AbortError');
        this.downloading = false;
        if (this._abortCtrl === ctrl) this._abortCtrl = null;
        if (aborted) {
          this.step = '已取消下载';
          this.percent = 0;
          this.error = '';
        } else {
          this.step = '';
          this.percent = 0;
          this.error = String(err?.message || err || '下载 FFmpeg 失败');
        }
        this._notifyChanged();
      } finally {
        cleanupRunTmp();
        if (this._activePromise === runPromise) {
          this._activePromise = null;
        }
      }
    })();

    this._activePromise = runPromise;
    return { ok: true, started: true, status: this.getStatus() };
  }

  async waitForDownload() {
    if (this._activePromise) {
      await this._activePromise;
    }
    return this.getStatus({ force: true });
  }

  cancelDownload() {
    this._activeRunId = ++this._runSeq;
    if (this._abortCtrl) {
      try {
        this._abortCtrl.abort();
      } catch {}
      this._abortCtrl = null;
    }
    this.downloading = false;
    this.step = '已取消下载';
    this.percent = 0;
    this.error = '';
    this._cleanupTempFiles();
    const status = this.getStatus({ force: true });
    this._notifyChanged();
    return { ok: true, cancelled: true, status };
  }

  removeManaged() {
    this._activeRunId = ++this._runSeq;
    if (this._abortCtrl) {
      try {
        this._abortCtrl.abort();
      } catch {}
      this._abortCtrl = null;
    }
    this.downloading = false;
    this.step = '';
    this.percent = 0;
    this.downloadedBytes = 0;
    this.totalBytes = 0;
    this.error = '';
    this._cleanupTempFiles();

    let removedCount = 0;
    try {
      if (fs.existsSync(this.binDir)) {
        for (const name of fs.readdirSync(this.binDir)) {
          if (
            /^(?:ffmpeg|ffprobe)(?:\.exe)?(?:\..*\.tmp)?$/i.test(name) ||
            name === MANAGED_MANIFEST_FILENAME
          ) {
            try {
              fs.unlinkSync(path.join(this.binDir, name));
              removedCount++;
            } catch {}
          }
        }
        const remaining = fs.readdirSync(this.binDir);
        if (remaining.length === 0) {
          try { fs.rmdirSync(this.binDir); } catch {}
        }
      }
    } catch {}

    const status = this.getStatus({ force: true });
    this._notifyChanged();
    return { ok: true, removedCount, status };
  }

  dispose() {
    this._activeRunId = ++this._runSeq;
    if (this._abortCtrl) {
      try { this._abortCtrl.abort(); } catch {}
      this._abortCtrl = null;
    }
    this._cleanupTempFiles();
  }
}
