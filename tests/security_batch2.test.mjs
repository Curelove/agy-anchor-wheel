import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { clearDocumentCache, getDocumentCacheStats, renderDocument } from '../sidecars/anchor_wheel/backend/document_renderer.mjs';
import {
  FfmpegManager,
  getManagedBinDir,
  resolveFfmpegPlatformSpec,
} from '../sidecars/anchor_wheel/backend/ffmpeg_manager.mjs';
import {
  readCompletedDeckCache,
  renderSlidesWithLocalEngine,
} from '../sidecars/anchor_wheel/backend/local_office_exporter.mjs';
import {
  isBlockedUncPath,
  isHostProtectedWritePath,
  isSensitiveFilePath,
  resolveSafeReadPath,
} from '../sidecars/anchor_wheel/backend/security.mjs';
import { StateStore } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { MANAGED_MANIFEST_FILENAME, VideoService } from '../sidecars/anchor_wheel/backend/video_service.mjs';
import { extractFfmpegWaveformStream } from '../sidecars/anchor_wheel/backend/waveform_service.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import { installPlugin } from '../scripts/install-plugin.mjs';

function makeTinyWavBuffer(durationSec = 0.5) {
  const sampleRate = 16000;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numSamples; i++) {
    buf.writeInt16LE(Math.round(Math.sin(i * 0.1) * 16000), 44 + i * 2);
  }
  return buf;
}

test('Batch 2 [Security]: post-decode UNC/device-namespace blocks, .docker credential block & segment-boundary protection', () => {
  assert.equal(isBlockedUncPath('\\\\evil-host\\share\\a.txt'), true);
  assert.equal(isBlockedUncPath('\\\\.\\PhysicalDrive0'), true);
  assert.equal(isBlockedUncPath('\\\\?\\GLOBALROOT\\Device\\Harddisk0'), true);
  assert.equal(isBlockedUncPath('\\\\?\\UNC\\evil\\share\\a.txt'), true);

  // Encoded UNC passed to resolveSafeReadPath must be rejected AFTER decode before touching filesystem
  assert.equal(resolveSafeReadPath('%5C%5Cevil-host%5Cshare%5Ca.txt').ok, false);
  assert.equal(resolveSafeReadPath('file:////evil-host/share/a.txt').ok, false);

  // Docker config credentials blocked
  assert.equal(isSensitiveFilePath(path.join(os.homedir(), '.docker', 'config.json')), true);

  if (process.platform === 'win32') {
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    assert.equal(isHostProtectedWritePath(path.join(localApp, 'Programs', 'antigravity', 'version.dll')), true);
    // Sibling prefix with different segment name MUST NOT be falsely blocked
    assert.equal(isHostProtectedWritePath(path.join(localApp, 'Programs', 'antigravity-notes', 'readme.md')), false);
  }
});

