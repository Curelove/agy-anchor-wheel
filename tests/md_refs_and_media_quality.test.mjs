import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

const MarkdownMod = globalThis.AnchorWheelMarkdown;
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

    // Real HTTP 206 bounded chunk check on 5MB file: fast -> 2MB, balanced -> 4MB, high -> 5MB (full)
    const token = new URL(prepFast.relStreamUrl, base).searchParams.get('token');
    const rFast = await fetch(`${base}/api/media/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(bigMp4)}&mode=direct&quality=fast`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(rFast.status, 206);
    assert.equal(rFast.headers.get('content-range'), `bytes 0-${2 * 1024 * 1024 - 1}/${5 * 1024 * 1024}`);
    await rFast.arrayBuffer();

    const rBal = await fetch(`${base}/api/media/stream?token=${encodeURIComponent(token)}&path=${encodeURIComponent(bigMp4)}&mode=direct&quality=balanced`, {
      headers: { Range: 'bytes=0-' },
    });
    assert.equal(rBal.status, 206);
    assert.equal(rBal.headers.get('content-range'), `bytes 0-${4 * 1024 * 1024 - 1}/${5 * 1024 * 1024}`);
    await rBal.arrayBuffer();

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
