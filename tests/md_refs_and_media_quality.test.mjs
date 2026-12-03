import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { BacklinkIndex } from '../sidecars/anchor_wheel/backend/backlink_index.mjs';
import {
  getSupportedDocumentMeta,
  isBinaryOfficeFormat,
  openExternalDocument,
  renderDocument,
} from '../sidecars/anchor_wheel/backend/document_renderer.mjs';
import {
  extractMarkdownOutline,
  extractRawMarkdownRefs,
  looksLikeLocalFileCandidate,
  matchGlobLinear,
  resolveMarkdownRef,
  summarizeResolvedRefs,
} from '../sidecars/anchor_wheel/backend/md_ref_resolver.mjs';
import { PreviewService } from '../sidecars/anchor_wheel/backend/preview_service.mjs';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import {
  VideoService,
  decideAudioStrategy,
  decideVideoStrategy,
  detectMediaBinaries,
  parseHttpRangeHeader,
} from '../sidecars/anchor_wheel/backend/video_service.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import '../sidecars/anchor_wheel/shared/markdown_render.js';
import '../sidecars/anchor_wheel/shared/nav_shared.js';
import '../sidecars/anchor_wheel/shared/media_studio.js';

const MarkdownMod = globalThis.AnchorWheelMarkdown;
const MediaStudioMod = globalThis.AnchorWheelMediaStudio;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function findBrowserExe() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.env.AW_CI_BROWSER === '1'
      ? ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium']
      : [];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function waitForPortFile(userDataDir, timeoutMs = 10000) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() < start + timeoutMs) {
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      const port = Number(lines[0]);
      if (lines.length >= 2 && Number.isInteger(port) && port > 0 && port <= 65535) {
        try {
          const probe = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
          if (probe.ok) return port;
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for headless Chromium DevToolsActivePort');
}

class MiniCdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(
          msg.params?.exceptionDetails?.exception?.description ||
            msg.params?.exceptionDetails?.text ||
            'Runtime exception'
        );
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalAsync(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res?.result?.value;
  }
}

test('md_ref_resolver classifies all 13+ categories accurately with zero false positives and linear glob matching', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-mdref-'));
  try {
    const ws = path.join(tmpRoot, 'project');
    const subA = path.join(ws, 'sub_a');
    const subB = path.join(ws, 'sub_b');
    const backupDir = path.join(ws, '_backup_v9');
    fs.mkdirSync(subA, { recursive: true });
    fs.mkdirSync(subB, { recursive: true });
    fs.mkdirSync(backupDir, { recursive: true });

    const pngPath = path.join(ws, 'S20_图1_首帧_clean.png');
    const pngMatch1 = path.join(ws, 'S06_图1_首帧_a.png');
    const pngMatch2 = path.join(ws, 'S06_图2_尾帧_b.png');
    const spacedFile = path.join(ws, 'Final Report 2026.txt');
    const blendFile = path.join(ws, 'scene.blend');
    const exeFile = path.join(ws, 'installer.exe');
    const hugeTxt = path.join(ws, 'huge_log.txt');
    const envFile = path.join(ws, '.env');
    const dupA = path.join(subA, 'dup_frame.png');
    const dupB = path.join(subB, 'dup_frame.png');
    const guideMd = path.join(ws, 'guide.md');

    fs.writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(pngMatch1, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(pngMatch2, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(spacedFile, 'hello\n', 'utf8');
    fs.writeFileSync(blendFile, 'BLENDER', 'utf8');
    fs.writeFileSync(exeFile, 'MZ', 'utf8');
    fs.writeFileSync(envFile, 'SECRET=1\n', 'utf8');
    fs.writeFileSync(dupA, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    fs.writeFileSync(dupB, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    // Sparse 17MB file for oversized text check
    const fd = fs.openSync(hugeTxt, 'w');
    fs.ftruncateSync(fd, 17 * 1024 * 1024);
    fs.closeSync(fd);

    const mdText = [
      '# 替换指南',
      '1. 真实图片：`S20_图1_首帧_clean.png` 与带空格文件 `Final Report 2026.txt`',
      '2. 真实子目录：`_backup_v9`',
      '3. 通配符模板：`S06_*` 与 `*_图1_首帧_*.png`',
      '4. 尚未生成：`S20.mp4`',
      '5. 同名冲突：`dup_frame.png`',
      '6. 外部专有格式：`scene.blend`',
      '7. 可执行保护：`installer.exe`',
      '8. 超大文本：`huge_log.txt`',
      '9. 敏感凭据：`.env` 与 `id_rsa`',
      '10. UNC 拦截：`\\\\evil-host\\share\\secret.md`',
      '11. 非法语法：[坏路径](bad|file.png) 与模板 `shot_{id}.mp4`',
      '12. 纯参数零误判：`16:9` `7s` `S20` `@图1` `.mp4` `.png` `1080P` `2 * 3`',
      '13. 外链：[官网](https://example.com) 与页内锚点 [顶部](#top)',
    ].join('\n');
    fs.writeFileSync(guideMd, mdText, 'utf8');

    // Pure parameters and bare extensions must NEVER match looksLikeLocalFileCandidate
    for (const nonFile of ['16:9', '7s', 'S20', '@图1', '.mp4', '.png', '1080P', '2 * 3', 'Shift', 'Ctrl + C']) {
      assert.equal(
        looksLikeLocalFileCandidate(nonFile, { sourceDir: ws, allowExistingDir: true, allowWildcard: true }),
        false,
        `Expected non-file token to be ignored: ${nonFile}`
      );
    }

    // Linear glob matcher must be immune to ReDoS patterns
    const t0 = performance.now();
    assert.equal(matchGlobLinear('a*a*a*a*a*a*a*a*a*b', 'a'.repeat(80) + 'c'), false);
    assert.ok(performance.now() - t0 < 30, 'matchGlobLinear must run in linear time');

    const idx = new BacklinkIndex({ workspaceRoots: [ws], scanWorkspace: true, scanArtifacts: false });
    idx.rescan({ force: true });

    const rendered = renderDocument(guideMd, { backlinkIndex: idx });
    assert.equal(rendered.ok, true);
    assert.equal(rendered.format, 'markdown');
    assert.equal(rendered.autoRender, false);
    assert.equal(rendered.optionalMarkdown, true);
    assert.equal(rendered.outline.length, 1);
    assert.equal(rendered.outline[0].id, 'aw-md-h-1');

    const m = rendered.refMap;
    assert.equal(m['S20_图1_首帧_clean.png']?.category, 'local_file_previewable');
    assert.equal(m['S20_图1_首帧_clean.png']?.openable, true);
    assert.equal(m['Final Report 2026.txt']?.category, 'local_file_previewable');
    assert.equal(m['Final Report 2026.txt']?.openable, true);
    assert.equal(m['_backup_v9']?.category, 'local_dir');
    assert.equal(m['_backup_v9']?.openable, true);
    assert.equal(m['S06_*']?.category, 'wildcard_pattern');
    assert.equal(m['S06_*']?.openable, false);
    assert.equal(m['S06_*']?.matchedFiles.length, 2);
    assert.equal(m['*_图1_首帧_*.png']?.category, 'wildcard_pattern');
    assert.equal(m['*_图1_首帧_*.png']?.matchedFiles.length, 2);
    assert.equal(m['S20.mp4']?.category, 'missing_file');
    assert.equal(m['S20.mp4']?.parentDirExists, true);
    assert.equal(m['dup_frame.png']?.category, 'ambiguous_name');
    assert.equal(m['dup_frame.png']?.candidates.length, 2);
    assert.equal(m['scene.blend']?.category, 'local_file_external_only');
    assert.equal(m['scene.blend']?.canOpenExternal, true);
    assert.equal(m['installer.exe']?.category, 'local_file_executable');
    assert.equal(m['installer.exe']?.canOpenExternal, false);
    assert.equal(m['huge_log.txt']?.category, 'local_file_oversized');
    assert.equal(m['.env']?.category, 'blocked_sensitive');
    assert.equal(m['id_rsa']?.category, 'blocked_sensitive');
    assert.equal(m['\\\\evil-host\\share\\secret.md']?.category, 'blocked_unc_or_device');
    assert.equal(m['shot_{id}.mp4']?.category, 'wildcard_pattern');
    assert.equal(m['bad|file.png']?.category, 'invalid_path_syntax');
    assert.equal(m['.mp4'], undefined);
    assert.equal(m['16:9'], undefined);

    // openExternalDocument allows .blend (dryRun) and strictly blocks .exe
    assert.equal(openExternalDocument(blendFile, { dryRun: true }).ok, true);
    assert.equal(openExternalDocument(exeFile, { dryRun: true }).ok, false);

    // Remote URL & anchor link direct resolution
    assert.equal(resolveMarkdownRef({ rawTarget: 'https://example.com', sourceDir: ws }).category, 'remote_url');
    assert.equal(resolveMarkdownRef({ rawTarget: '#section-1', sourceDir: ws }).category, 'anchor_link');

    // Summary counts & PreviewService non-regression
    const sum = summarizeResolvedRefs(rendered.refs);
    assert.equal(Object.getPrototypeOf(rendered.refMap), null, 'refMap must use null-prototype object');
    assert.ok(sum.openableFiles >= 2);
    assert.ok(sum.openableDirs >= 1);
    assert.ok(sum.wildcards >= 2);
    assert.ok(sum.blocked >= 2);
    assert.equal(getSupportedDocumentMeta(guideMd)?.autoRender, false);
    assert.equal(getSupportedDocumentMeta(guideMd)?.optionalMarkdown, true);
    assert.equal(isBinaryOfficeFormat(guideMd), false);

    const previewSvc = new PreviewService(path.join(tmpRoot, 'pdata'), { ffmpegBin: '', ffprobeBin: '' });
    try {
      const pv = await previewSvc.getPreview(guideMd);
      assert.equal(pv.ok, true);
      assert.equal(pv.kind, 'text');
      assert.equal(pv.isMarkdown, true);
    } finally {
      previewSvc.dispose();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('renderMarkdown preserves <br> in tables, avoids nested <a>, renders openable chips & muted unopenable buttons', () => {
  const md = [
    '# 标题一',
    '链接 [`note.md`](./note.md) 与 `16:9` 与 `.mp4`',
    '| 列1 | 列2 |',
    '| :--- | :--- |',
    '| 行1 | `@图1` `ok.png`<br>`S20.mp4` |',
  ].join('\n');
  const refMap = {
    './note.md': { category: 'local_file_previewable', openable: true, resolvedPath: '/tmp/note.md', badge: '文档', reasonTitle: '可打开' },
    'ok.png': { category: 'local_file_previewable', openable: true, resolvedPath: '/tmp/ok.png', badge: '图片', reasonTitle: '可打开' },
    'S20.mp4': { category: 'missing_file', openable: false, badge: '文件不存在', reasonTitle: '未找到' },
  };
  const html = MarkdownMod.renderMarkdown(md, { refMap });
  assert.ok(html.includes('id="aw-md-h-1"'), 'Heading id must match extractMarkdownOutline');
  assert.ok(html.includes('<br/>'), 'Table <br> must render as real line break');
  assert.ok(!/<a\b[^>]*>[^<]*<a\b/i.test(html), 'Must never produce nested <a> tags for backticked link labels');
  assert.ok(html.includes('data-aw-ref-key="ok.png"') && html.includes('data-aw-openable="1"'));
  assert.ok(html.includes('data-aw-ref-key="S20.mp4"') && html.includes('aw-md-ref-unopenable'));
  assert.ok(html.includes('<code>16:9</code>'));
  assert.ok(html.includes('<code>.mp4</code>'));
  assert.equal(extractMarkdownOutline(md)[0].id, 'aw-md-h-1');
});

test('3-tier mediaPreviewQuality settings, bounded HTTP 206 chunks, quality strategies, and fast keyframe sprite', async () => {
  assert.equal(DEFAULT_SETTINGS.mediaPreviewQuality, 'balanced');
  assert.equal(sanitizeSettings({ mediaPreviewQuality: 'fast' }).mediaPreviewQuality, 'fast');
  assert.equal(sanitizeSettings({ mediaPreviewQuality: 'high' }).mediaPreviewQuality, 'high');
  assert.equal(sanitizeSettings({ mediaPreviewQuality: 'invalid_tier' }).mediaPreviewQuality, 'balanced');

  // Open-ended range cap prevents 180MB stalled single-request TCP sockets while leaving small ranges untouched
  assert.deepEqual(
    parseHttpRangeHeader('bytes=0-', 180_000_000, { maxOpenEndBytes: 4 * 1024 * 1024 }),
    { start: 0, end: 4 * 1024 * 1024 - 1, chunkSize: 4 * 1024 * 1024 }
  );
  assert.deepEqual(
    parseHttpRangeHeader('bytes=0-', 500_000, { maxOpenEndBytes: 4 * 1024 * 1024 }),
    { start: 0, end: 499_999, chunkSize: 500_000 }
  );

  // 4K video in 'fast' tier chooses lightweight 720p cached transcode; 'balanced'/'high' stay direct
  const probe4k = { videoCodec: 'h264', audioCodec: 'aac', pixFmt: 'yuv420p', width: 3840, height: 2160, bitrate: 28_000_000, duration: 40 };
  assert.equal(decideVideoStrategy({ ext: '.mp4', sizeBytes: 140_000_000, probe: probe4k, hasFfmpeg: true, quality: 'fast' }).strategy, 'transcode_cached');
  assert.equal(decideVideoStrategy({ ext: '.mp4', sizeBytes: 140_000_000, probe: probe4k, hasFfmpeg: true, quality: 'balanced' }).strategy, 'direct');
  assert.equal(decideVideoStrategy({ ext: '.mp4', sizeBytes: 140_000_000, probe: probe4k, hasFfmpeg: true, quality: 'high' }).strategy, 'direct');

  // Normal 1080p 8Mbps video stays instant direct across all 3 tiers
  const probe1080 = { videoCodec: 'h264', audioCodec: 'aac', pixFmt: 'yuv420p', width: 1920, height: 1080, bitrate: 8_500_000, duration: 160 };
  for (const q of ['fast', 'balanced', 'high']) {
    assert.equal(decideVideoStrategy({ ext: '.mp4', sizeBytes: 170_000_000, probe: probe1080, hasFfmpeg: true, quality: q }).strategy, 'direct');
  }

  // Audio strategy preserves quality tag
  assert.equal(decideAudioStrategy({ ext: '.wma', sizeBytes: 2_000_000, probe: { audioCodec: 'wmav2', duration: 30 }, hasFfmpeg: true, quality: 'high' }).quality, 'high');

  // Suffix Range capped by maxExplicitBytes MUST preserve true file tail (critical for tail moov atoms!)
  const total100m = 100 * 1024 * 1024;
  const cap16m = 16 * 1024 * 1024;
  const tailRange = parseHttpRangeHeader('bytes=-33554432', total100m, { maxOpenEndBytes: 4 * 1024 * 1024, maxExplicitBytes: cap16m });
  assert.equal(tailRange.end, total100m - 1, 'Suffix range must end at exact last byte of file');
  assert.equal(tailRange.start, total100m - cap16m);
  assert.equal(tailRange.chunkSize, cap16m);

  const { ffmpegBin, ffprobeBin } = detectMediaBinaries();
  if (!ffmpegBin || !ffprobeBin) return;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-q3-'));
  let srv = null;
  try {
    const ws = path.join(tmpRoot, 'ws');
    const dataDir = path.join(tmpRoot, 'data');
    fs.mkdirSync(ws, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const sampleMp4 = path.join(ws, 'sample_1080.mp4');
    execFileSync(
      ffmpegBin,
      [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=4',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
        '-c:v', 'libx264', '-g', '24', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-movflags', '+faststart', '-y', sampleMp4,
      ],
      { windowsHide: true, timeout: 15000 }
    );

    // Also create a 5MB padded mp4-extension dummy file to verify bounded 206 Range cap over real HTTP
    const bigMp4 = path.join(ws, 'padded_stream.mp4');
    fs.writeFileSync(bigMp4, Buffer.alloc(5 * 1024 * 1024, 0x41));

    srv = await startServer({
      standalone: true,
      noCdp: true,
      noUpdateCheck: true,
      dataDir,
      workspaceRoots: [ws],
    });
    const base = `http://127.0.0.1:${srv.port}`;
    const hdr = { 'Content-Type': 'application/json', 'X-Sidecar-Token': srv.authToken };

    const prepFast = await (await fetch(`${base}/api/media/prepare`, { method: 'POST', headers: hdr, body: JSON.stringify({ path: sampleMp4, quality: 'fast' }) })).json();
    const prepBal = await (await fetch(`${base}/api/media/prepare`, { method: 'POST', headers: hdr, body: JSON.stringify({ path: sampleMp4, quality: 'balanced' }) })).json();
    const prepHigh = await (await fetch(`${base}/api/media/prepare`, { method: 'POST', headers: hdr, body: JSON.stringify({ path: sampleMp4, quality: 'high' }) })).json();

    assert.equal(prepFast.quality, 'fast');
    assert.equal(prepFast.preloadMode, 'metadata');
    assert.equal(prepFast.lazyEnrich, true);
    assert.equal(prepFast.chunkBytes, 2 * 1024 * 1024);

    assert.equal(prepBal.quality, 'balanced');
    assert.equal(prepBal.preloadMode, 'auto');
    assert.equal(prepBal.lazyEnrich, false);
    assert.equal(prepBal.chunkBytes, 4 * 1024 * 1024);

    assert.equal(prepHigh.quality, 'high');
    assert.equal(prepHigh.preloadMode, 'auto');
    assert.equal(prepHigh.chunkBytes, 8 * 1024 * 1024);

    // Real HTTP 206 bounded chunk check on 5MB file: fast -> 2MB, balanced -> 4MB, explicit full range -> NOT truncated
    const token = new URL(prepFast.relStreamUrl, base).searchParams.get('token');
    const rFast = await fetch(`${base}/api/media/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(bigMp4)}&mode=direct&quality=fast`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(rFast.status, 206);
    assert.equal(rFast.headers.get('content-range'), `bytes 0-${2 * 1024 * 1024 - 1}/${5 * 1024 * 1024}`);
    assert.equal(rFast.headers.get('cache-control'), 'no-store, no-transform', 'Loopback media stream must bypass Chromium disk HttpCache lock');
    assert.ok(rFast.headers.get('etag')?.startsWith('"'), 'Strong ETag must still be emitted for RFC If-Range validation');
    await rFast.arrayBuffer();

    const rBal = await fetch(`${base}/api/media/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(bigMp4)}&mode=direct&quality=balanced`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(rBal.status, 206);
    assert.equal(rBal.headers.get('content-range'), `bytes 0-${4 * 1024 * 1024 - 1}/${5 * 1024 * 1024}`);
    assert.equal(rBal.headers.get('cache-control'), 'no-store, no-transform');
    await rBal.arrayBuffer();

    // Explicit browser Range request must NOT be silently truncated
    const rExplicit = await fetch(`${base}/api/media/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(bigMp4)}&mode=direct&quality=fast`, {
      headers: { Range: 'bytes=0-4999999' },
    });
    assert.equal(rExplicit.status, 206);
    assert.equal(rExplicit.headers.get('content-range'), `bytes 0-4999999/${5 * 1024 * 1024}`);
    await rExplicit.arrayBuffer();

    // HEAD ignores Range per RFC 9110 and returns 200 with full Content-Length + Accept-Ranges
    const rHeadRange = await fetch(`${base}/api/media/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(bigMp4)}&mode=direct&quality=fast`, {
      method: 'HEAD',
      headers: { Range: 'bytes=0-100' },
    });
    assert.equal(rHeadRange.status, 200);
    assert.equal(rHeadRange.headers.get('content-length'), String(5 * 1024 * 1024));
    assert.equal(rHeadRange.headers.get('accept-ranges'), 'bytes');

    // Private Network Access preflight support for cross-scheme loopback media requests
    const rPna = await fetch(`${base}/api/media/stream`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'vscode-webview://anchor-wheel-test',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Private-Network': 'true',
      },
    });
    assert.equal(rPna.status, 204);
    assert.equal(rPna.headers.get('access-control-allow-private-network'), 'true');

    // Fast keyframe sprite generation with isolated quality cache
    const sprFast = await (await fetch(`${base}/api/media/sprite`, { method: 'POST', headers: hdr, body: JSON.stringify({ path: sampleMp4, quality: 'fast' }) })).json();
    const sprHigh = await (await fetch(`${base}/api/media/sprite`, { method: 'POST', headers: hdr, body: JSON.stringify({ path: sampleMp4, quality: 'high' }) })).json();
    assert.equal(sprFast.ok, true);
    assert.equal(sprFast.tileW, 120);
    assert.equal(sprHigh.ok, true);
    assert.equal(sprHigh.tileW, 220);
  } finally {
    if (srv) await srv.stop().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Annotation prompts omit duplicate (@path) copies and normalize Windows/POSIX paths cleanly', () => {
  const winPath = 'c:\\Users\\demo\\video\\01_bangumi_promo_v5_1080p60.mp4';
  const posixSamePath = 'c:/Users/demo/video/01_bangumi_promo_v5_1080p60.mp4';

  const prompt = MediaStudioMod.buildStructuredMediaAiPrompt({
    mediaKind: 'video',
    filePath: winPath,
    relPath: posixSamePath,
    videoMeta: { width: 1920, height: 1080, fps: 60 },
    fps: 60,
    annotations: [
      {
        id: 'a1',
        seq: 8,
        status: 'pending',
        note: '这里画面有点飘',
        anchors: [{ id: 'anc1', timeSec: 12.5, frameNo: 750, shapes: [] }],
      },
      {
        id: 'a2',
        seq: 9,
        status: 'pending',
        note: '字幕切入慢半拍',
        anchors: [{ id: 'anc2', timeSec: 20.0, frameNo: 1200, shapes: [] }],
      },
    ],
  });

  const lines = prompt.split('\n');
  assert.equal(lines[0], `- 原视频文件：\`${winPath}\`（1920×1080 · 60 fps）`);
  assert.ok(!prompt.includes('（@'), `Header must not append duplicate (@path) copy, got:\n${prompt}`);
  assert.ok(prompt.includes('\n\n### 批注 8：这里画面有点飘\n- 00:12.50（第 750 帧）· 时间点标记\n\n### 批注 9：字幕切入慢半拍\n'));

  const audioPrompt = MediaStudioMod.buildStructuredMediaAiPrompt({
    mediaKind: 'audio',
    filePath: 'c:\\Users\\demo\\audio\\voice.wav',
    relPath: 'c:/Users/demo/audio/voice.wav',
    audioMeta: { sampleRateText: '48.0 kHz', channelLabel: '立体声' },
    annotations: [
      { id: 'a3', seq: 1, status: 'pending', note: '句尾轻微破音', anchors: [{ id: 'anc3', timeSec: 3.2 }] },
    ],
  });
  assert.equal(audioPrompt.split('\n')[0], '- 原音频文件：`c:\\Users\\demo\\audio\\voice.wav`（48.0 kHz · 立体声）');
  assert.ok(!audioPrompt.includes('（@'));

  // Same Windows vs POSIX path in buildVideoFrameQuoteText must NOT duplicate absolute path line
  const quoteSame = MediaStudioMod.buildVideoFrameQuoteText({
    relPath: posixSamePath,
    filePath: winPath,
    currentSec: 5.0,
    fps: 60,
    videoMeta: { width: 1920, height: 1080, fps: 60 },
    capturePath: 'c:/tmp/cap.png',
  });
  assert.ok(!quoteSame.includes('原文件绝对路径'), 'Same path must not emit duplicate 原文件绝对路径 line');
  assert.ok(quoteSame.includes('（1920×1080 · 60 fps）'), 'Inline video spec must be preserved when duplicate path line is omitted');

  // Distinct workspace-relative vs absolute path keeps the absolute path reference
  const quoteRel = MediaStudioMod.buildVideoFrameQuoteText({
    relPath: 'video/01_bangumi_promo_v5_1080p60.mp4',
    filePath: winPath,
    currentSec: 5.0,
    fps: 60,
    videoMeta: { width: 1920, height: 1080, fps: 60 },
    capturePath: 'c:/tmp/cap.png',
  });
  assert.ok(quoteRel.includes(`- 原文件绝对路径：\`${winPath}\`（1920×1080 · 60 fps）`));
});

test('Headless Chromium E2E: Lexical composer preserves newlines with zero duplicate paste, plus media_studio crossorigin downgrade & live HTTP 403 diagnostics', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Chrome/Edge browser available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-e2e-lex-diag-'));
  const ws = path.join(tmpRoot, 'ws');
  const dataDir = path.join(tmpRoot, 'data');
  const userDataDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
  const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
  const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
  const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
  const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'ae_tree.js'), 'utf8');
  const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'settings_modal.js'), 'utf8');
  const mdJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'markdown_render.js'), 'utf8');
  const mediaStudioJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'media_studio.js'), 'utf8');
  const docViewerJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'doc_viewer.js'), 'utf8');
  const nativeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'native', 'native_enhancer.js'), 'utf8');

  let srv = null;
  let chrome = null;
  let wsConn = null;
  try {
    srv = await startServer({
      standalone: true,
      noCdp: true,
      noUpdateCheck: true,
      dataDir,
      workspaceRoots: [ws],
    });
    const base = `http://127.0.0.1:${srv.port}`;

    chrome = spawn(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-default-apps',
        '--autoplay-policy=no-user-gesture-required',
        `--user-data-dir=${userDataDir}`,
        '--remote-debugging-port=0',
        `${base}/?token=${encodeURIComponent(srv.authToken)}`,
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const cdpPort = await waitForPortFile(userDataDir, 12000);
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const target = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
    assert.ok(target, 'Headless Chromium page target must exist');

    wsConn = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      wsConn.addEventListener('open', resolve, { once: true });
      wsConn.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(wsConn);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // Part A: Real media_studio crossorigin auto-downgrade + live HTTP 403 diagnostic probe
    await cdp.evalAsync(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000;
      const tick = () => {
        if (window.AnchorWheelDocViewer && window.AnchorWheelMediaStudio) return resolve(true);
        if (Date.now() > deadline) return reject(new Error('Shared modules did not load'));
        setTimeout(tick, 50);
      };
      tick();
    })`);

    const diagRes = await cdp.evalAsync(`(async () => {
      const host = document.createElement('div');
      host.id = 'aw-diag-403-host';
      host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#111318;';
      document.body.appendChild(host);

      const badUrl = ${JSON.stringify(`${base}/api/media/stream?token=invalid_token_xyz&path=${encodeURIComponent(path.join(ws, 'missing.mp4'))}&mode=direct`)};
      const diags = [];
      const viewer = window.AnchorWheelDocViewer.mountDocumentViewer(host, {
        ok: true,
        format: 'video',
        formatLabel: 'MP4 视频',
        badge: 'MP4',
        ext: 'mp4',
        path: ${JSON.stringify(path.join(ws, 'missing.mp4'))},
        title: 'missing.mp4',
        autoRender: true,
        ready: true,
        preparing: false,
        strategy: 'direct',
        streamUrl: badUrl,
        videoMeta: { width: 1920, height: 1080, duration: 10, fps: 30, hasAudio: false },
        meta: { statsLabel: '1920×1080 · 30 fps' },
        warnings: [],
      }, {
        onLogMediaDiag: (payload) => { diags.push(payload); },
      });

      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && (diags.length === 0 || !host.textContent.includes('403'))) {
        await new Promise((r) => setTimeout(r, 60));
      }
      const hostText = host.textContent || '';
      const degradedFromDiag = Boolean(diags[0]?.crossOriginDegraded);
      viewer.destroy();
      host.remove();
      return { diags, hostText, degradedFromDiag };
    })()`);

    assert.ok(diagRes.diags.length >= 1, 'Expected onLogMediaDiag callback to fire on terminal 403 media error');
    assert.equal(diagRes.diags[0].httpProbe, 'head_403', `Expected head_403 probe, got ${JSON.stringify(diagRes.diags[0])}`);
    assert.equal(diagRes.degradedFromDiag, true, 'Media Studio must auto-drop crossorigin="anonymous" on retry before terminal error');
    assert.ok(diagRes.hostText.includes('403'), `Error view must report exact HTTP 403 reason, got: ${diagRes.hostText}`);
    assert.ok(diagRes.hostText.includes('head_403'), `Error view must include diagnostic probe detail, got: ${diagRes.hostText}`);

    // Part B: Real native_enhancer.js + media_studio.js composer insertion into Lexical mock & bare contenteditable
    const composerRes = await cdp.evalAsync(`(async () => {
      document.body.innerHTML = \`
        <div id="root">
          <div data-testid="aux-pane-split" style="display:flex;width:1280px;height:800px">
            <div id="chat-col" style="width:480px;padding:12px">
              <div data-testid="agent-input-box">
                <div id="composer-ce" contenteditable="true" style="min-height:60px;border:1px solid #444"><p><span data-testid="entity-pill">@brief.md</span></p></div>
              </div>
            </div>
            <div style="flex:1;min-width:0">
              <div class="flex flex-col browser-hole-ancestor" style="height:100%;display:flex;flex-direction:column">
                <div id="native-tabbar" style="height:36px;display:flex"><div class="agy-aux-tab">Tab</div></div>
                <div id="native-content" style="flex:1;position:relative;display:flex;flex-direction:column">
                  <div class="group/file-row" style="height:34px;display:flex"><button data-testid="more-actions-overflow">...</button></div>
                  <div id="native-body" style="flex:1;position:relative"></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const ce = document.getElementById('composer-ce');
      const pasteLog = [];
      let beforeInputInsertTextCount = 0;
      const onLexicalPaste = (ev) => {
        const plain = ev.clipboardData?.getData('text/plain') || '';
        const html = ev.clipboardData?.getData('text/html') || '';
        pasteLog.push({ plain, html });
        ev.preventDefault();
        // Simulate Lexical's $insertDataTransferForPlainText splitting by newline into <p> paragraphs
        for (const line of plain.split(/\\r?\\n/)) {
          const p = document.createElement('p');
          if (line) p.textContent = line;
          else p.appendChild(document.createElement('br'));
          ce.appendChild(p);
        }
      };
      const onLexicalBeforeInput = (ev) => {
        if (ev.inputType === 'insertText') {
          beforeInputInsertTextCount++;
          // Simulate Lexical flattening raw insertText newlines if called directly
          ev.preventDefault();
          const flat = String(ev.data || '').replace(/\\r?\\n/g, '');
          const p = ce.lastElementChild || ce;
          p.appendChild(document.createTextNode(flat));
        }
      };
      ce.addEventListener('paste', onLexicalPaste);
      ce.addEventListener('beforeinput', onLexicalBeforeInput);

      const vidUri = 'file:///C:/external_proj/01_bangumi_promo_v5_1080p60.mp4';
      const cid = '99999999-2222-3333-4444-555555555555';
      const listeners = new Set();
      const state = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + vidUri,
              tabs: [{ id: 'file__' + vidUri, content: { type: 'fileView', fileView: { fileUri: vidUri } } }],
            },
          },
        },
        workspace: { roots: ['C:/other_workspace'] },
      };
      const reduxStore = {
        getState: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: () => {},
      };
      document.getElementById('root').__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: { memoizedProps: { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) }, child: null, sibling: null },
        sibling: null,
      };

      const mockSettings = {
        middleMode: 'bilateral_wheel',
        wheelTriggerButton: 'left',
        wheelTriggerModifier: 'alt',
        tabMode: 'ae_tree',
        richDocPreviewEnabled: true,
        mediaPreviewEnabled: true,
        mediaPreviewStrategy: 'always_plugin',
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };
      const initialAnnots = [
        { id: 'ann_1', seq: 1, status: 'pending', note: '第一处卡顿', anchors: [{ id: 'anc_1', timeSec: 4.5, frameNo: 270, shapes: [] }] },
        { id: 'ann_2', seq: 2, status: 'pending', note: '第二处字幕偏晚', anchors: [{ id: 'anc_2', timeSec: 11.0, frameNo: 660, shapes: [] }] },
      ];

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true };
        if (req.action === 'getBoot') res = { ok: true, version: '0.17.0', settings: mockSettings, session: mockSession };
        else if (req.action === 'getBacklinks') res = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        else if (req.action === 'getNavContext') res = { ok: true, activePath: req.path, current: { path: req.path, title: '01_bangumi_promo_v5_1080p60.mp4', isDirectory: false, children: [] }, ancestors: [], parent: null, categories: [] };
        else if (req.action === 'prepareVideo') {
          res = {
            ok: true, format: 'video', formatLabel: 'MP4 视频', badge: 'MP4', ext: 'mp4',
            path: 'C:\\\\external_proj\\\\01_bangumi_promo_v5_1080p60.mp4',
            title: '01_bangumi_promo_v5_1080p60.mp4',
            autoRender: true, ffmpegAvailable: true, strategy: 'direct', ready: true, preparing: false,
            streamUrl: '',
            videoMeta: { width: 1920, height: 1080, duration: 20, durationText: '0:20', fps: 60, videoCodec: 'h264', audioCodec: '', hasAudio: false, hasAlpha: false },
            meta: { statsLabel: '1920×1080 · 60 fps' },
            warnings: [],
          };
        } else if (req.action === 'loadMediaAnnotations') {
          res = { ok: true, record: { annotations: JSON.parse(JSON.stringify(initialAnnots)) } };
        } else if (req.action === 'saveMediaAnnotations') {
          res = { ok: true };
        } else if (req.action === 'getMediaWaveform') {
          res = { ok: true, empty: true, hasAudio: false, peaks: [] };
        } else if (req.action === 'getVideoSprite') {
          res = { ok: false };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: '0.17.0', settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      await new Promise((r) => setTimeout(r, 320));

      // Trigger sending all 2 pending annotations via the Media Studio action button
      const sendBtn = document.querySelector('[data-aw-annot-act="send-all"]') || document.querySelector('[data-aw-vid-act="capture-ai"]');
      sendBtn?.click();
      await new Promise((r) => setTimeout(r, 250));

      const lexicalParagraphs = Array.from(ce.querySelectorAll('p')).map((p) => p.textContent);
      const lexicalFullText = lexicalParagraphs.join('\\n');
      const pillStillIntact = Boolean(ce.querySelector('[data-testid="entity-pill"]')?.textContent === '@brief.md');

      // Now test bare contenteditable (NO onPaste listener): restore all sent annotations & re-send!
      ce.removeEventListener('paste', onLexicalPaste);
      ce.removeEventListener('beforeinput', onLexicalBeforeInput);
      ce.innerHTML = '';
      document.querySelector('[data-aw-sent-toggle]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      document.querySelector('[data-aw-sent-restore-all]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const sendBtn2 = document.querySelector('[data-aw-vid-act="capture-ai"]');
      sendBtn2?.click();
      await new Promise((r) => setTimeout(r, 250));

      const bareHtml = ce.innerHTML;
      const bareText = ce.innerText || ce.textContent || '';

      try { window.__agAnchorWheel?.destroy?.(); } catch {}
      return {
        pasteCount: pasteLog.length,
        pasteHtml: pasteLog[0]?.html ?? 'MISSING',
        beforeInputInsertTextCount,
        pillStillIntact,
        lexicalParagraphCount: lexicalParagraphs.length,
        lexicalFullText,
        bareHtml,
        bareText,
      };
    })()`);

    const countSub = (haystack, needle) => String(haystack || '').split(needle).length - 1;
    assert.equal(composerRes.pasteCount, 1, 'Lexical composer must receive exactly 1 pure text/plain paste event');
    assert.equal(composerRes.pasteHtml, '', 'Synthetic paste must NEVER inject text/html');
    assert.equal(composerRes.beforeInputInsertTextCount, 0, 'Must short-circuit after paste without falling back to insertText');
    assert.equal(composerRes.pillStillIntact, true, 'Existing @brief.md entity pill must remain untouched');
    assert.ok(composerRes.lexicalParagraphCount >= 5, `Expected multi-paragraph newlines in Lexical, got ${composerRes.lexicalParagraphCount}`);
    assert.equal(countSub(composerRes.lexicalFullText, '### 批注 1'), 1, 'Annotation 1 must appear exactly once (zero double-insert)');
    assert.equal(countSub(composerRes.lexicalFullText, '### 批注 2'), 1, 'Annotation 2 must appear exactly once (zero double-insert)');
    assert.ok(!composerRes.lexicalFullText.includes('时间点标记### 批注'), 'Must NEVER flatten multi-line annotations onto a single line');
    assert.ok(!composerRes.lexicalFullText.includes('（@'), 'Header must NEVER append duplicate (@path) copy');

    // Bare contenteditable fallback must preserve line breaks via <br>/<div> and never duplicate
    assert.equal(countSub(composerRes.bareText, '### 批注 1'), 1, 'Bare contenteditable must insert annotation 1 exactly once');
    assert.equal(countSub(composerRes.bareText, '### 批注 2'), 1, 'Bare contenteditable must insert annotation 2 exactly once');
    assert.ok(/<br\b|<div\b|<p\b/i.test(composerRes.bareHtml), `Bare contenteditable must preserve line breaks in DOM, got: ${composerRes.bareHtml}`);

    assert.deepEqual(cdp.errors, [], `Expected zero runtime exceptions in headless Chromium, got: ${cdp.errors.join('; ')}`);
  } finally {
    try { wsConn?.close(); } catch {}
    if (chrome) {
      await new Promise((resolve) => {
        const tm = setTimeout(resolve, 2500);
        chrome.once('exit', () => { clearTimeout(tm); resolve(); });
        try { chrome.kill(); } catch { clearTimeout(tm); resolve(); }
      });
    }
    if (srv) await srv.stop().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Headless Chromium E2E: manual MD Plugin Preview + diagnostic popover + live Media quality switch & recovery anchor preservation', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Chrome/Edge browser available');
    return;
  }
  const { ffmpegBin } = detectMediaBinaries();

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-e2e-v17-'));
  const ws = path.join(tmpRoot, 'ws');
  const dataDir = path.join(tmpRoot, 'data');
  const userDataDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(path.join(ws, '_backup_v9'), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const pngA = path.join(ws, 'S20_图1_首帧_clean.png');
  const pngS06 = path.join(ws, 'S06_图1_首帧_a.png');
  const exeF = path.join(ws, 'tool.exe');
  const guideMd = path.join(ws, '00_指南.md');
  const sampleMp4 = path.join(ws, 'clip.mp4');

  // Valid minimal 1x1 PNG
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  fs.writeFileSync(pngA, tinyPng);
  fs.writeFileSync(pngS06, tinyPng);
  fs.writeFileSync(exeF, 'MZ', 'utf8');
  fs.writeFileSync(
    guideMd,
    [
      '# 手操替换指南',
      '## 一、清单',
      '- 图片：`S20_图1_首帧_clean.png`',
      '- 目录：`_backup_v9`',
      '- 通配符：`S06_*`',
      '- 尚未生成：`S20.mp4`',
      '- 保护：`tool.exe`',
      '- 非文件：`16:9` `.mp4` `S20`',
    ].join('\n'),
    'utf8'
  );

  if (ffmpegBin) {
    execFileSync(
      ffmpegBin,
      [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24:duration=5',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5',
        '-c:v', 'libx264', '-g', '24', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-movflags', '+faststart', '-y', sampleMp4,
      ],
      { windowsHide: true, timeout: 15000 }
    );
  }

  let srv = null;
  let chrome = null;
  let wsConn = null;
  try {
    srv = await startServer({
      standalone: true,
      noCdp: true,
      noUpdateCheck: true,
      dataDir,
      workspaceRoots: [ws],
    });
    const base = `http://127.0.0.1:${srv.port}`;

    chrome = spawn(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-default-apps',
        '--autoplay-policy=no-user-gesture-required',
        `--user-data-dir=${userDataDir}`,
        '--remote-debugging-port=0',
        `${base}/?token=${encodeURIComponent(srv.authToken)}`,
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const cdpPort = await waitForPortFile(userDataDir, 12000);
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const target = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
    assert.ok(target, 'Headless Chromium page target must exist');

    wsConn = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      wsConn.addEventListener('open', resolve, { once: true });
      wsConn.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(wsConn);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // Wait for AnchorWheel shared modules to load on standalone page
    await cdp.evalAsync(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 8000;
      const tick = () => {
        if (window.AnchorWheelDocViewer && window.AnchorWheelMarkdown && window.AnchorWheelMediaStudio) return resolve(true);
        if (Date.now() > deadline) return reject(new Error('Shared modules did not load'));
        setTimeout(tick, 50);
      };
      tick();
    })`);

    // 1. Mount MD Plugin Preview directly in a dedicated container and verify all click & diagnostic behaviors!
    const mdCheck = await cdp.evalAsync(`(async () => {
      const token = ${JSON.stringify(srv.authToken)};
      const mdPath = ${JSON.stringify(guideMd)};
      const wsRoot = ${JSON.stringify(ws)};
      const res = await fetch('/api/doc/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
        body: JSON.stringify({ path: mdPath, workspaceRoots: [wsRoot] }),
      }).then(r => r.json());

      const host = document.createElement('div');
      host.id = 'aw-test-md-host';
      host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#111318;';
      document.body.appendChild(host);

      const opened = [];
      let searchedName = '';
      const viewer = window.AnchorWheelDocViewer.mountDocumentViewer(host, res, {
        rawLabel: '官方预览',
        onResolveMdRef: (payload) => fetch('/api/md/resolve-ref', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
          body: JSON.stringify({ ...payload, workspaceRoots: [wsRoot] }),
        }).then(r => r.json()),
        onOpenLocalRef: (info) => opened.push({ path: info.resolvedPath, dir: Boolean(info.isDirectory) }),
        onSearchFileName: (name) => { searchedName = name; },
        onSwitchToRaw: () => { window.__awSwitchedRaw = true; },
      });

      const plainCodes = Array.from(host.querySelectorAll('.aw-md-doc code')).map(c => c.textContent);
      const pngChip = host.querySelector('[data-aw-ref-key="S20_图1_首帧_clean.png"]');
      const dirChip = host.querySelector('[data-aw-ref-key="_backup_v9"]');
      const wildBtn = host.querySelector('[data-aw-ref-key="S06_*"]');
      const missBtn = host.querySelector('[data-aw-ref-key="S20.mp4"]');
      const exeBtn = host.querySelector('[data-aw-ref-key="tool.exe"]');

      const waitFor = async (fn, ms = 1500) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const val = fn();
          if (val) return val;
          await new Promise(r => setTimeout(r, 25));
        }
        return fn();
      };

      // Click existing PNG -> opens directly without popover
      pngChip.click();
      await waitFor(() => opened.length >= 1);
      // Click existing Dir -> opens directly
      dirChip.click();
      await waitFor(() => opened.length >= 2);

      // Click wildcard -> opens diagnostic popover with real matched file S06_图1_首帧_a.png
      wildBtn.click();
      const pickItem = await waitFor(() => document.querySelector('.aw-md-ref-popover [data-aw-pick-idx="0"]'));
      const wildPopText = document.querySelector('.aw-md-ref-popover')?.textContent || '';
      if (pickItem) pickItem.click();
      await waitFor(() => opened.length >= 3);

      // Click missing file -> opens diagnostic popover with exact reason + search button
      missBtn.click();
      const searchBtn = await waitFor(() => document.querySelector('.aw-md-ref-popover [data-aw-ref-act="search"]'));
      const missPopText = document.querySelector('.aw-md-ref-popover')?.textContent || '';
      searchBtn?.click();
      await waitFor(() => Boolean(searchedName));

      // Click executable -> shows security reason with NO external open button
      exeBtn.click();
      await waitFor(() => (document.querySelector('.aw-md-ref-popover')?.textContent || '').includes('安全防护'));
      const exeHasExternal = Boolean(document.querySelector('.aw-md-ref-popover [data-aw-ref-act="external"]'));
      const exePopText = document.querySelector('.aw-md-ref-popover')?.textContent || '';

      window.__awTestMdViewer = viewer;
      window.__awTestMdOpened = opened;
      return {
        ok: res.ok,
        plainCodes,
        pngOpenable: pngChip?.getAttribute('data-aw-openable'),
        dirOpenable: dirChip?.getAttribute('data-aw-openable'),
        wildOpenable: wildBtn?.getAttribute('data-aw-openable'),
        openedCount: opened.length,
        openedPaths: opened.map(x => x.path),
        wildPopHasMatch: wildPopText.includes('S06_图1_首帧_a.png'),
        missPopHasReason: missPopText.includes('本地未找到'),
        searchedName,
        exeHasExternal,
        exePopHasSecurity: exePopText.includes('安全防护'),
      };
    })()`);

    assert.equal(mdCheck.ok, true);
    assert.ok(mdCheck.plainCodes.includes('16:9') && mdCheck.plainCodes.includes('.mp4') && mdCheck.plainCodes.includes('S20'));
    assert.equal(mdCheck.pngOpenable, '1');
    assert.equal(mdCheck.dirOpenable, '1');
    assert.equal(mdCheck.wildOpenable, '0');
    assert.equal(mdCheck.openedCount, 3, 'PNG + folder + wildcard matched file must all open directly');
    assert.equal(mdCheck.wildPopHasMatch, true);
    assert.equal(mdCheck.missPopHasReason, true);
    assert.equal(mdCheck.searchedName, 'S20.mp4');
    assert.equal(mdCheck.exeHasExternal, false);
    assert.equal(mdCheck.exePopHasSecurity, true);

    // Live disk change test: create S20.mp4 on disk, click the same chip without re-rendering -> opens immediately!
    fs.writeFileSync(path.join(ws, 'S20.mp4'), Buffer.from([0x00, 0x00, 0x00, 0x18]));
    const liveFlip = await cdp.evalAsync(`(async () => {
      const missBtn = document.querySelector('#aw-test-md-host [data-aw-ref-key="S20.mp4"]');
      missBtn.click();
      await new Promise(r => setTimeout(r, 120));
      const flipped = missBtn.getAttribute('data-aw-openable');
      const openedLen = window.__awTestMdOpened.length;
      window.__awTestMdViewer.destroy();
      document.querySelector('#aw-test-md-host')?.remove();
      return { flipped, openedLen };
    })()`);
    assert.equal(liveFlip.flipped, '1', 'Newly created file must flip chip to openable on click without reloading MD');
    assert.equal(liveFlip.openedLen, 4);

    // 2. Media Studio live 3-tier quality switch & recoveryAnchorSec preservation (no Frame-0 reset!)
    if (ffmpegBin && fs.existsSync(sampleMp4)) {
      const mediaCheck = await cdp.evalAsync(`(async () => {
        const token = ${JSON.stringify(srv.authToken)};
        const vidPath = ${JSON.stringify(sampleMp4)};
        const prep = await fetch('/api/media/prepare', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
          body: JSON.stringify({ path: vidPath, quality: 'balanced' }),
        }).then(r => r.json());

        const host = document.createElement('div');
        host.id = 'aw-test-vid-host';
        host.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#111318;';
        document.body.appendChild(host);

        let savedDefaultQ = '';
        const viewer = window.AnchorWheelDocViewer.mountDocumentViewer(host, prep, {
          mediaPreviewQuality: 'balanced',
          onSwitchMediaQuality: (p, q) => fetch('/api/media/prepare', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
            body: JSON.stringify({ path: p, quality: q }),
          }).then(r => r.json()),
          onPollVideoReady: (p, o) => fetch('/api/media/prepare', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
            body: JSON.stringify({ path: p, quality: o?.quality || 'balanced' }),
          }).then(r => r.json()),
          onSaveDefaultMediaQuality: (q) => { savedDefaultQ = q; },
        });
        const ctrl = viewer.getMediaController();
        const vid = host.querySelector('video.aw-video-el');
        await new Promise((resolve) => {
          if (vid.readyState >= 2) return resolve();
          vid.addEventListener('loadeddata', resolve, { once: true });
          setTimeout(resolve, 4000);
        });

        const initialPreload = vid.getAttribute('preload');
        // Seek to 2.5s and verify stream reload preserves position (never jumps back to 0!)
        vid.currentTime = 2.5;
        await new Promise((r) => {
          vid.addEventListener('seeked', r, { once: true });
          setTimeout(r, 1500);
        });
        const beforeReloadSec = vid.currentTime;
        await ctrl.reloadStream({ forcePlay: false });
        await new Promise((r) => setTimeout(r, 250));
        const afterReloadSec = vid.currentTime;

        // Open quality popover, switch live to 'fast', verify position preserved & preload updated
        host.querySelector('[data-aw-media-act="quality"]').click();
        await new Promise((r) => setTimeout(r, 50));
        const popOpts = document.querySelectorAll('.aw-media-quality-pop [data-aw-q-tier]').length;
        document.querySelector('.aw-media-quality-pop [data-aw-q-tier="fast"]').click();
        await new Promise((r) => setTimeout(r, 350));
        const afterFastQ = ctrl.getQuality();
        const afterFastPreload = vid.preload;
        const afterFastSec = vid.currentTime;

        // Switch live to 'high', verify preload becomes 'auto' and save-default works
        await ctrl.switchQuality('high');
        await new Promise((r) => setTimeout(r, 300));
        const highPreload = vid.preload;
        host.querySelector('[data-aw-media-act="quality"]').click();
        await new Promise((r) => setTimeout(r, 50));
        document.querySelector('.aw-media-quality-pop [data-aw-q-save-default="1"]').click();

        viewer.destroy();
        host.remove();
        return {
          initialPreload,
          beforeReloadSec,
          afterReloadSec,
          popOpts,
          afterFastQ,
          afterFastPreload,
          afterFastSec,
          highPreload,
          savedDefaultQ,
        };
      })()`);

      assert.equal(mediaCheck.initialPreload, 'auto', 'Balanced tier keeps preload="auto" paired with 4MB bounded 206 chunks');
      assert.ok(mediaCheck.beforeReloadSec >= 2.0, `Expected pre-reload time >= 2.0s, got ${mediaCheck.beforeReloadSec}`);
      assert.ok(mediaCheck.afterReloadSec >= 2.0, `Reload recovery must preserve playback position (not jump to Frame 0!), got ${mediaCheck.afterReloadSec}`);
      assert.equal(mediaCheck.popOpts, 3, 'Quality popover must offer 3 tiers');
      assert.equal(mediaCheck.afterFastQ, 'fast');
      assert.equal(mediaCheck.afterFastPreload, 'metadata');
      assert.ok(mediaCheck.afterFastSec >= 2.0, `Live quality switch must preserve timestamp, got ${mediaCheck.afterFastSec}`);
      assert.equal(mediaCheck.highPreload, 'auto');
      assert.equal(mediaCheck.savedDefaultQ, 'high');
    }

    assert.deepEqual(cdp.errors, [], `Expected zero runtime exceptions in headless Chromium, got: ${cdp.errors.join('; ')}`);
  } finally {
    try { wsConn?.close(); } catch {}
    if (chrome) {
      await new Promise((resolve) => {
        const tm = setTimeout(resolve, 2500);
        chrome.once('exit', () => { clearTimeout(tm); resolve(); });
        try { chrome.kill(); } catch { clearTimeout(tm); resolve(); }
      });
    }
    if (srv) await srv.stop().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Headless Chromium E2E: Mode 1 native_enhancer clicking MD 插件预览 mounts cleanly with hover preview, ref click & mount-error fallback', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Chrome/Edge browser available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-e2e-mode1-md-'));
  const ws = path.join(tmpRoot, 'ws');
  const dataDir = path.join(tmpRoot, 'data');
  const userDataDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(path.join(ws, '_backup_v9'), { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  const pngA = path.join(ws, 'S20_图1_首帧_clean.png');
  const demoMp4 = path.join(ws, 'demo_ref.mp4');
  const guideMd = path.join(ws, '00_手操替换指南与提示词.md');
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  fs.writeFileSync(pngA, tinyPng);
  fs.writeFileSync(demoMp4, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]));
  const fillerParagraphs = Array.from(
    { length: 42 },
    (_, i) => `### 第 ${i + 1} 节镜头检查\n\n这是第 ${i + 1} 段用于验证长文档滚动位置记忆与轮盘母页瞬时回跳的详细核查说明正文。`
  );
  fs.writeFileSync(
    guideMd,
    [
      '# 手操替换指南与提示词',
      '- 首帧图：`S20_图1_首帧_clean.png`',
      '- 音画参考：`demo_ref.mp4`',
      '- 备份目录：`_backup_v9`',
      '- 未生成视频：`S20.mp4`',
      '',
      ...fillerParagraphs,
    ].join('\n'),
    'utf8'
  );

  const idx = new BacklinkIndex({ workspaceRoots: [ws], scanWorkspace: true, scanArtifacts: false });
  idx.rescan({ force: true });
  const renderedDoc = renderDocument(guideMd, { backlinkIndex: idx, workspaceRoots: [ws] });
  assert.equal(renderedDoc.ok, true);

  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
  const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
  const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
  const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
  const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'ae_tree.js'), 'utf8');
  const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'settings_modal.js'), 'utf8');
  const mdJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'markdown_render.js'), 'utf8');
  const mediaStudioJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'media_studio.js'), 'utf8');
  const docViewerJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'doc_viewer.js'), 'utf8');
  const nativeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'native', 'native_enhancer.js'), 'utf8');

  let chrome = null;
  let wsConn = null;
  try {
    chrome = spawn(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-default-apps',
        `--user-data-dir=${userDataDir}`,
        '--remote-debugging-port=0',
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const cdpPort = await waitForPortFile(userDataDir, 12000);
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const target = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl) || pages[0];
    assert.ok(target, 'Headless Chromium page target must exist');

    wsConn = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      wsConn.addEventListener('open', resolve, { once: true });
      wsConn.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(wsConn);
    await cdp.send('Runtime.enable');

    const mdFileUri = pathToFileURL(guideMd).href;
    const res = await cdp.evalAsync(`(async () => {
      document.body.innerHTML = \`
        <div id="root">
          <div data-testid="aux-pane-split" style="display:flex;width:1280px;height:800px">
            <div style="width:420px"></div>
            <div style="flex:1;min-width:0">
              <div class="flex flex-col browser-hole-ancestor" style="height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden">
                <div id="native-tabbar" style="height:36px;flex:0 0 36px;display:flex"><div class="agy-aux-tab">MD Tab</div></div>
                <div id="native-content" style="flex:1;min-height:0;position:relative;display:flex;flex-direction:column;overflow:hidden">
                  <div class="group/file-row" style="height:34px;flex:0 0 34px;display:flex"><button data-testid="more-actions-overflow">...</button></div>
                  <div id="native-body" style="flex:1;min-height:0;position:relative;display:flex;flex-direction:column;overflow:hidden"><div id="official-md">官方预览正文</div></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const mdUri = ${JSON.stringify(mdFileUri)};
      const cid = '77777777-1111-2222-3333-444444444444';
      const dispatchedTabs = [];
      const listeners = new Set();
      const state = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + mdUri,
              tabs: [{ id: 'file__' + mdUri, content: { type: 'fileView', fileView: { fileUri: mdUri } } }],
            },
          },
        },
        workspace: { roots: [${JSON.stringify(ws)}] },
      };
      const reduxStore = {
        getState: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (act) => {
          dispatchedTabs.push(act);
          const pane = state.sidePanelV2.conversationPanes[cid];
          if (act.type === 'sidePanelV2/setContent' && act.payload?.content) {
            const uri = act.payload.content.fileView?.fileUri || act.payload.content.directoryView?.directoryUri || '';
            const id = 'file__' + uri;
            if (!pane.tabs.some((t) => t.id === id)) {
              pane.tabs.push({ id, content: act.payload.content });
            }
            if (!act.payload.background) pane.activeTabId = id;
            for (const fn of listeners) fn();
          } else if (act.type === 'sidePanelV2/setActiveTab' && act.payload?.tabId) {
            pane.activeTabId = act.payload.tabId;
            for (const fn of listeners) fn();
          }
        },
      };
      document.getElementById('root').__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: { memoizedProps: { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) }, child: null, sibling: null },
        sibling: null,
      };

      const mockSettings = {
        theme: 'obsidian',
        hoverPreviewEnabled: true,
        hoverPreviewDelayMs: 20,
        richDocPreviewEnabled: true,
        richDocAutoStrategy: 'manual_only',
        mediaPreviewEnabled: true,
        mediaPreviewStrategy: 'always_plugin',
        tabTriggerEnabled: true,
        tabMode: 'bilateral_wheel',
        tabTriggerAction: 'toggle',
        tabCustomHotkey: 'Tab',
        tabCloseOnSelect: true,
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };
      const preRendered = ${JSON.stringify(renderedDoc)};
      const guidePathNorm = ${JSON.stringify(guideMd)};
      let previewFetchCount = 0;
      let renderDocCalls = 0;
      let renderDocDelayMs = 0;
      let mutateMdOnNextRender = false;

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let resp = { ok: true };
        let delay = 0;
        if (req.action === 'getBoot') resp = { ok: true, version: '0.17.1', settings: mockSettings, session: mockSession };
        else if (req.action === 'getBacklinks') {
          const isMd = /\\.md$/i.test(String(req.path || ''));
          resp = { ok: true, path: req.path, backlinks: [], outlinks: isMd ? (preRendered.refs || []) : [] };
        } else if (req.action === 'getNavContext') {
          const isVid = /demo_ref\\.mp4$/i.test(String(req.path || ''));
          resp = isVid
            ? {
                ok: true,
                activePath: req.path,
                current: { path: req.path, title: 'demo_ref.mp4', isDirectory: false, children: [] },
                ancestors: [{ path: guidePathNorm, title: '00_手操替换指南与提示词.md', isDirectory: false }],
                parent: { path: guidePathNorm, title: '00_手操替换指南与提示词.md', isDirectory: false },
                categories: [],
              }
            : {
                ok: true,
                activePath: req.path,
                current: { path: req.path, title: '00_手操替换指南与提示词.md', isDirectory: false, children: [] },
                ancestors: [],
                parent: null,
                categories: [],
              };
        } else if (req.action === 'renderDocument') {
          renderDocCalls++;
          delay = renderDocDelayMs;
          if (mutateMdOnNextRender) {
            mutateMdOnNextRender = false;
            resp = {
              ...preRendered,
              mtimeMs: (preRendered.mtimeMs || 1000) + 5000,
              text: preRendered.text + '\\n\\n### 磁盘新增尾注\\n\\n后台刷新后新增段落。',
            };
          } else {
            resp = preRendered;
          }
        } else if (req.action === 'prepareVideo') {
          resp = {
            ok: true, format: 'video', formatLabel: 'MP4 视频', badge: 'MP4', ext: 'mp4',
            path: req.path, title: 'demo_ref.mp4', autoRender: true, ffmpegAvailable: true,
            strategy: 'direct', ready: true, preparing: false, streamUrl: '',
            videoMeta: { width: 1280, height: 720, duration: 7, durationText: '0:07', fps: 24, videoCodec: 'h264', audioCodec: '', hasAudio: false, hasAlpha: false },
            meta: { statsLabel: '1280×720 · 24 fps' }, warnings: [],
          };
        } else if (req.action === 'getMediaWaveform') resp = { ok: true, empty: true, hasAudio: false, peaks: [] };
        else if (req.action === 'getVideoSprite') resp = { ok: false };
        else if (req.action === 'loadMediaAnnotations') resp = { ok: true, record: { annotations: [] } };
        else if (req.action === 'resolveMdRef') {
          const hit = preRendered.refMap?.[req.rawTarget] || null;
          resp = { ok: true, ref: hit };
        } else if (req.action === 'getPreview') {
          previewFetchCount++;
          resp = { ok: true, kind: 'image', title: 'S20_图1_首帧_clean.png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, resp), delay);
      };

      window.__agAnchorWheelBoot = { version: '0.17.0', settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      const waitFor = async (fn, ms = 2000) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const v = fn();
          if (v) return v;
          await new Promise((r) => setTimeout(r, 25));
        }
        return fn();
      };

      const mdBtn = await waitFor(() => document.querySelector('[data-aw-role="doc-preview-btn"]'));
      const mdBtnLabel = mdBtn?.textContent || '';
      mdBtn.click();

      // Must mount Markdown Plugin Preview cleanly (NEVER stay stuck on loading card!)
      const mdArticle = await waitFor(() => document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"] article.aw-md-doc'));
      const loadingStillThere = Boolean(document.querySelector('.aw-doc-loading-card'));
      const mdBtnHiddenAfterMount = !document.querySelector('[data-aw-role="doc-preview-btn"]');

      // Backend sync with richDocAutoStrategy='manual_only' must NOT close a manually opened MD Plugin Preview
      window.__agAnchorWheel.onBackendSync({ settings: { ...mockSettings } });
      await new Promise((r) => setTimeout(r, 40));
      const stayedOpenAfterManualOnlySync = Boolean(document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"]'));

      // Hover an openable PNG chip -> exercises mdPreviewCtrl + getTheme() with zero ReferenceError!
      const pngChip = document.querySelector('[data-aw-ref-key="S20_图1_首帧_clean.png"]');
      pngChip?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      const previewCardMounted = Boolean(await waitFor(() => document.querySelector('.aw-preview-card'), 800));
      pngChip?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));

      // Click missing file -> diagnostic popover opens with exact reason
      const missChip = document.querySelector('[data-aw-ref-key="S20.mp4"]');
      missChip?.click();
      const missPop = await waitFor(() => document.querySelector('.aw-md-ref-popover'), 800);
      const missPopHasReason = (missPop?.textContent || '').includes('本地未找到');

      // FULL ROUND-TRIP (exact user video bug repro + scroll position preservation!):
      // 0. User scrolls down inside MD Plugin Preview before clicking the video chip!
      const mdScroll1 = document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"] .aw-doc-scroll');
      const maxScrollable = Math.max(0, (mdScroll1?.scrollHeight || 0) - (mdScroll1?.clientHeight || 0));
      const desiredScrollTop = Math.min(520, Math.max(200, Math.floor(maxScrollable * 0.6)));
      if (mdScroll1) {
        mdScroll1.scrollTop = desiredScrollTop;
        mdScroll1.dispatchEvent(new Event('scroll'));
      }
      await new Promise((r) => setTimeout(r, 30));
      const actualBeforeLeaveScroll = Math.round(mdScroll1?.scrollTop || 0);

      // 1. Click demo_ref.mp4 inside MD Plugin Preview -> jumps to Video Media Studio cleanly!
      document.querySelector('[data-aw-ref-key="demo_ref.mp4"]')?.click();
      const vidMounted = Boolean(await waitFor(() => document.querySelector('.aw-doc-viewer[data-aw-doc-format="video"]'), 1500));
      const mdClosedOnVideo = !document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"]');
      const vidStripLinksGone = !document.querySelector('#aw-native-strip')?.textContent?.includes('链接 4');

      // 2. Delay renderDocument RPC by 140ms & watch for ANY loading flash when returning via Bilateral Wheel Mother Page!
      renderDocDelayMs = 140;
      let sawLoadingFlashOnReturn = false;
      const flashObs = new MutationObserver(() => {
        if (document.querySelector('.aw-doc-loading-card')) sawLoadingFlashOnReturn = true;
      });
      flashObs.observe(document.body, { childList: true, subtree: true });

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
      const parentArc1 = await waitFor(() => document.querySelector('.aw-bi-parent-arc:not([data-empty="1"])'), 1000);
      parentArc1?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const returnedToStickyMd = Boolean(await waitFor(() => document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"]'), 1500));
      await new Promise((r) => setTimeout(r, 220));
      flashObs.disconnect();
      const videoGoneAfterWheelBack = !document.querySelector('.aw-doc-viewer[data-aw-doc-format="video"]');
      const restoredScrollImmediate = Math.round(
        document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"] .aw-doc-scroll')?.scrollTop || 0
      );

      // 2b. Verify silent background disk-change refresh ALSO preserves scroll position (never jumps to top!)
      const vidTabForRefresh = state.sidePanelV2.conversationPanes[cid].tabs.find((t) => /demo_ref\\.mp4/i.test(t.id));
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: vidTabForRefresh.id } });
      await waitFor(() => document.querySelector('.aw-doc-viewer[data-aw-doc-format="video"]'), 1500);
      mutateMdOnNextRender = true;
      renderDocDelayMs = 80;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
      const parentArcRefresh = await waitFor(() => document.querySelector('.aw-bi-parent-arc:not([data-empty="1"])'), 1000);
      parentArcRefresh?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const sawLiveDiskUpdate = Boolean(
        await waitFor(() => (document.querySelector('.aw-md-doc')?.textContent || '').includes('磁盘新增尾注'), 1500)
      );
      await new Promise((r) => setTimeout(r, 90));
      const scrollAfterLiveDiskRefresh = Math.round(
        document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"] .aw-doc-scroll')?.scrollTop || 0
      );
      renderDocDelayMs = 0;

      // 3. Click 官方预览 -> unsticks MD Plugin Preview & restores MD 插件预览 button
      document.querySelector('[data-aw-doc-act="raw"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const restoredBtnAfterRaw = Boolean(document.querySelector('[data-aw-role="doc-preview-btn"]'));

      // 4. Switch to demo_ref.mp4 again, then wheel Mother Page back to MD -> Video overlay MUST close & MD stays in Official Preview (not sticky)!
      const vidTab = state.sidePanelV2.conversationPanes[cid].tabs.find((t) => /demo_ref\\.mp4/i.test(t.id));
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: vidTab.id } });
      await waitFor(() => document.querySelector('.aw-doc-viewer[data-aw-doc-format="video"]'), 1500);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
      const parentArc2 = await waitFor(() => document.querySelector('.aw-bi-parent-arc:not([data-empty="1"])'), 1000);
      parentArc2?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 220));
      const videoGoneInOfficialMode = !document.querySelector('.aw-doc-viewer[data-aw-doc-format="video"]');
      const stayedOfficialAfterDismiss =
        !document.querySelector('.aw-doc-viewer[data-aw-doc-format="markdown"]') &&
        Boolean(document.querySelector('[data-aw-role="doc-preview-btn"]'));

      // Simulate an unexpected mount exception -> must render actionable error card instead of freezing on loading!
      const origMount = window.AnchorWheelDocViewer.mountDocumentViewer;
      window.AnchorWheelDocViewer.mountDocumentViewer = () => { throw new Error('simulated_mount_boom'); };
      document.querySelector('[data-aw-role="doc-preview-btn"]')?.click();
      const errCard = await waitFor(() => document.querySelector('#aw-doc-err-retry'), 1000);
      const errCardText = document.querySelector('.aw-doc-loading-card')?.textContent || '';
      window.AnchorWheelDocViewer.mountDocumentViewer = origMount;

      try { window.__agAnchorWheel?.destroy?.(); } catch {}
      return {
        mdBtnLabel,
        mounted: Boolean(mdArticle),
        loadingStillThere,
        mdBtnHiddenAfterMount,
        stayedOpenAfterManualOnlySync,
        previewFetchCount,
        previewCardMounted,
        missPopHasReason,
        actualBeforeLeaveScroll,
        vidMounted,
        mdClosedOnVideo,
        vidStripLinksGone,
        sawLoadingFlashOnReturn,
        returnedToStickyMd,
        videoGoneAfterWheelBack,
        restoredScrollImmediate,
        sawLiveDiskUpdate,
        scrollAfterLiveDiskRefresh,
        restoredBtnAfterRaw,
        videoGoneInOfficialMode,
        stayedOfficialAfterDismiss,
        hasErrRetryBtn: Boolean(errCard),
        errCardHasReason: errCardText.includes('simulated_mount_boom'),
      };
    })()`);

    assert.equal(res.mdBtnLabel, 'MD 插件预览');
    assert.equal(res.mounted, true, 'Clicking MD 插件预览 must mount Markdown viewer cleanly');
    assert.equal(res.loadingStillThere, false, 'Loading card must disappear after mount');
    assert.equal(res.mdBtnHiddenAfterMount, true, 'MD 插件预览 button must hide once overlay is active');
    assert.equal(res.stayedOpenAfterManualOnlySync, true, 'manual_only sync must not close manually opened MD preview');
    assert.equal(res.previewCardMounted, true, 'Hover preview controller must mount using module-scoped getTheme()');
    assert.ok(res.previewFetchCount >= 1);
    assert.equal(res.missPopHasReason, true);
    assert.ok(res.actualBeforeLeaveScroll >= 200, `Test MD must scroll past 200px before leaving, got ${res.actualBeforeLeaveScroll}`);
    assert.equal(res.vidMounted, true, 'Clicking video chip in MD Plugin Preview must mount Video Media Studio');
    assert.equal(res.mdClosedOnVideo, true, 'MD overlay must close when switching to video');
    assert.equal(res.vidStripLinksGone, true, 'Status strip must refresh links for video instead of keeping stale MD outlinks');
    assert.equal(res.sawLoadingFlashOnReturn, false, 'Returning to previously opened MD mother page must restore instantly without loading-card flash');
    assert.equal(res.returnedToStickyMd, true, 'Wheel Mother Page back to MD must seamlessly restore sticky MD Plugin Preview');
    assert.equal(res.videoGoneAfterWheelBack, true, 'Video overlay MUST be destroyed when wheel returns to MD mother page');
    assert.ok(
      Math.abs(res.restoredScrollImmediate - res.actualBeforeLeaveScroll) <= 6,
      `Expected wheel return to preserve scrollTop ~${res.actualBeforeLeaveScroll}, got ${res.restoredScrollImmediate}`
    );
    assert.equal(res.sawLiveDiskUpdate, true, 'Background freshness check must seamlessly apply live disk updates');
    assert.ok(
      Math.abs(res.scrollAfterLiveDiskRefresh - res.actualBeforeLeaveScroll) <= 6,
      `Live disk refresh must preserve scrollTop ~${res.actualBeforeLeaveScroll}, got ${res.scrollAfterLiveDiskRefresh}`
    );
    assert.equal(res.restoredBtnAfterRaw, true);
    assert.equal(res.videoGoneInOfficialMode, true, 'Video overlay MUST also close when returning to an MD tab in Official Preview');
    assert.equal(res.stayedOfficialAfterDismiss, true, 'Dismissing MD Plugin Preview must unstick it and stay in Official Preview');
    assert.equal(res.hasErrRetryBtn, true, 'Mount exception must show actionable recovery card');
    assert.equal(res.errCardHasReason, true);
    assert.deepEqual(cdp.errors, [], `Expected zero runtime exceptions in Mode 1 MD preview E2E, got: ${cdp.errors.join('; ')}`);
  } finally {
    try { wsConn?.close(); } catch {}
    if (chrome) {
      await new Promise((resolve) => {
        const tm = setTimeout(resolve, 2500);
        chrome.once('exit', () => { clearTimeout(tm); resolve(); });
        try { chrome.kill(); } catch { clearTimeout(tm); resolve(); }
      });
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