test('Batch 2 [StateStore]: null-prototype session map prevents __proto__/constructor/toString collisions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b2-state-'));
  try {
    const store = new StateStore(tmpDir);
    assert.equal(Object.getPrototypeOf(store.sessions), null);

    // Dangerous conversation IDs never throw or pollute Object.prototype
    const sProto = store.getSession('__proto__');
    assert.equal(sProto.conversationId, 'default');
    const sCtor = store.getSession('constructor');
    assert.equal(sCtor.conversationId, 'default');
    const sToStr = store.getSession('toString');
    assert.equal(sToStr.conversationId, 'toString');

    const p1 = path.join(tmpDir, 'parent.md');
    const p2 = path.join(tmpDir, 'child.md');
    store.recordLineage('toString', { parentPath: p1, childPath: p2 });
    assert.equal(Object.getPrototypeOf(store.sessions.toString.lineage.parentByKey), null);
    assert.equal(({}).polluted, undefined);

    // Reload from disk retains null prototype cleanly
    const reloaded = new StateStore(tmpDir);
    assert.equal(Object.getPrototypeOf(reloaded.sessions), null);
    assert.equal(Object.keys(reloaded.getSession('toString').lineage.parentByKey).length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 2 [Video & Waveform]: stream mode/ext allowlist, nosniff, SVG attachment, WAV inflight cleanup & non-zero exit rejection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b2-video-'));
  const wsDir = path.join(tmpDir, 'ws');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const wavPath = path.join(wsDir, 'clip.wav');
  const txtPath = path.join(wsDir, 'notes.txt');
  const svgPath = path.join(wsDir, 'icon.svg');
  fs.writeFileSync(wavPath, makeTinyWavBuffer(0.4));
  fs.writeFileSync(txtPath, 'plain text secret', 'utf8');
  fs.writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8');

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
  });

  try {
    const base = `http://127.0.0.1:${inst.port}`;
    const tok = encodeURIComponent(inst.videoService.mediaToken);

    // 1. /api/media/stream rejects non-media extensions with 415
    const badExtRes = await fetch(`${base}/api/media/stream?path=${encodeURIComponent(txtPath)}&token=${tok}`);
    assert.equal(badExtRes.status, 415);

    // 2. /api/media/stream rejects unknown mode with 400
    const badModeRes = await fetch(`${base}/api/media/stream?path=${encodeURIComponent(wavPath)}&mode=evil_mode&token=${tok}`);
    assert.equal(badModeRes.status, 400);

    // 3. Valid media stream emits X-Content-Type-Options: nosniff
    const okStreamRes = await fetch(`${base}/api/media/stream?path=${encodeURIComponent(wavPath)}&mode=direct&token=${tok}`, {
      headers: { Range: 'bytes=0-63' },
    });
    assert.equal(okStreamRes.status, 206);
    assert.equal(okStreamRes.headers.get('x-content-type-options'), 'nosniff');

    // 4. /api/file/raw ALWAYS sets Content-Disposition: attachment on .svg (even without Sec-Fetch-Dest: document)
    const svgRes = await fetch(`${base}/api/file/raw?path=${encodeURIComponent(svgPath)}&token=${tok}`);
    assert.equal(svgRes.status, 200);
    assert.equal(svgRes.headers.get('content-disposition'), 'attachment');
    assert.equal(svgRes.headers.get('x-content-type-options'), 'nosniff');

    // 5. Synchronous WAV fast path MUST NOT leak settled Promise in inflightWaveforms
    const wf = await inst.videoService.getWaveform(wavPath);
    assert.equal(wf.ok, true);
    assert.equal(inst.videoService.inflightWaveforms.size, 0, 'inflightWaveforms must be empty after synchronous WAV fast path');

    // 6. Non-zero FFmpeg exit in extractFfmpegWaveformStream MUST return ok:false instead of caching silent hasAudio:false
    const failRes = await extractFfmpegWaveformStream(process.execPath, txtPath, {
      timeoutMs: 3000,
    });
    // Node.exe invoked with ffmpeg flags exits non-zero with 0 PCM frames
    assert.equal(failRes.ok, false, 'Non-zero decoder exit with 0 frames must fail instead of returning fake silent audio');
  } finally {
    await inst.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 2 [PDF Cache Budget]: large PDF Base64 blobs are never pinned in docRenderCache RAM', () => {
  clearDocumentCache();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b2-pdf-'));
  try {
    const bigPdf = path.join(tmpDir, 'large_manual.pdf');
    // >512 KB PDF so pdfBase64 exceeds cache skip threshold (~680 KB Base64)
    const header = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Pages /Count 3 >> endobj\n', 'latin1');
    const pad = Buffer.alloc(600 * 1024, 0x20);
    const footer = Buffer.from('\n%%EOF\n', 'latin1');
    fs.writeFileSync(bigPdf, Buffer.concat([header, pad, footer]));

    const res = renderDocument(bigPdf);
    assert.equal(res.ok, true);
    assert.equal(res.format, 'pdf');
    assert.ok(res.pdfBase64.length > 512 * 1024);
    assert.equal(getDocumentCacheStats().items, 0, 'Large PDF Base64 blob must NOT be pinned inside docRenderCache');
  } finally {
    clearDocumentCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 2 [FFmpegManager]: post-verify cancellation blocks commit & compressed byte ceiling rejects oversized payloads', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b2-ffmgr-'));
  const spec = resolveFfmpegPlatformSpec();
  const mockBin = Buffer.from('#!/bin/sh\necho "ffmpeg 6.1.1"\n', 'utf8');
  const mockGz = zlib.gzipSync(mockBin);
  const mockGzSha = crypto.createHash('sha256').update(mockGz).digest('hex');
  const bigGz = zlib.gzipSync(crypto.randomBytes(4096));
  const bigGzSha = crypto.createHash('sha256').update(bigGz).digest('hex');
  let serveBig = false;

  const server = http.createServer((req, res) => {
    if (req.url === `/${spec.ffmpegAsset}`) {
      const payload = serveBig ? bigGz : mockGz;
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(payload.length) });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Cancel while verifyBinary is paused -> old run MUST NOT commit binary or manifest!
    let releaseVerify;
    const verifyEntered = new Promise((r) => {
      releaseVerify = r;
    });
    let allowVerifyFinish;
    const verifyGate = new Promise((r) => {
      allowVerifyFinish = r;
    });

    const cancelDir = path.join(tmpDir, 'cancel-race');
    const mgr = new FfmpegManager({
      dataDir: cancelDir,
      baseUrl,
      expectedSha256Map: { [spec.ffmpegAsset]: mockGzSha },
      detectBinaries: () => ({ ffmpegBin: '', ffprobeBin: '', source: 'missing' }),
      verifyBinary: async () => {
        releaseVerify();
        await verifyGate;
        return { ok: true, versionLine: 'ffmpeg 6.1.1' };
      },
    });

    mgr.startDownload();
    await verifyEntered;
    mgr.cancelDownload();
    allowVerifyFinish();
    await mgr.waitForDownload();

    const binDir = getManagedBinDir(cancelDir);
    assert.equal(fs.existsSync(path.join(binDir, spec.ffmpegName)), false, 'Cancelled run must NEVER commit binary after verify');
    assert.equal(fs.existsSync(path.join(binDir, MANAGED_MANIFEST_FILENAME)), false);

    // 2. Oversized compressed input rejected immediately via maxCompressedBytes
    serveBig = true;
    const bigDir = path.join(tmpDir, 'oversize');
    const capMgr = new FfmpegManager({
      dataDir: bigDir,
      baseUrl,
      expectedSha256Map: { [spec.ffmpegAsset]: bigGzSha },
      maxCompressedBytes: 1024,
      detectBinaries: () => ({ ffmpegBin: '', ffprobeBin: '', source: 'missing' }),
    });
    capMgr.startDownload();
    const capSt = await capMgr.waitForDownload();
    assert.match(capSt.error, /上限/);
  } finally {
    await new Promise((r) => server.close(() => r()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 2 [Office Exporter]: rejects half-baked cache without .complete.json and coalesces concurrent exports atomically', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b2-office-'));
  try {
    // 1. Half-baked directory missing .complete.json MUST NOT be treated as valid cache hit
    const partialDir = path.join(tmpDir, 'partial_deck');
    fs.mkdirSync(partialDir, { recursive: true });
    fs.writeFileSync(path.join(partialDir, 'slide_001.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    assert.equal(readCompletedDeckCache(partialDir), null);

    // 2. Two concurrent exports for the same PPTX coalesce into exactly 1 execution & publish atomically
    const fakePptx = path.join(tmpDir, 'deck.pptx');
    fs.writeFileSync(fakePptx, 'PK\x03\x04dummy-pptx', 'latin1');
    const dataDir = path.join(tmpDir, 'data');

    let exportCalls = 0;
    const mockEngine = { available: true, kind: 'libreoffice', label: 'MockOffice', binary: 'mock' };
    const mockExport = async (_src, stageDir) => {
      exportCalls += 1;
      await new Promise((r) => setTimeout(r, 60));
      fs.writeFileSync(path.join(stageDir, 'slide_001.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]));
      fs.writeFileSync(path.join(stageDir, 'slide_002.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 8, 8, 8]));
    };

    const [r1, r2] = await Promise.all([
      renderSlidesWithLocalEngine(fakePptx, { dataDir, _engineOverride: mockEngine, _exportOverride: mockExport }),
      renderSlidesWithLocalEngine(fakePptx, { dataDir, _engineOverride: mockEngine, _exportOverride: mockExport }),
    ]);

    assert.equal(exportCalls, 1, 'Concurrent requests for the same deck must coalesce to 1 export job');
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r1.slides.length, 2);
    assert.equal(r2.slides.length, 2);

    // 3. Subsequent call hits completed cache cleanly without re-running engine
    const r3 = await renderSlidesWithLocalEngine(fakePptx, { dataDir, _engineOverride: mockEngine, _exportOverride: mockExport });
    assert.equal(exportCalls, 1);
    assert.equal(r3.ok, true);
    assert.equal(r3.cached, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 2 [Install Transaction]: transactional staging preserves data/, prunes stale files & rolls back on commit error', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b2-install-'));
  try {
    const repo = path.join(tmpDir, 'repo');
    const target = path.join(tmpDir, 'installed', 'agy-anchor-wheel');
    const backupAuto = path.join(tmpDir, 'backups', 'auto');
    const backupLatest = path.join(tmpDir, 'backups', 'latest');

    // Create minimal valid source repo
    fs.mkdirSync(path.join(repo, 'sidecars', 'anchor_wheel'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'plugin.json'), '{"version":"2.0.0"}\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'package.json'), '{"version":"2.0.0"}\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'sidecars', 'anchor_wheel', 'main.mjs'), '// v2\n', 'utf8');

    // Pre-populate old installed copy with user data/ + stale old file
    fs.mkdirSync(path.join(target, 'sidecars', 'anchor_wheel'), { recursive: true });
    fs.mkdirSync(path.join(target, 'data'), { recursive: true });
    fs.writeFileSync(path.join(target, 'plugin.json'), '{"version":"1.0.0"}\n', 'utf8');
    fs.writeFileSync(path.join(target, 'sidecars', 'anchor_wheel', 'main.mjs'), '// v1\n', 'utf8');
    fs.writeFileSync(path.join(target, 'sidecars', 'anchor_wheel', 'obsolete_v1.mjs'), '// stale\n', 'utf8');
    fs.writeFileSync(path.join(target, 'data', 'settings.json'), '{"theme":"alabaster"}\n', 'utf8');

    // 1. Simulated mid-commit failure -> rolls back cleanly to v1 & preserves user data/!
    assert.throws(
      () => {
        installPlugin({
          repoRoot: repo,
          targetRoot: target,
          backupAutoDir: backupAuto,
          backupLatestDir: backupLatest,
          quiet: true,
          _afterStageHook: ({ targetRoot }) => {
            fs.writeFileSync(path.join(targetRoot, 'plugin.json'), '{"version":"HALF_WRITTEN"}\n', 'utf8');
            throw new Error('simulated disk error mid-commit');
          },
        });
      },
      /simulated disk error mid-commit/
    );
    assert.equal(fs.readFileSync(path.join(target, 'plugin.json'), 'utf8'), '{"version":"1.0.0"}\n');
    assert.equal(fs.readFileSync(path.join(target, 'data', 'settings.json'), 'utf8'), '{"theme":"alabaster"}\n');

    // 2. Normal deploy upgrades to v2, prunes obsolete_v1.mjs, and preserves data/settings.json
    const okRes = installPlugin({
      repoRoot: repo,
      targetRoot: target,
      backupAutoDir: backupAuto,
      backupLatestDir: backupLatest,
      quiet: true,
    });
    assert.equal(okRes.ok, true);
    assert.equal(fs.readFileSync(path.join(target, 'plugin.json'), 'utf8'), '{"version":"2.0.0"}\n');
    assert.equal(fs.existsSync(path.join(target, 'sidecars', 'anchor_wheel', 'obsolete_v1.mjs')), false);
    assert.equal(fs.readFileSync(path.join(target, 'data', 'settings.json'), 'utf8'), '{"theme":"alabaster"}\n');

    // 3. Missing required entry fails pre-flight BEFORE touching target
    fs.unlinkSync(path.join(repo, 'plugin.json'));
    assert.throws(
      () => installPlugin({ repoRoot: repo, targetRoot: target, backupAutoDir: backupAuto, backupLatestDir: backupLatest, quiet: true }),
      /Required release entry missing/
    );
    assert.equal(fs.readFileSync(path.join(target, 'plugin.json'), 'utf8'), '{"version":"2.0.0"}\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
