import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { StateStore, DEFAULT_SETTINGS, sanitizeSettings } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { FfmpegManager, getManagedBinDir, resolveFfmpegPlatformSpec } from '../sidecars/anchor_wheel/backend/ffmpeg_manager.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import '../sidecars/anchor_wheel/shared/nav_shared.js';
import '../sidecars/anchor_wheel/shared/media_studio.js';

const NavShared = globalThis.AnchorWheelNavShared;
const MediaStudio = globalThis.AnchorWheelMediaStudio;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8')).version;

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
  while (Date.now() - start < timeoutMs) {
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
        this.errors.push(msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Runtime exception');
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

test('Round 2 Contract A/B/D: StateStore defaults, sanitization, and PRESET_CATEGORY_TEMPLATES lossless add/complete', () => {
  assert.equal(DEFAULT_SETTINGS.explicitThemePanelScope, 'controls_only');
  assert.equal(DEFAULT_SETTINGS.videoWheelZoomEnabled, true);
  assert.equal(DEFAULT_SETTINGS.uiClickMotionEnabled, false);

  const sanitizedDefault = sanitizeSettings({});
  assert.equal(sanitizedDefault.explicitThemePanelScope, 'controls_only');
  assert.equal(sanitizedDefault.videoWheelZoomEnabled, true);
  assert.equal(sanitizedDefault.uiClickMotionEnabled, false);

  const sanitizedExplicit = sanitizeSettings({
    explicitThemePanelScope: 'full_panel',
    videoWheelZoomEnabled: false,
    uiClickMotionEnabled: true,
  });
  assert.equal(sanitizedExplicit.explicitThemePanelScope, 'full_panel');
  assert.equal(sanitizedExplicit.videoWheelZoomEnabled, false);
  assert.equal(sanitizedExplicit.uiClickMotionEnabled, true);

  const sanitizedInvalid = sanitizeSettings({ explicitThemePanelScope: 'weird_value' });
  assert.equal(sanitizedInvalid.explicitThemePanelScope, 'controls_only');

  // Preset category templates
  assert.equal(Array.isArray(NavShared.PRESET_CATEGORY_TEMPLATES), true);
  assert.ok(NavShared.PRESET_CATEGORY_TEMPLATES.length >= 9);

  // Simulate legacy 3-category user config (image, video, doc) without audio or code (other is implicit)
  const legacyRules = [
    { id: 'image', label: '图片', extensions: ['png', 'jpg'] },
    { id: 'video', label: '视频', extensions: ['mp4', 'mov'] },
    { id: 'doc', label: '文档', extensions: ['md', 'txt', 'js', 'py'] },
  ];

  const imgTpl = NavShared.PRESET_CATEGORY_TEMPLATES.find((t) => t.id === 'images');
  const audioTpl = NavShared.PRESET_CATEGORY_TEMPLATES.find((t) => t.id === 'audio');
  const codeTpl = NavShared.PRESET_CATEGORY_TEMPLATES.find((t) => t.id === 'code');

  // Images has missing extensions -> 'partial'
  const imgStatus = NavShared.computePresetCategoryStatus(legacyRules, imgTpl);
  assert.equal(imgStatus.status, 'partial');
  assert.ok(imgStatus.missingExts.includes('webp'));

  // Audio doesn't exist yet -> 'missing'
  const audioStatus = NavShared.computePresetCategoryStatus(legacyRules, audioTpl);
  assert.equal(audioStatus.status, 'missing');

  // Apply complete to images -> merges missing exts without creating duplicate category
  const afterImg = NavShared.applyPresetCategoryToRules(legacyRules, imgTpl.id);
  assert.equal(afterImg.ok, true);
  assert.equal(afterImg.mode, 'completed');
  assert.equal(afterImg.rules.length, 3);
  assert.ok(afterImg.rules[0].extensions.includes('webp'));
  assert.equal(NavShared.computePresetCategoryStatus(afterImg.rules, imgTpl).status, 'complete');

  // Apply add for code -> creates new category AND strips duplicate js/py from doc
  const afterCode = NavShared.applyPresetCategoryToRules(afterImg.rules, codeTpl.id);
  assert.equal(afterCode.ok, true);
  assert.equal(afterCode.mode, 'added');
  assert.equal(afterCode.rules.length, 4);
  const docAfter = afterCode.rules.find((r) => r.id === 'doc');
  assert.equal(docAfter.extensions.includes('js'), false);
  assert.equal(docAfter.extensions.includes('py'), false);
  assert.equal(docAfter.extensions.includes('md'), true);

  // Respect max 8 custom categories
  const fullRules = Array.from({ length: 8 }, (_, i) => ({
    id: `custom_${i}`,
    label: `自定义${i}`,
    extensions: [`x${i}`],
  }));
  const capped = NavShared.applyPresetCategoryToRules(fullRules, audioTpl.id);
  assert.equal(capped.ok, false);
  assert.equal(capped.reason, 'max_reached');
});

test('Round 2 Contract E: FfmpegManager streaming gzip download, verification, cancel, remove, and WebAudio waveform extractor', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-ffmgr-test-'));
  const spec = resolveFfmpegPlatformSpec();
  assert.ok(spec && spec.supported && spec.ffmpegAsset && spec.ffmpegName);

  const mockBinPayload = Buffer.from('#!/bin/sh\necho "ffmpeg version 6.1.1-mock"\n', 'utf8');
  const mockGzPayload = zlib.gzipSync(mockBinPayload);
  const mockGzSha256 = crypto.createHash('sha256').update(mockGzPayload).digest('hex');
  const mockShaMap = { [spec.ffmpegAsset]: mockGzSha256 };
  let slowMode = false;

  const server = http.createServer((req, res) => {
    if (req.url === `/${spec.ffmpegAsset}`) {
      if (slowMode) {
        res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(mockGzPayload.length * 4) });
        res.write(mockGzPayload.subarray(0, 8));
        const timer = setTimeout(() => {
          try { res.end(); } catch {}
        }, 5000);
        req.on('close', () => clearTimeout(timer));
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/gzip',
        'Content-Length': String(mockGzPayload.length),
      });
      res.end(mockGzPayload);
      return;
    }
    // Optional ffprobe intentionally returns 404 to test graceful skip
    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    let managedInstalled = false;
    const changeEvents = [];
    const mgr = new FfmpegManager({
      dataDir: tmpDir,
      baseUrl,
      expectedSha256Map: mockShaMap,
      detectBinaries: ({ dataDir }) => {
        const managedPath = path.join(getManagedBinDir(dataDir), spec.ffmpegName);
        if (fs.existsSync(managedPath)) {
          managedInstalled = true;
          return {
            ffmpegBin: managedPath,
            ffprobeBin: null,
            hasFfmpeg: true,
            hasFfprobe: false,
            source: 'managed',
            managedDir: getManagedBinDir(dataDir),
            systemFfmpegBin: null,
            managedFfmpegBin: managedPath,
          };
        }
        managedInstalled = false;
        return {
          ffmpegBin: null,
          ffprobeBin: null,
          hasFfmpeg: false,
          hasFfprobe: false,
          source: 'missing',
          managedDir: getManagedBinDir(dataDir),
          systemFfmpegBin: null,
          managedFfmpegBin: null,
        };
      },
      verifyBinary: async (binPath) => ({
        ok: fs.existsSync(binPath) && fs.readFileSync(binPath, 'utf8').includes('6.1.1-mock'),
        versionLine: 'ffmpeg version 6.1.1-mock',
      }),
      onChanged: (st) => changeEvents.push(st.available),
    });

    // 1. Initial status: missing
    const st0 = mgr.getStatus({ force: true });
    assert.equal(st0.available, false);
    assert.equal(st0.source, 'missing');
    assert.equal(st0.supported, true);

    // 2. Streaming download -> gunzip -> verify -> atomic install
    const startRes = mgr.startDownload();
    assert.equal(startRes.ok, true);
    const doneRes = await mgr.waitForDownload();
    assert.equal(doneRes.ok, true);
    const stAfterDl = mgr.getStatus({ force: true });
    assert.equal(stAfterDl.available, true);
    assert.equal(stAfterDl.source, 'managed');
    assert.ok(stAfterDl.managedBytes > 0);
    assert.equal(managedInstalled, true);
    assert.ok(fs.existsSync(path.join(getManagedBinDir(tmpDir), spec.ffmpegName)));
    assert.equal(changeEvents.includes(true), true);

    // 3. Remove managed binary
    const rmRes = mgr.removeManaged();
    assert.equal(rmRes.ok, true);
    assert.equal(rmRes.status.available, false);
    assert.equal(fs.existsSync(path.join(getManagedBinDir(tmpDir), spec.ffmpegName)), false);
    assert.equal(changeEvents.includes(false), true);

    // 4. Cancel in-flight download
    slowMode = true;
    mgr.startDownload();
    await new Promise((r) => setTimeout(r, 80));
    const cancelRes = mgr.cancelDownload();
    assert.equal(cancelRes.ok, true);
    await mgr.waitForDownload();
    const stAfterCancel = mgr.getStatus({ force: true });
    assert.equal(stAfterCancel.available, false);
    const leftParts = fs.readdirSync(getManagedBinDir(tmpDir)).filter((n) => n.endsWith('.part'));
    assert.equal(leftParts.length, 0);

    // 5. Reject corrupted binary failing verifyBinary
    slowMode = false;
    const badMgr = new FfmpegManager({
      dataDir: tmpDir,
      baseUrl,
      expectedSha256Map: mockShaMap,
      detectBinaries: ({ dataDir }) => ({
        ffmpegBin: null,
        ffprobeBin: null,
        hasFfmpeg: false,
        hasFfprobe: false,
        source: 'missing',
        managedDir: getManagedBinDir(dataDir),
        systemFfmpegBin: null,
        managedFfmpegBin: null,
      }),
      verifyBinary: async () => ({ ok: false, error: 'corrupted mock binary' }),
    });
    badMgr.startDownload();
    await badMgr.waitForDownload();
    const badSt = badMgr.getStatus({ force: true });
    assert.equal(badSt.available, false);
    assert.ok(badSt.error.length > 0);

    // 6. Browser WebAudio waveform extractor unit test
    const sampleRate = 8000;
    const length = 8000; // 1.0 sec
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      left[i] = Math.sin((i / sampleRate) * Math.PI * 440) * 0.8;
      right[i] = Math.cos((i / sampleRate) * Math.PI * 220) * 0.4;
    }
    const fakeAudioBuffer = {
      duration: 1.0,
      sampleRate,
      numberOfChannels: 2,
      length,
      getChannelData: (ch) => (ch === 0 ? left : right),
    };
    const wf = MediaStudio.extractWaveformFromAudioBuffer(fakeAudioBuffer, 128);
    assert.equal(wf.ok, true);
    assert.equal(wf.source, 'browser_webaudio');
    assert.equal(wf.channels, 2);
    assert.equal(wf.peaks.length, 128);
    assert.equal(wf.peaksL.length, 128);
    assert.equal(wf.peaksR.length, 128);
    assert.ok(Math.max(...wf.peaks) > 0.5);

    // 7. Also verify HTTP /api/ffmpeg/status and /api/status include ffmpegStatus
    const inst = await startServer({
      standalone: true,
      noCdp: true,
      noUpdateCheck: true,
      port: 0,
      dataDir: path.join(tmpDir, 'srv-data'),
      workspaceRoots: [tmpDir],
      brainDir: path.join(tmpDir, 'brain'),
    });
    try {
      const authHeaders = { 'X-Sidecar-Token': inst.authToken };
      const ffApi = await (await fetch(`http://127.0.0.1:${inst.port}/api/ffmpeg/status`, { headers: authHeaders })).json();
      assert.equal(ffApi.ok, true);
      assert.equal(typeof ffApi.available, 'boolean');
      assert.ok(['system', 'managed', 'missing'].includes(ffApi.source));

      const stApi = await (await fetch(`http://127.0.0.1:${inst.port}/api/status`, { headers: authHeaders })).json();
      assert.equal(stApi.ok, true);
      assert.ok(stApi.ffmpegStatus && typeof stApi.ffmpegStatus.available === 'boolean');
    } finally {
      await inst.stop();
    }
  } finally {
    await new Promise((r) => server.close(r));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Round 2 Contract A/B/C/D/E Headless E2E: lossless composer append, wheel zoom + 1:1 reset, multi-frame annotation, and settings guards', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r2-e2e-'));
  const profileDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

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

  let browserProc = null;
  let ws = null;

  try {
    browserProc = spawn(
      exe,
      [
        '--headless=new',
        '--disable-gpu',
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages',
        '--disable-sync',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-default-apps',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const port = await waitForPortFile(profileDir);
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = pages.find((p) => p.type === 'page') || pages[0];
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

    const res = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '22222222-3333-4444-5555-666666666666';
      const vidUri = 'file:///c%3A/Users/demo/portrait_shot.mp4';

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + vidUri,
              tabs: [
                {
                  id: 'file__' + vidUri,
                  content: { type: 'fileView', fileView: { fileUri: vidUri, cascadeId: cid } },
                  isPreview: false,
                },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const reduxStore = {
        getState: () => storeState,
        subscribe: () => () => {},
        dispatch: () => {},
      };
      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };
      root.__reactContainer$test = {
        memoizedProps: { store: reduxStore, value: browserCtx, router: { navigate: () => Promise.resolve(), buildLocation: () => ({}) } },
        child: null,
        sibling: null,
      };

      // Build rich contenteditable composer pre-filled with existing text + @entity-pill
      const chatBox = document.createElement('div');
      chatBox.setAttribute('data-testid', 'agent-input-box');
      const ce = document.createElement('div');
      ce.setAttribute('contenteditable', 'true');
      ce.style.cssText = 'width:320px;min-height:60px;padding:6px;border:1px solid #444;';
      const pEl = document.createElement('p');
      pEl.appendChild(document.createTextNode('请帮我核对这段镜头 '));
      const pill = document.createElement('span');
      pill.setAttribute('data-testid', 'entity-pill');
      pill.setAttribute('contenteditable', 'false');
      pill.textContent = '@storyboard.md';
      pEl.appendChild(pill);
      pEl.appendChild(document.createTextNode(' 以及背景颜色'));
      ce.appendChild(pEl);
      chatBox.appendChild(ce);
      root.appendChild(chatBox);

      // Right pane with dead binary preview so Mode 1 auto-renders video studio
      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const right = document.createElement('div');
      right.style.cssText = 'width:680px;height:780px;display:flex;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:680px;height:780px;display:flex;flex-direction:column;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars shrink-0 flex items-center';
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'position:relative;flex:1;min-height:680px;';
      const dead = document.createElement('div');
      dead.setAttribute('data-testid', 'binary-file-no-preview');
      dead.textContent = 'Preview is not available';
      contentWrap.appendChild(dead);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.appendChild(right);
      root.appendChild(aux);

      // Build a real in-memory canvas frame via captureStream / static PNG data so video renders deterministically
      window.__capturedPayloads = [];
      let mockFfmpegStatus = {
        ok: true,
        available: false,
        source: 'missing',
        supported: true,
        managedBytes: 0,
        downloading: false,
        step: '',
        percent: 0,
        downloadedBytes: 0,
        totalBytes: 0,
        error: '',
      };
      let mockSettings = {
        theme: 'auto',
        explicitThemePanelScope: 'controls_only',
        videoWheelZoomEnabled: true,
        uiClickMotionEnabled: false,
        mediaPreviewEnabled: true,
        mediaPreviewStrategy: 'always_plugin',
        richDocAutoPreview: true,
        videoPreviewAnimated: true,
        autoCheckUpdates: false,
        categoryRules: [
          { id: 'image', label: '图片', extensions: ['png', 'jpg'] },
          { id: 'video', label: '视频', extensions: ['mp4', 'mov'] },
          { id: 'doc', label: '文档', extensions: ['md', 'txt'] },
        ],
      };
      const mockSession = {
        groups: [],
        activeGroupId: null,
        history: { entries: [], index: -1 },
        recentlyEvicted: [],
        lineage: { parentByKey: {} },
      };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        setTimeout(() => {
          let reply = { ok: true, session: mockSession };
          if (req.action === 'getBoot') {
            reply = {
              ok: true,
              version: ${JSON.stringify(PLUGIN_VERSION)},
              settings: mockSettings,
              session: mockSession,
              ffmpegStatus: mockFfmpegStatus,
            };
          } else if (req.action === 'updateSettings') {
            mockSettings = { ...mockSettings, ...(req.settings || {}) };
            reply = { ok: true, settings: mockSettings };
          } else if (req.action === 'getFfmpegStatus') {
            reply = mockFfmpegStatus;
          } else if (req.action === 'prepareVideo') {
            reply = {
              ok: true,
              format: 'video',
              path: req.path,
              title: 'portrait_shot.mp4',
              badge: 'MP4',
              status: 'ready',
              direct: true,
              width: 1080,
              height: 1920,
              fps: 30,
              durationSec: 6.0,
              videoCodec: 'h264',
              audioCodec: 'aac',
              hasAlpha: false,
              hasFfmpeg: false,
              sizeBytes: 204800,
              streamUrl: '',
            };
          } else if (req.action === 'readMediaBlob') {
            reply = { ok: false, error: 'noop' };
          } else if (req.action === 'captureVideoFrame') {
            window.__capturedPayloads.push(req);
            const idx = window.__capturedPayloads.length;
            reply = {
              ok: true,
              capturePath: 'C:\\\\temp\\\\cap_' + idx + '_' + (req.tag || 'frame') + '.png',
              fileName: 'cap_' + idx + '.png',
            };
          } else if (req.action === 'getBacklinks') {
            reply = { ok: true, path: req.path, backlinks: [], outlinks: [] };
          } else if (req.action === 'getNavContext') {
            reply = { ok: true, current: { path: req.path, title: 'portrait_shot.mp4', isDirectory: false }, ancestors: [], children: [], groupedChildren: [] };
          }
          window.__agAnchorWheelResolve?.(req.id, reply);
        }, 0);
      };

      window.__agAnchorWheelBoot = {
        version: ${JSON.stringify(PLUGIN_VERSION)},
        settings: mockSettings,
        ffmpegStatus: mockFfmpegStatus,
        wheelCss: ${JSON.stringify(wheelCss)},
      };

      const evalScript = (code) => { (0, eval)(code); };
      evalScript(${JSON.stringify(navSharedJs)});
      evalScript(${JSON.stringify(wheelJs)});
      evalScript(${JSON.stringify(bilateralJs)});
      evalScript(${JSON.stringify(aeTreeJs)});
      evalScript(${JSON.stringify(settingsModalJs)});
      evalScript(${JSON.stringify(mdJs)});
      evalScript(${JSON.stringify(mediaStudioJs)});
      evalScript(${JSON.stringify(docViewerJs)});
      evalScript(${JSON.stringify(nativeJs)});

      // Wait for doc overlay + video studio to mount
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !document.querySelector('.aw-video-frame')) {
        await new Promise((r) => setTimeout(r, 40));
      }

      const vEl = document.querySelector('video.aw-video-el');
      const frameEl = document.querySelector('.aw-video-frame');
      const floatingFrameButtons = document.querySelectorAll('.aw-video-frame .aw-video-dock, .aw-video-frame button').length;
      const bottomControls = Array.from(document.querySelectorAll('.aw-media-transport [data-aw-vid-act]')).map((b) => b.getAttribute('data-aw-vid-act'));

      // Stub video intrinsic dimensions & currentTime so capture & annotation work deterministically without media codec decode
      Object.defineProperty(vEl, 'videoWidth', { configurable: true, get: () => 540 });
      Object.defineProperty(vEl, 'videoHeight', { configurable: true, get: () => 960 });
      Object.defineProperty(vEl, 'duration', { configurable: true, get: () => 6.0 });
      let mockTime = 1.5;
      Object.defineProperty(vEl, 'currentTime', {
        configurable: true,
        get: () => mockTime,
        set: (val) => { mockTime = Number(val) || 0; },
      });
      vEl.style.width = '360px';
      vEl.style.height = '640px';
      // Patch CanvasRenderingContext2D.prototype.drawImage to draw a colorful frame when given our mocked <video>
      const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (img, ...args) {
        if (img === vEl) {
          this.save();
          this.fillStyle = '#1b2838';
          this.fillRect(0, 0, this.canvas.width, this.canvas.height);
          this.fillStyle = '#2ad6c6';
          this.fillRect(40, 40, 120, 120);
          this.restore();
          return;
        }
        return origDrawImage.call(this, img, ...args);
      };

      // 1. Deliberately select part of existing text inside composer, then click 截帧给 AI
      const sel = window.getSelection();
      const range = document.createRange();
      range.setStart(pEl.firstChild, 2);
      range.setEnd(pEl.firstChild, 8);
      sel.removeAllRanges();
      sel.addRange(range);

      document.querySelector('[data-aw-vid-act="capture-ai"]').click();
      await new Promise((r) => setTimeout(r, 120));

      const afterCapturePills = Array.from(ce.querySelectorAll('[data-testid="entity-pill"]')).map((n) => n.textContent);
      const afterCaptureText = ce.textContent;

      // 2. Test default mouse wheel zoom (ctrlKey: false) + 1:1 复原 button
      const resetBtn = document.querySelector('[data-aw-vid-zoom-reset="1"]');
      const resetHiddenBefore = resetBtn.hidden;
      const fr = frameEl.getBoundingClientRect();
      frameEl.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: false, clientX: fr.left + fr.width * 0.5, clientY: fr.top + fr.height * 0.5, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const zoomedAttrAfterWheel = frameEl.getAttribute('data-zoomed');
      const resetHiddenAfterZoom = resetBtn.hidden;
      const resetBtnLabel = resetBtn.textContent;
      resetBtn.click();
      await new Promise((r) => setTimeout(r, 40));
      const zoomedAttrAfterReset = frameEl.getAttribute('data-zoomed');
      const resetHiddenAfterReset = resetBtn.hidden;

      // 3. Test multi-frame region annotation (Round 3 unified 2-layer notebook: draw -> inline note -> frame 2 -> single bottom send)
      document.querySelector('[data-aw-vid-act="annotate-toggle"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const annotCanvas = document.querySelector('.aw-video-annot-canvas');
      const cr = annotCanvas.getBoundingClientRect();

      // Draw [1-A] rounded rect in top-left area of the centered portrait video
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: cr.left + cr.width * 0.35, clientY: cr.top + cr.height * 0.12, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, button: 0, clientX: cr.left + cr.width * 0.48, clientY: cr.top + cr.height * 0.28, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0, clientX: cr.left + cr.width * 0.48, clientY: cr.top + cr.height * 0.28, bubbles: true }));

      // Switch to lasso_curve (一笔涂抹平滑闭合曲线) and draw [1-B] near center on the same frame
      document.querySelector('[data-aw-annot-tool="lasso_curve"]').click();
      const cx = cr.left + cr.width * 0.52;
      const cy = cr.top + cr.height * 0.50;
      const pts = [];
      for (let i = 0; i <= 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        pts.push([cx + Math.cos(ang) * 32, cy + Math.sin(ang) * 24]);
      }
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 0, clientX: pts[0][0], clientY: pts[0][1], bubbles: true }));
      for (let i = 1; i < pts.length; i++) {
        annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, button: 0, clientX: pts[i][0], clientY: pts[i][1], bubbles: true }));
      }
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, button: 0, clientX: pts[pts.length - 1][0], clientY: pts[pts.length - 1][1], bubbles: true }));

      const noteInput = document.querySelector('.aw-annot-card-note');
      noteInput.value = '左上角色发梢锯齿，中央区域过暗';
      noteInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      const annotCardCount = document.querySelectorAll('.aw-annot-card').length;

      // Move to second frame (3.2s) and draw arrow [1-C] inside portrait video area
      mockTime = 3.2;
      document.querySelector('[data-aw-annot-tool="arrow"]').click();
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, button: 0, clientX: cr.left + cr.width * 0.44, clientY: cr.top + cr.height * 0.74, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, button: 0, clientX: cr.left + cr.width * 0.60, clientY: cr.top + cr.height * 0.86, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, button: 0, clientX: cr.left + cr.width * 0.60, clientY: cr.top + cr.height * 0.86, bubbles: true }));

      // Send both frames via unified single exit button in bottom transport bar
      document.querySelector('[data-aw-vid-act="capture-ai"]').click();
      await new Promise((r) => setTimeout(r, 180));

      const afterAnnotPills = Array.from(ce.querySelectorAll('[data-testid="entity-pill"]')).map((n) => n.textContent);
      const afterAnnotText = ce.textContent;
      const annotCapturePayloads = window.__capturedPayloads.filter((p) => p.tag === 'annot');

      // 4. Open Settings Modal and verify FFmpeg missing disables #aw-sm-prev-anim, preset capsules work, panelScope & clickMotion apply
      const setBtn = document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]');
      setBtn.click();
      await new Promise((r) => setTimeout(r, 100));

      document.querySelector('[data-aw-sm-tab="preview"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const animCb = document.getElementById('aw-sm-prev-anim');
      const animDisabledWhenNoFfmpeg = Boolean(animCb?.disabled);
      const wheelCbChecked = Boolean(document.getElementById('aw-sm-video-wheel-zoom')?.checked);

      document.querySelector('[data-aw-sm-tab="categories"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const codeCapsuleBefore = document.querySelector('[data-aw-preset-id="code"]')?.getAttribute('data-state');
      document.querySelector('[data-aw-preset-id="code"]')?.click();
      await new Promise((r) => setTimeout(r, 50));
      const codeCapsuleAfter = document.querySelector('[data-aw-preset-id="code"]')?.getAttribute('data-state');
      const catCountAfterAdd = document.querySelectorAll('.aw-rule-row[data-aw-rule-idx]').length;

      // Reset to 4 default categories
      document.getElementById('aw-sm-reset-rules')?.click();
      await new Promise((r) => setTimeout(r, 50));
      const catCountAfterReset = document.querySelectorAll('.aw-rule-row[data-aw-rule-idx]').length;

      // Switch to storage tab -> verify explicitThemePanelScope, uiClickMotionEnabled, FFmpeg missing card
      document.querySelector('[data-aw-sm-tab="storage"]').click();
      await new Promise((r) => setTimeout(r, 80));
      const ffmpegBadgeText = document.querySelector('#aw-sm-ffmpeg-box .aw-ffmpeg-badge')?.textContent || '';
      const hasDownloadFfmpegBtn = Boolean(document.getElementById('aw-sm-ffmpeg-download'));
      const clickMotionDefaultOff = document.querySelector('[data-aw-click-motion-opt="0"]')?.getAttribute('data-active') === '1';

      // Select soundwave theme + full_panel + enable uiClickMotionEnabled + disable wheel zoom -> Save
      document.querySelector('[data-aw-theme-card="soundwave"]')?.click();
      document.querySelector('[data-aw-panel-scope="full_panel"]')?.click();
      document.querySelector('[data-aw-click-motion-opt="1"]')?.click();
      const modalHasClickMotionLive = document.querySelector('.aw-settings-modal')?.getAttribute('data-aw-click-motion');

      document.querySelector('[data-aw-sm-tab="preview"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const wcb = document.getElementById('aw-sm-video-wheel-zoom');
      wcb.checked = false;
      wcb.dispatchEvent(new Event('change', { bubbles: true }));

      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 120));

      const docHost = document.getElementById('aw-native-doc-overlay');
      const docThemeAfterSave = docHost?.getAttribute('data-aw-theme');
      const docScopeAfterSave = docHost?.getAttribute('data-aw-panel-scope');
      const docClickMotionAfterSave = docHost?.getAttribute('data-aw-click-motion');

      // Now wheel without Ctrl should NOT zoom since videoWheelZoomEnabled was turned off!
      frameEl.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: false, clientX: fr.left + fr.width * 0.5, clientY: fr.top + fr.height * 0.5, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const zoomedWhenWheelDisabled = frameEl.getAttribute('data-zoomed');

      return {
        floatingFrameButtons,
        bottomControls,
        afterCapturePills,
        afterCaptureText,
        resetHiddenBefore,
        zoomedAttrAfterWheel,
        resetHiddenAfterZoom,
        resetBtnLabel,
        zoomedAttrAfterReset,
        resetHiddenAfterReset,
        annotCardCount,
        afterAnnotPills,
        afterAnnotText,
        annotCaptureCount: annotCapturePayloads.length,
        annotPayloadHasBase64: annotCapturePayloads.every((p) => typeof p.imageBase64 === 'string' && p.imageBase64.length > 200),
        animDisabledWhenNoFfmpeg,
        wheelCbChecked,
        codeCapsuleBefore,
        codeCapsuleAfter,
        catCountAfterAdd,
        catCountAfterReset,
        ffmpegBadgeText,
        hasDownloadFfmpegBtn,
        clickMotionDefaultOff,
        modalHasClickMotionLive,
        docThemeAfterSave,
        docScopeAfterSave,
        docClickMotionAfterSave,
        zoomedWhenWheelDisabled,
      };
    })()`);

    assert.equal(cdp.errors.length, 0, `Unexpected runtime errors: ${cdp.errors.join('; ')}`);

    // Video frame has ZERO floating dock buttons; controls live cleanly in bottom transport bar
    assert.equal(res.floatingFrameButtons, 0);
    assert.ok(res.bottomControls.includes('annotate-toggle'));
    assert.ok(res.bottomControls.includes('tools-menu'));
    assert.ok(res.bottomControls.includes('fullscreen'));

    // Lossless composer append after 发给 AI
    assert.deepEqual(res.afterCapturePills, ['@storyboard.md']);
    assert.ok(res.afterCaptureText.includes('请帮我核对这段镜头 '));
    assert.ok(res.afterCaptureText.includes('@storyboard.md'));
    assert.ok(res.afterCaptureText.includes('以及背景颜色'));
    assert.ok(res.afterCaptureText.includes('portrait_shot.mp4'));

    // Default wheel zoom + 1:1 复原
    assert.equal(res.resetHiddenBefore, true);
    assert.equal(res.zoomedAttrAfterWheel, '1');
    assert.equal(res.resetHiddenAfterZoom, false);
    assert.ok(res.resetBtnLabel.includes('1:1 复原'));
    assert.equal(res.zoomedAttrAfterReset, '0');
    assert.equal(res.resetHiddenAfterReset, true);

    // Multi-frame region annotation + lossless append
    assert.equal(res.annotCardCount, 1);
    assert.equal(res.annotCaptureCount, 2);
    assert.equal(res.annotPayloadHasBase64, true);
    assert.deepEqual(res.afterAnnotPills, ['@storyboard.md']);
    assert.ok(res.afterAnnotText.includes('请帮我核对这段镜头 '));
    assert.ok(res.afterAnnotText.includes('[1-A]'));
    assert.ok(res.afterAnnotText.includes('圆角框'));
    assert.ok(res.afterAnnotText.includes('闭合曲线'));
    assert.ok(res.afterAnnotText.includes('箭头'));
    assert.ok(res.afterAnnotText.includes('左上角色发梢锯齿'));

    // Settings guards + preset capsules + explicit theme scope + click motion + wheel zoom toggle
    assert.equal(res.animDisabledWhenNoFfmpeg, true);
    assert.equal(res.wheelCbChecked, true);
    assert.equal(res.codeCapsuleBefore, 'missing');
    assert.equal(res.codeCapsuleAfter, 'complete');
    assert.equal(res.catCountAfterAdd, 4);
    assert.equal(res.catCountAfterReset, 4);
    assert.ok(res.ffmpegBadgeText.includes('未安装'));
    assert.equal(res.hasDownloadFfmpegBtn, true);
    assert.equal(res.clickMotionDefaultOff, true);
    assert.equal(res.modalHasClickMotionLive, '1');
    assert.equal(res.docThemeAfterSave, 'soundwave');
    assert.equal(res.docScopeAfterSave, 'full_panel');
    assert.equal(res.docClickMotionAfterSave, '1');
    assert.equal(res.zoomedWhenWheelDisabled, '0');
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
  }
});
