import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { CdpBridge } from '../sidecars/anchor_wheel/backend/cdp_bridge.mjs';
import { StateStore } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { BacklinkIndex } from '../sidecars/anchor_wheel/backend/backlink_index.mjs';
import { detectMediaBinaries } from '../sidecars/anchor_wheel/backend/video_service.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';

import '../sidecars/anchor_wheel/shared/review_annot_core.js';
import '../sidecars/anchor_wheel/shared/image_board.js';
import '../sidecars/anchor_wheel/shared/media_studio.js';

const ImageBoard = globalThis.AnchorWheelImageBoard;
const MediaStudio = globalThis.AnchorWheelMediaStudio;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeSolidPng(width, height, r, g, b) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowLen = 1 + width * 3;
  const raw = Buffer.alloc(rowLen * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowLen] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * rowLen + 1 + x * 3;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function generateTestCutVideo(ffmpegBin, outPath) {
  execFileSync(
    ffmpegBin,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x1144aa:s=320x180:r=24:d=1.5',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=24:d=1.5',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xcc3322:s=320x180:r=24:d=1.5',
      '-filter_complex',
      '[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]',
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-y',
      outPath,
    ],
    { timeout: 20000, windowsHide: true }
  );
}

import {findBrowserExe, buildIsolatedBrowserArgs, waitForPortFile, MiniCdp} from './headless_browser_fixture.mjs';

test('Pure module tests: PureRef layout masonry/merge, board annotation prompt & video timestamp contact-sheet prompt', () => {
  const sampleItems = [
    { key: 'a.png', path: 'C:\\demo\\a.png', name: 'a.png', naturalWidth: 1920, naturalHeight: 1080 },
    { key: 'b.png', path: 'C:\\demo\\b.png', name: 'b.png', naturalWidth: 600, naturalHeight: 1200 },
    { key: 'c.png', path: 'C:\\demo\\c.png', name: 'c.png', naturalWidth: 0, naturalHeight: 0 },
    { key: 'd.png', path: 'C:\\demo\\d.png', name: 'd.png', naturalWidth: 4000, naturalHeight: 400 }, // extreme ratio clamped
  ];
  const masonry = ImageBoard.computeMasonryLayout(sampleItems, { defaultTileWidth: 340, gap: 24, maxCols: 2 });
  assert.equal(masonry['a.png'].w, 340);
  assert.equal(masonry['a.png'].h, 191);
  assert.equal(masonry['b.png'].h, 680);
  assert.equal(masonry['c.png'].h, 255); // fallback 4:3
  assert.equal(masonry['d.png'].h, Math.round(340 / 3.2)); // clamped to 3.2
  assert.equal(masonry['a.png'].locked, false);

  // Merge preserves existing coordinates, ignores deleted items, packs newly added items cleanly to the right (maxX + 48)
  const savedLayout = {
    version: 1,
    viewport: { panX: 12, panY: 24, zoom: 1.2 },
    items: {
      'a.png': { path: 'C:\\demo\\a.png', x: 50, y: 80, w: 300, h: 170, z: 3, locked: true },
      'deleted.png': { path: 'C:\\demo\\deleted.png', x: 999, y: 999, w: 200, h: 200, z: 9, locked: false },
    },
  };
  const merged = ImageBoard.mergeLayoutWithItems(
    [
      sampleItems[0],
      { key: 'new.png', path: 'C:\\demo\\new.png', name: 'new.png', naturalWidth: 800, naturalHeight: 600 },
    ],
    savedLayout
  );
  assert.equal(merged['a.png'].x, 50);
  assert.equal(merged['a.png'].y, 80);
  assert.equal(merged['a.png'].locked, true);
  assert.equal(merged['deleted.png'], undefined);
  assert.equal(merged['new.png'].x, 50 + 300 + 48);
  assert.equal(merged['new.png'].y, 80);
  assert.ok(merged['new.png'].z > merged['a.png'].z);

  // Board annotation prompt builder
  const boardPrompt = ImageBoard.buildBoardAnnotationPrompt({
    title: 'shots',
    sourcePath: 'C:\\demo\\shots',
    sourceType: 'directory',
    items: sampleItems,
    annotations: [
      {
        seq: 1,
        status: 'pending',
        note: '这两张参考图的衣服光影不一致',
        capturePath: 'C:\\cache\\board_1.png',
        overlappingItems: [
          { key: 'a.png', path: 'C:\\demo\\a.png', name: 'a.png' },
          { key: 'b.png', path: 'C:\\demo\\b.png', name: 'b.png' },
        ],
        shapes: [{ type: 'rect', badgeLabel: '[1-A]', touchedNames: ['a.png', 'b.png'] }],
      },
    ],
  });
  assert.ok(boardPrompt.includes('read_file'));
  assert.ok(boardPrompt.includes('C:\\cache\\board_1.png'));
  assert.ok(boardPrompt.includes('C:\\demo\\a.png'));
  assert.ok(boardPrompt.includes('C:\\demo\\b.png'));
  assert.equal(/连戏|钉住基准|原位瞬切/.test(boardPrompt), false);

  // Video pure-timestamp contact sheet prompt line
  const vidPrompt = MediaStudio.buildStructuredMediaAiPrompt({
    mediaKind: 'video',
    filePath: 'C:\\demo\\clip.mp4',
    fps: 24,
    annotations: [
      {
        id: 'a1',
        seq: 1,
        status: 'pending',
        note: '口型略慢半拍',
        anchors: [{ id: 'anc1', timeSec: 1.25, frameNo: 30, shapes: [] }],
      },
    ],
    frameCaptures: [],
    timestampGridCapturePath: 'C:\\cache\\tgrid_1.jpg',
    timestampGridCount: 3,
  });
  assert.ok(vidPrompt.includes('read_file'));
  assert.ok(vidPrompt.includes('- 时间点批注缩略总览图（共 3 帧）：`C:\\cache\\tgrid_1.jpg`'));
});

test('HTTP routes & CdpBridge bundle/RPC parity for PureRef Image Board and video cut detection', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-board-api-'));
  const dataDir = path.join(tmpDir, 'data');
  const shotsDir = path.join(tmpDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.writeFileSync(path.join(shotsDir, 'shot_1.png'), makeSolidPng(160, 90, 40, 90, 210));
  fs.writeFileSync(path.join(shotsDir, 'shot_2.png'), makeSolidPng(160, 90, 210, 80, 60));
  fs.writeFileSync(path.join(shotsDir, 'shot_10.png'), makeSolidPng(160, 90, 50, 180, 95));
  const mdPath = path.join(tmpDir, 'storyboard.md');
  fs.writeFileSync(
    mdPath,
    [
      '# 图片索引',
      '',
      '## 图一',
      '![开场图](shots/shot_1.png)',
      '',
      '## 图二',
      '参考 `shots/shot_10.png` 以及外链 ![remote](https://example.com/a.png) 和 ![missing](shots/missing.png)',
      '',
      '## 图三',
      '![收尾](shots/shot_2.png)',
    ].join('\n'),
    'utf8'
  );

  const bins = detectMediaBinaries({ dataDir });
  const videoPath = path.join(tmpDir, 'sample_cuts.mp4');
  if (bins.ffmpegBin) {
    generateTestCutVideo(bins.ffmpegBin, videoPath);
  }

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [tmpDir],
  });

  try {
    const base = `http://127.0.0.1:${inst.port}`;
    const headers = {
      'Content-Type': 'application/json',
      'X-Sidecar-Token': inst.authToken,
    };

    // 1. Static modules served cleanly, legacy continuity_viewer.js removed
    for (const asset of ['/review_styles.css', '/review_annot_core.js', '/image_board.js', '/cut_inspector.js']) {
      const r = await fetch(`${base}${asset}`);
      assert.equal(r.status, 200, `Expected 200 for ${asset}`);
      const txt = await r.text();
      assert.ok(txt.length > 500, `Asset ${asset} should be non-empty`);
    }
    const gone = await fetch(`${base}/continuity_viewer.js`);
    assert.equal(gone.status, 404, 'Removed continuity_viewer.js must not be served');

    // 2. Auth token enforced on /api/board/resolve
    const unauth = await fetch(`${base}/api/board/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: shotsDir }),
    });
    assert.equal(unauth.status, 401);

    // 3. Board resolve (directory + single image + includeSiblings + markdown + layout save/reset + thumb + capture)
    const dirRes = await (
      await fetch(`${base}/api/board/resolve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: shotsDir, sourceType: 'directory' }),
      })
    ).json();
    assert.equal(dirRes.ok, true);
    assert.deepEqual(
      dirRes.items.map((x) => x.name),
      ['shot_1.png', 'shot_2.png', 'shot_10.png']
    );

    const singleImgPath = path.join(shotsDir, 'shot_2.png');
    const singleRes = await (
      await fetch(`${base}/api/board/resolve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: singleImgPath, sourceType: 'image' }),
      })
    ).json();
    assert.equal(singleRes.ok, true);
    assert.equal(singleRes.sourceType, 'image');
    assert.equal(singleRes.items.length, 1);
    assert.equal(singleRes.siblingCount, 3);

    const sibRes = await (
      await fetch(`${base}/api/board/resolve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: singleImgPath, sourceType: 'image', includeSiblings: true }),
      })
    ).json();
    assert.equal(sibRes.ok, true);
    assert.equal(sibRes.sourceType, 'directory');
    assert.equal(sibRes.items.length, 3);

    const mdRes = await (
      await fetch(`${base}/api/board/resolve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: mdPath, sourceType: 'markdown', workspaceRoots: [tmpDir] }),
      })
    ).json();
    assert.equal(mdRes.ok, true);
    assert.deepEqual(
      mdRes.items.map((x) => x.name),
      ['shot_1.png', 'shot_10.png', 'shot_2.png']
    );
    assert.equal(mdRes.skippedRemoteCount, 1);
    assert.equal(mdRes.skippedMissingCount, 1);

    const saveRes = await (
      await fetch(`${base}/api/board/layout/save`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          sourcePath: shotsDir,
          sourceType: 'directory',
          viewport: { panX: 42, panY: -18, zoom: 1.35 },
          items: {
            [dirRes.items[0].key]: { path: dirRes.items[0].path, x: 111, y: 222, w: 360, h: 202, z: 2, locked: true },
          },
        }),
      })
    ).json();
    assert.equal(saveRes.ok, true);

    const reloaded = await (
      await fetch(`${base}/api/board/resolve`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: shotsDir, sourceType: 'directory' }),
      })
    ).json();
    assert.equal(reloaded.layout?.viewport?.zoom, 1.35);
    assert.equal(reloaded.layout?.items?.[dirRes.items[0].key]?.x, 111);

    const resetRes = await (
      await fetch(`${base}/api/board/layout/reset`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sourcePath: shotsDir, sourceType: 'directory' }),
      })
    ).json();
    assert.equal(resetRes.ok, true);

    const thumbRes = await (
      await fetch(`${base}/api/board/thumb`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: path.join(shotsDir, 'shot_1.png'), width: 240 }),
      })
    ).json();
    assert.equal(thumbRes.ok, true);
    assert.ok(thumbRes.dataUrl.startsWith('data:image/'));

    const sampleB64 = `data:image/png;base64,${makeSolidPng(120, 80, 180, 90, 40).toString('base64')}`;
    const capRes = await (
      await fetch(`${base}/api/board/save-capture`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ sourcePath: shotsDir, imageBase64: sampleB64, tag: 'board' }),
      })
    ).json();
    assert.equal(capRes.ok, true);
    assert.ok(fs.existsSync(capRes.capturePath));

    // 4. Cut detection & strip HTTP endpoints (when FFmpeg available)
    if (bins.ffmpegBin) {
      const cutRes = await (
        await fetch(`${base}/api/media/cuts/detect`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: videoPath, sensitivity: 'standard' }),
        })
      ).json();
      assert.equal(cutRes.ok, true);
      assert.ok(cutRes.cuts.length >= 2, `Expected >=2 cuts, got ${cutRes.cuts.length}`);

      const stripRes = await (
        await fetch(`${base}/api/media/cuts/strip`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ path: videoPath, centerTimeSec: cutRes.cuts[0].timeSec, radius: 3, saveComposite: true }),
        })
      ).json();
      assert.equal(stripRes.ok, true);
      assert.ok(stripRes.frames.length >= 5);
      assert.ok(stripRes.compositePath && fs.existsSync(stripRes.compositePath));
    }

    // 5. CdpBridge bundle + RPC parity check
    const bridge = new CdpBridge({
      stateStore: new StateStore(dataDir),
      backlinkIndex: new BacklinkIndex({ workspaceRoots: [tmpDir] }),
      videoService: inst.videoService,
      cutDetectorService: inst.cutDetectorService,
      imageBoardService: inst.imageBoardService,
      getMediaBaseUrl: () => base,
    });
    const fp = bridge.computeSourceFingerprint();
    assert.ok(fp.includes('shared/review_styles.css'));
    assert.ok(fp.includes('shared/review_annot_core.js'));
    assert.ok(fp.includes('shared/image_board.js'));
    assert.ok(fp.includes('shared/cut_inspector.js'));
    const bundle = bridge.buildInjectBundle();
    assert.ok(bundle.includes('AnchorWheelImageBoard'));
    assert.ok(bundle.includes('AnchorWheelCutInspector'));
    assert.equal(bundle.includes('AnchorWheelContinuityViewer'), false);

    const bootRpc = await bridge._handleRpc({ action: 'getBoot', conversationId: 'test' });
    assert.equal(bootRpc.mediaBaseUrl, base);
    assert.ok(bootRpc.mediaToken.length > 10);

    const boardRpc = await bridge._handleRpc({ action: 'getImageBoard', path: shotsDir, sourceType: 'directory' });
    assert.equal(boardRpc.ok, true);
    assert.equal(boardRpc.items.length, 3);
    assert.ok(boardRpc.items[0].rawUrl.startsWith(base));

    const saveRpc = await bridge._handleRpc({
      action: 'saveImageBoardLayout',
      sourcePath: shotsDir,
      sourceType: 'directory',
      viewport: { panX: 10, panY: 20, zoom: 1.1 },
      items: {},
    });
    assert.equal(saveRpc.ok, true);

    const resetRpc = await bridge._handleRpc({
      action: 'resetImageBoardLayout',
      sourcePath: shotsDir,
      sourceType: 'directory',
    });
    assert.equal(resetRpc.ok, true);

    if (bins.ffmpegBin) {
      const cutRpc = await bridge._handleRpc({ action: 'detectVideoCuts', path: videoPath, sensitivity: 'standard' });
      assert.equal(cutRpc.ok, true);
      assert.equal(cutRpc.fromCache, true);
    }
  } finally {
    await inst.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Headless Chromium E2E: Mode 2 & Mode 1 PureRef Image Board (1440px/420px, dark/light cross-theme) + Video <350KB Contact Sheet + Cut Inspector', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge executable available');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-board-e2e-'));
  const dataDir = path.join(tmpDir, 'data');
  const profileDir = path.join(tmpDir, 'browser-profile');
  const shotsDir = path.join(tmpDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });
  const img1Path = path.join(shotsDir, '01_intro.png');
  const img2Path = path.join(shotsDir, '02_mid.png');
  const img3Path = path.join(shotsDir, '03_end.png');
  const extDir = path.join(tmpDir, 'external_drop');
  fs.mkdirSync(extDir, { recursive: true });
  const extDropPath = path.join(extDir, 'dropped_ref.png');
  const nativeTextPath=path.join(extDir,'chat-native.txt');fs.writeFileSync(nativeTextPath,'Native file drag');
  fs.writeFileSync(img1Path, makeSolidPng(320, 180, 44, 110, 210));
  fs.writeFileSync(img2Path, makeSolidPng(260, 340, 210, 95, 65));
  fs.writeFileSync(img3Path, makeSolidPng(320, 180, 60, 175, 115));
  fs.writeFileSync(extDropPath, makeSolidPng(280, 200, 195, 145, 45));

  const bins = detectMediaBinaries({ dataDir });
  const videoPath = path.join(tmpDir, 'cuts_e2e.mp4');
  if (bins.ffmpegBin) {
    generateTestCutVideo(bins.ffmpegBin, videoPath);
  }

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [tmpDir],
  });

  const child = spawn(browserExe, buildIsolatedBrowserArgs(browserExe, profileDir), {
    stdio: 'ignore',
    windowsHide: true,
  });

  let cdp = null;
  try {
    const devPort = await waitForPortFile(profileDir, 10000);
    const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
    assert.ok(pageTarget, 'Headless page target should exist');

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    const url = `http://127.0.0.1:${inst.port}/?conversationId=e2e-board`;
    await cdp.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 700));

    // 1. Mode 2 PureRef Image Board: single image -> load siblings -> wheel zoom -> drag/resize/save/reload -> crystal light cross-theme -> collapsible 圈选发 AI
    const boardE2e = await cdp.evalJson(`(async () => {
      const host = document.getElementById('aw-reader');
      for (let i = 0; i < 60 && host && !host.querySelector('.aw-home-desk'); i++) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const resolveApi = async (params) => (await window.sidecar.fetch('/api/board/resolve', {
        method: 'POST',
        body: JSON.stringify(params)
      })).json();
      const saveApi = async (payload) => (await window.sidecar.fetch('/api/board/layout/save', {
        method: 'POST',
        body: JSON.stringify(payload)
      })).json();
      const resetApi = async (payload) => (await window.sidecar.fetch('/api/board/layout/reset', {
        method: 'POST',
        body: JSON.stringify(payload)
      })).json();
      const thumbApi = async (p, w) => (await window.sidecar.fetch('/api/board/thumb', {
        method: 'POST',
        body: JSON.stringify({ path: p, width: w || 320 })
      })).json();
      const captureApi = async (payload) => (await window.sidecar.fetch('/api/board/save-capture', {
        method: 'POST',
        body: JSON.stringify(payload)
      })).json();

      const sentPayloads = [];
      const singleInit = await resolveApi({ path: ${JSON.stringify(img2Path)}, sourceType: 'image' });
      const ctrl = window.AnchorWheelImageBoard.mountImageBoard(host, {
        doc: document,
        sourcePath: ${JSON.stringify(img2Path)},
        sourceType: 'image',
        initialData: singleInit,
        portalRoot: document.body,
        themeHost: document.documentElement,
        onResolveBoard: resolveApi,
        onSaveLayout: saveApi,
        onResetLayout: resetApi,
        onResolveItem: async (input) => (await window.sidecar.fetch('/api/board/resolve-item', { method: 'POST', body: JSON.stringify({ input }) })).json(),
        onImportDrop: async (p) => (await window.sidecar.fetch('/api/board/import-drop', { method: 'POST', body: JSON.stringify(p) })).json(),
        onFetchThumb: thumbApi,
        onSaveCapture: captureApi,
        onSendToAi: async (promptText, info) => { sentPayloads.push({ promptText, info }); return {ok:true}; },
      });
      await new Promise((r) => setTimeout(r, 250));
      const singleState = ctrl.getState();
      const sibBtnText = host.querySelector('[data-bd-act="load-siblings"]')?.textContent?.trim() || '';

      // Load sibling directory
      await ctrl.loadSiblings();
      await new Promise((r) => setTimeout(r, 320));
      const dirState = ctrl.getState();
      const domCardCount = host.querySelectorAll('.aw-bd-card').length;

      // Wheel zoom around cursor without Ctrl
      const stage = host.querySelector('[data-bd-role="stage"]');
      const stageRect = stage.getBoundingClientRect();
      const zoomBefore = ctrl.getState().zoom;
      stage.dispatchEvent(new WheelEvent('wheel', {
        deltaY: -120,
        clientX: stageRect.left + stageRect.width * 0.5,
        clientY: stageRect.top + stageRect.height * 0.5,
        bubbles: true,
        cancelable: true,
      }));
      const zoomAfter = ctrl.getState().zoom;

      // Move + resize + bg switch + external drop + command palette + undo
      const firstKey = dirState.itemKeys[0] || '';
      const rectBefore = ctrl.getItemRect(firstKey);
      const xBefore = Number(rectBefore?.x || 0);
      ctrl.selectKeys([firstKey]);
      ctrl.moveSelectedBy(95, 65);
      ctrl.resizeItemTo(firstKey, 420);

      // Background 3-way switch & grayscale command via Enter palette
      ctrl.setBgStyle('grid');
      ctrl.openCommandPalette({ clientX: stageRect.left + 320, clientY: stageRect.top + 220 });
      const cmdOpenCheck = ctrl.getState().commandOpen;
      ctrl.runCommand('gray');
      const grayAfter = ctrl.getState().grayscale;
      ctrl.toggleGray();
      ctrl.closeCommandPalette();

      // External drop at cursor coordinates + non-destructive delete & undo
      const dropRes = await ctrl.dropPathsAt([${JSON.stringify(extDropPath)}], stageRect.left + 640, stageRect.top + 320);
      const afterDropState = ctrl.getState();
      const droppedKey = afterDropState.itemKeys.find((k) => k.includes('dropped_ref.png')) || '';
      ctrl.removeKeys([droppedKey]);
      const removedCountCheck = ctrl.getState().itemCount;
      ctrl.undoBoard();
      const restoredDropCount = ctrl.getState().itemCount;

      await ctrl.flushSave();
      const saveStatusAfter = ctrl.getState().saveStatus;

      // Cross-theme light (crystal) check: dark stage text stays bright & context menu gets theme
      document.documentElement.setAttribute('data-aw-theme', 'crystal');
      ctrl.openCardContextMenu(firstKey, stageRect.left + 80, stageRect.top + 80);
      const menuEl = document.querySelector('.aw-bd-menu');
      const menuTheme = menuEl?.getAttribute('data-aw-theme') || '';
      const stageColor = getComputedStyle(stage).color;
      const stageBg = getComputedStyle(stage).backgroundColor;

      // Collapsible 圈选发 AI (hidden by default -> SVG overlay visible -> zoom badge proportions -> auto-commit 2nd draft on send -> archive -> restore)
      const annotSvg = host.querySelector('[data-bd-role="annot-svg"]');
      const annotHiddenInitially = ctrl.getState().annotMode === false && annotSvg?.hasAttribute('hidden') === true;
      ctrl.setAnnotMode(true);
      const annotSvgVisibleWhenOpen =
        annotSvg?.hasAttribute('hidden') === false && getComputedStyle(annotSvg).display !== 'none';
      ctrl.addDraftShape({ type: 'rect', x1: xBefore + 50, y1: 40, x2: xBefore + 380, y2: 260 });
      const committed = await ctrl.commitDraftToPending('检查这里的色调差异');
      // Verify badge text stays inside its pill rect even at high zoom (4.5x)
      for (let z = 0; z < 16; z++) {
        stage.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: stageRect.left + 120, clientY: stageRect.top + 120 }));
      }
      await new Promise((r) => setTimeout(r, 80));
      const badgeRects = annotSvg ? Array.from(annotSvg.querySelectorAll('rect')) : [];
      const badgePillRect = badgeRects[badgeRects.length - 1]?.getBoundingClientRect();
      const badgeTextRect = annotSvg?.querySelector('text')?.getBoundingClientRect();
      const badgeFitsPillAtHighZoom = Boolean(
        badgePillRect && badgeTextRect && badgeTextRect.height <= badgePillRect.height + 2
      );
      const pendingBeforeSend = ctrl.getState().pendingCount;
      // Draw a 2nd draft without clicking 加入待发 -> sendPendingToAi must auto-commit & send BOTH
      ctrl.addDraftShape({ type: 'rect', x1: xBefore + 120, y1: 90, x2: xBefore + 240, y2: 190 });
      const noteInp = host.querySelector('[data-bd-role="note-input"]');
      if (noteInp) noteInp.value = '第二条未点加入待发的草稿';
      const sendRes = await ctrl.sendPendingToAi();
      const afterSendState = ctrl.getState();
      ctrl.restoreAllSentAnnotations();
      const afterRestorePending = ctrl.getState().pendingCount;
      ctrl.undoAnnotation();
      const afterUndoPending = ctrl.getState().pendingCount;
      const overflowWide = document.documentElement.scrollWidth - document.documentElement.clientWidth;

      ctrl.destroy();
      document.documentElement.removeAttribute('data-aw-theme');

      // Remount directory board to confirm saved layout, bgStyle & external dropped item restored
      const reloadedData = await resolveApi({ path: ${JSON.stringify(shotsDir)}, sourceType: 'directory' });
      const ctrl2 = window.AnchorWheelImageBoard.mountImageBoard(host, {
        doc: document,
        sourcePath: ${JSON.stringify(shotsDir)},
        sourceType: 'directory',
        initialData: reloadedData,
        onResolveBoard: resolveApi,
        onSaveLayout: saveApi,
        onResetLayout: resetApi,
      });
      await new Promise((r) => setTimeout(r, 180));
      const reloadedRect = ctrl2.getItemRect(firstKey);
      const reloadedState = ctrl2.getState();
      const reloadedLeft = Number(reloadedRect?.x || 0);
      const reloadedWidth = Number(reloadedRect?.w || 0);
      await ctrl2.resetLayout();
      ctrl2.destroy();

      return {
        singleItemCount: singleState.itemCount,
        singleSiblingCount: singleState.siblingCount,
        sibBtnText,
        dirItemCount: dirState.itemCount,
        dirSourceType: dirState.sourceType,
        rendererKind: dirState.renderer,
        domCardCount,
        texturesReady: dirState.texturesReady,
        zoomBefore,
        zoomAfter,
        cmdOpenCheck,
        grayAfter,
        dropAdded: Number(dropRes?.added || 0),
        removedCountCheck,
        restoredDropCount,
        saveStatusAfter,
        menuTheme,
        stageColor,
        stageBg,
        annotHiddenInitially,
        annotSvgVisibleWhenOpen,
        badgeFitsPillAtHighZoom,
        committedHasCapture: Boolean(committed?.capturePath),
        pendingBeforeSend,
        sendOk: Boolean(sendRes?.ok),
        sentCountReturned: Number(sendRes?.count || 0),
        afterSendPending: afterSendState.pendingCount,
        afterSendSent: afterSendState.sentCount,
        afterRestorePending,
        afterUndoPending,
        sentPrompt: sentPayloads[0]?.promptText || '',
        overflowWide,
        expectedLeft: Math.round((xBefore + 95) * 100) / 100,
        reloadedLeft,
        reloadedWidth,
        reloadedBgStyle: reloadedState.bgStyle,
        reloadedItemCount: reloadedState.itemCount,
      };
    })()`);

    assert.equal(boardE2e.singleItemCount, 1);
    assert.equal(boardE2e.singleSiblingCount, 3);
    assert.ok(boardE2e.sibBtnText.includes('载入同目录 (+2)'));
    assert.equal(boardE2e.dirSourceType, 'directory');
    assert.equal(boardE2e.dirItemCount, 3);
    assert.ok(boardE2e.rendererKind === 'webgl2' || boardE2e.rendererKind === 'canvas2d', `Expected GPU/2D canvas renderer, got ${boardE2e.rendererKind}`);
    assert.equal(boardE2e.domCardCount, 0, 'Must have zero DOM .aw-bd-card elements (single canvas GPU light table)');
    assert.ok(boardE2e.texturesReady >= 3, `Expected >= 3 textures ready, got ${boardE2e.texturesReady}`);
    assert.ok(boardE2e.zoomAfter > boardE2e.zoomBefore * 1.05, 'Direct wheel zoom should zoom in without Ctrl');
    assert.equal(boardE2e.cmdOpenCheck, true);
    assert.equal(boardE2e.grayAfter, true);
    assert.equal(boardE2e.dropAdded, 1);
    assert.equal(boardE2e.removedCountCheck, 3);
    assert.equal(boardE2e.restoredDropCount, 4);
    assert.equal(boardE2e.saveStatusAfter, 'saved');
    assert.equal(boardE2e.menuTheme, 'crystal');
    assert.ok(boardE2e.stageColor.includes('238'), `Dark stage fg should remain bright under crystal theme, got ${boardE2e.stageColor}`);
    assert.equal(boardE2e.annotHiddenInitially, true);
    assert.equal(boardE2e.annotSvgVisibleWhenOpen, true, 'SVG annotation overlay must be visible (not display:none) when annotMode=true');
    assert.equal(boardE2e.badgeFitsPillAtHighZoom, true, 'SVG badge text must stay inside pill rect at high zoom');
    assert.equal(boardE2e.committedHasCapture, true);
    assert.equal(boardE2e.pendingBeforeSend, 1);
    assert.equal(boardE2e.sendOk, true);
    assert.equal(boardE2e.sentCountReturned, 2, 'Sending with an active 2nd draft must auto-commit and include both annotations');
    assert.equal(boardE2e.afterSendPending, 0);
    assert.equal(boardE2e.afterSendSent, 2);
    assert.equal(boardE2e.afterRestorePending, 2);
    assert.equal(boardE2e.afterUndoPending, 0);
    assert.ok(boardE2e.sentPrompt.includes('read_file'));
    assert.ok(boardE2e.sentPrompt.includes('01_intro.png'));
    assert.ok(boardE2e.overflowWide <= 1, `1440px overflow detected: ${boardE2e.overflowWide}px`);
    assert.ok(Math.abs(boardE2e.reloadedLeft - boardE2e.expectedLeft) < 2, `Expected persisted x ~${boardE2e.expectedLeft}, got ${boardE2e.reloadedLeft}`);
    assert.ok(Math.abs(boardE2e.reloadedWidth - 420) < 2, `Expected persisted width ~420, got ${boardE2e.reloadedWidth}`);
    assert.equal(boardE2e.reloadedBgStyle, 'grid');
    assert.equal(boardE2e.reloadedItemCount, 4, 'Dropped external image must persist across reload');

    // 2. Narrow 420px viewport overflow & overflow menu check
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 420,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const narrowCheck = await cdp.evalJson(`(async () => {
      const data = await (await window.sidecar.fetch('/api/board/resolve', {
        method: 'POST',
        body: JSON.stringify({ path: ${JSON.stringify(shotsDir)}, sourceType: 'directory' })
      })).json();
      const host = document.getElementById('aw-reader');
      const ctrl = window.AnchorWheelImageBoard.mountImageBoard(host, {
        doc: document,
        sourcePath: ${JSON.stringify(shotsDir)},
        sourceType: 'directory',
        initialData: data,
      });
      await new Promise((r) => setTimeout(r, 220));
      const rootEl = host.querySelector('.aw-bd-root');
      const narrowAttr = rootEl?.getAttribute('data-bd-narrow');
      const moreHidden = host.querySelector('[data-bd-act="more"]')?.hidden;
      const overflowPx = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      ctrl.destroy();
      return { narrowAttr, moreHidden, overflowPx };
    })()`);
    assert.equal(narrowCheck.narrowAttr, '1');
    assert.equal(narrowCheck.moreHidden, false);
    assert.ok(narrowCheck.overflowPx <= 1, `Narrow 420px overflow detected: ${narrowCheck.overflowPx}px`);

    // 3. Video Contact Sheet (<350KB) + requestVideoFrameCallback + Cut Inspector E2E
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1120,
      height: 820,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const contactSheetTest = await cdp.evalJson(`(() => {
      const tiles = [];
      for (let i = 0; i < 6; i++) {
        const c = document.createElement('canvas');
        c.width = 480;
        c.height = 270;
        const ctx = c.getContext('2d');
        ctx.fillStyle = 'hsl(' + (i * 55) + ', 65%, 45%)';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 36px sans-serif';
        ctx.fillText('Frame ' + (i + 1), 40, 140);
        tiles.push({ seq: i + 1, timeSec: i * 0.75, frameNo: Math.round(i * 0.75 * 24), timeLabel: '00:0' + i + '.00', source: c });
      }
      const res = window.AnchorWheelReviewAnnotCore.renderTimestampContactSheetDataUrl({
        doc: document,
        tiles,
        maxBytes: 350000,
      });
      return {
        isJpeg: res.dataUrl.startsWith('data:image/jpeg;base64,'),
        byteSize: res.byteSize,
        width: res.width,
        height: res.height,
        tileCount: res.tileCount,
      };
    })()`);
    assert.equal(contactSheetTest.isJpeg, true);
    assert.equal(contactSheetTest.tileCount, 6);
    assert.ok(contactSheetTest.byteSize > 1000 && contactSheetTest.byteSize <= 350000, `Contact sheet must be <= 350KB, got ${contactSheetTest.byteSize}`);

    if (bins.ffmpegBin) {
      const vidCheck = await cdp.evalJson(`(async () => {
        const prep = await (await window.sidecar.fetch('/api/media/prepare', {
          method: 'POST',
          body: JSON.stringify({ path: ${JSON.stringify(videoPath)}, quality: 'balanced' })
        })).json();
        const host = document.getElementById('aw-reader');
        host.innerHTML = '';
        let sentEvents = [];
        const ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(host, prep, document, {
          onDetectCuts: async (p) => (await window.sidecar.fetch('/api/media/cuts/detect', { method: 'POST', body: JSON.stringify(p) })).json(),
          onCancelCuts: async (p) => (await window.sidecar.fetch('/api/media/cuts/cancel', { method: 'POST', body: JSON.stringify({ path: p }) })).json(),
          onFetchCutStrip: async (p) => (await window.sidecar.fetch('/api/media/cuts/strip', { method: 'POST', body: JSON.stringify(p) })).json(),
          onCaptureVideoFrame: async (p) => (await window.sidecar.fetch('/api/media/capture-frame', { method: 'POST', body: JSON.stringify(p) })).json(),
          onSendToAi: async (txt, info) => { sentEvents.push({ txt, info }); },
        });
        await new Promise((r) => setTimeout(r, 350));
        const cutInsp = ctrl.getCutInspector();
        cutInsp.togglePanel(true);
        await cutInsp.triggerDetect({ sensitivity: 'standard' });
        await new Promise((r) => setTimeout(r, 200));
        const tickCount = host.querySelectorAll('.aw-scrub-cut-tick').length;
        const cuts = cutInsp.getCuts();
        await cutInsp.loadStripAt(cuts[0]?.timeSec || 1.5);
        await new Promise((r) => setTimeout(r, 250));
        const stripFramesRendered = host.querySelectorAll('.aw-cut-frame-card').length;

        // Pure-timestamp annotations -> stitched <350KB contact sheet
        ctrl.createNewAnnotation({ timeSec: 0.4, note: '开场纯时间点批注' });
        ctrl.createNewAnnotation({ timeSec: 2.1, note: '中段纯时间点批注' });
        await ctrl.sendPendingAnnotationsToAi();
        const tsSent = sentEvents[sentEvents.length - 1] || null;

        // Cross-shot auto-new annotation with shapes
        ctrl.addAnnotShape({ type: 'rect', x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3 }, { timeSecOverride: 0.4 });
        ctrl.addAnnotShape({ type: 'ellipse', x1: 0.5, y1: 0.5, x2: 0.7, y2: 0.7 }, { timeSecOverride: 0.4 });
        const countSameShot = ctrl.getDebugState().pendingAnnotationsCount;
        ctrl.addAnnotShape({ type: 'rect', x1: 0.2, y1: 0.2, x2: 0.5, y2: 0.5 }, { timeSecOverride: 2.2 });
        const countAfterCrossShot = ctrl.getDebugState().pendingAnnotationsCount;

        ctrl.destroy();
        return {
          hasCutInsp: Boolean(cutInsp),
          cutsCount: cuts.length,
          tickCount,
          stripFramesRendered,
          tsGridPrompt: tsSent?.txt || '',
          tsGridPath: tsSent?.info?.timestampGridCapturePath || '',
          countSameShot,
          countAfterCrossShot,
        };
      })()`);

      assert.equal(vidCheck.hasCutInsp, true);
      assert.ok(vidCheck.cutsCount >= 2, `Expected >=2 cuts in E2E, got ${vidCheck.cutsCount}`);
      assert.ok(vidCheck.tickCount >= 2, `Expected >=2 rendered scrub cut ticks, got ${vidCheck.tickCount}`);
      assert.ok(vidCheck.stripFramesRendered >= 5, `Expected >=5 rendered ±3 strip cards, got ${vidCheck.stripFramesRendered}`);
      assert.ok(vidCheck.tsGridPath && fs.existsSync(vidCheck.tsGridPath), 'Pure-timestamp contact sheet file must be saved');
      assert.ok(fs.statSync(vidCheck.tsGridPath).size <= 350000, 'Saved pure-timestamp contact sheet must be <= 350KB');
      assert.ok(vidCheck.tsGridPrompt.includes('时间点批注缩略总览图（共 2 帧）'));
      assert.equal(vidCheck.countSameShot, 1, 'Shapes on same frame should stay in 1 annotation');
      assert.equal(vidCheck.countAfterCrossShot, 2, 'Shape drawn across cut / >2s away should auto-create a new annotation');
    }

    // 4. Mode 1 (native_enhancer.js) E2E: open fresh clean about:blank tab (no inherited Mode 2 CSP)
    const createdTarget = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const allTargets2 = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
    const m1Target = allTargets2.find((x) => x.id === createdTarget.targetId) || allTargets2.find((x) => x.url === 'about:blank');
    assert.ok(m1Target?.webSocketDebuggerUrl, 'Fresh about:blank target should exist for Mode 1 E2E');
    const wsM1 = new WebSocket(m1Target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      wsM1.addEventListener('open', resolve, { once: true });
      wsM1.addEventListener('error', reject, { once: true });
    });
    const cdpM1 = new MiniCdp(wsM1);
    await cdpM1.send('Runtime.enable');
    await cdpM1.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
    const reviewCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'review_styles.css'), 'utf8');
    const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
    const entityActionsJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'entity_actions.js'), 'utf8');
    const soundwaveJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'soundwave_orb.js'), 'utf8');
    const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
    const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
    const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'ae_tree.js'), 'utf8');
    const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'settings_modal.js'), 'utf8');
    const fileFinderJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'file_finder_modal.js'), 'utf8');
    const mdJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'markdown_render.js'), 'utf8');
    const annotCoreJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'review_annot_core.js'), 'utf8');
    const imageBoardJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'image_board.js'), 'utf8');
    const docViewerJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'doc_viewer.js'), 'utf8');
    const nativeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'native', 'native_enhancer.js'), 'utf8');
    const baseUrl = `http://127.0.0.1:${inst.port}`;
    const realSingleBoardJson = await (
      await fetch(`${baseUrl}/api/board/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken },
        body: JSON.stringify({ path: img1Path, sourceType: 'image' }),
      })
    ).json();
    const realDropItemJson = await (
      await fetch(`${baseUrl}/api/board/resolve-item`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken },
        body: JSON.stringify({ input: extDropPath }),
      })
    ).json();
    const rpcFixture = async(route,payload)=>(await fetch(baseUrl+route,{
      method:'POST',headers:{'Content-Type':'application/json','X-Sidecar-Token':inst.authToken},body:JSON.stringify(payload)
    })).json();
    const freeBoardReply=await rpcFixture('/api/board/resolve',{sourceType:'board'});
    const textDropReply = await rpcFixture('/api/board/resolve-item',{input:nativeTextPath});
    const textPreviewReply = await rpcFixture('/api/board/card-preview',{path:nativeTextPath});
    const realThumbJson = await (
      await fetch(`${baseUrl}/api/board/thumb`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken },
        body: JSON.stringify({ path: img1Path, width: 320 }),
      })
    ).json();

    let mode1Res;
    try {
      mode1Res = await cdpM1.evalJson(`(async () => {
      document.body.style.margin = '0';
      document.body.style.width = '1440px';
      document.body.style.height = '900px';
      const root = document.createElement('div');
      root.id = 'root';
      const cid = '11111111-2222-3333-4444-555555555555';
      root.setAttribute('data-cascade-id', cid);
      document.body.appendChild(root);

      const imgUri = ${JSON.stringify(pathToFileURL(img1Path).href.replace(/^file:\/\/\/([A-Za-z]):/i, (_, d) => `file:///${d.toLowerCase()}%3A`))};
      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + imgUri,
              tabs: [
                { id: 'file__' + imgUri, isPreview: false, content: { type: 'fileView', fileView: { fileUri: imgUri, cascadeId: cid } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const reduxStore = { getState: () => storeState, subscribe: () => () => {}, dispatch: () => {} };
      const browserCtx = { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) };

      const split = document.createElement('div');
      split.setAttribute('data-testid', 'aux-pane-split');
      split.style.cssText = 'position:fixed;left:480px;top:0;width:960px;height:900px;display:flex;';
      const right = document.createElement('div');
      right.style.cssText = 'flex:1;display:flex;height:100%;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'flex:1;display:flex;flex-direction:column;height:100%;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars shrink-0 flex items-center';
      const tabBtn = document.createElement('div');
      tabBtn.className = 'agy-aux-tab';
      tabBtn.textContent = '01_intro.png';
      tabBar.appendChild(tabBtn);
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;position:relative;display:flex;flex-direction:column;min-height:0;';
      const nativeImg = document.createElement('img');
      nativeImg.className = 'native-host-image';
      nativeImg.alt = 'native-preview';
      contentWrap.appendChild(nativeImg);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      split.appendChild(right);
      root.appendChild(split);

      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx }, child: null, sibling: null };

      const rpcActions = [];
      const token = ${JSON.stringify(inst.videoService.mediaToken)};
      const base = ${JSON.stringify(baseUrl)};
      const singleBoardReply = ${JSON.stringify(realSingleBoardJson)};
      const dropItemReply = ${JSON.stringify(realDropItemJson)};
      const thumbReply = ${JSON.stringify(realThumbJson)};

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        rpcActions.push(req.action);
        const send = (reply) => setTimeout(() => window.__agAnchorWheelResolve?.(req.id, reply), 5);
        if (req.action === 'getBoot') {
          send({
            ok: true,
            version: '1.0.0',
            mediaBaseUrl: base,
            mediaToken: token,
            settings: { theme: 'crystal', explicitThemePanelScope: 'controls_only', autoCheckUpdates: false },
            session: { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [] },
          });
        } else if (req.action === 'getImageBoard') {
          send(req.sourceType === 'board' ? ${JSON.stringify(freeBoardReply)} : singleBoardReply);
        } else if (req.action === 'resolveImageBoardItem') {
          send(req.input === ${JSON.stringify(nativeTextPath)} ? ${JSON.stringify(textDropReply)} : dropItemReply);
        } else if (req.action === 'getBoardCardPreview') {
          send(${JSON.stringify(textPreviewReply)});
        } else if (req.action === 'getImageBoardThumb') {
          send(thumbReply);
        } else if (req.action === 'saveImageBoardLayout') {
          send({ ok: true });
        } else if (req.action === 'getBacklinks') {
          send({ ok: true, backlinks: [], outlinks: [] });
        } else if (req.action === 'getNavContext') {
          send({ ok: true, categories: [], ancestors: [] });
        } else {
          send({ ok: true });
        }
      };

      window.__agAnchorWheelBoot = {
        settings: { theme: 'crystal', explicitThemePanelScope: 'controls_only', autoCheckUpdates: false },
        wheelCss: ${JSON.stringify(wheelCss + '\n' + reviewCss)},
        version: '1.0.0',
        mediaBaseUrl: base,
        mediaToken: token,
      };

      const evalScript = (code) => (0, eval)(code);
      evalScript(${JSON.stringify(navSharedJs)});
      evalScript(${JSON.stringify(entityActionsJs)});
      evalScript(${JSON.stringify(soundwaveJs)});
      evalScript(${JSON.stringify(wheelJs)});
      evalScript(${JSON.stringify(bilateralJs)});
      evalScript(${JSON.stringify(aeTreeJs)});
      evalScript(${JSON.stringify(settingsModalJs)});
      evalScript(${JSON.stringify(fileFinderJs)});
      evalScript(${JSON.stringify(mdJs)});
      evalScript(${JSON.stringify(annotCoreJs)});
      evalScript(${JSON.stringify(imageBoardJs)});
      const mountFixtureBoard = window.AnchorWheelImageBoard.mountImageBoard;
      let regressionBoard, deliverNotes;
      window.AnchorWheelImageBoard.mountImageBoard=(host,opts)=>{
        deliverNotes=opts.onSendToAi;
        regressionBoard=mountFixtureBoard(host,opts);
        return regressionBoard;
      };
      evalScript(${JSON.stringify(docViewerJs)});
      evalScript(${JSON.stringify(nativeJs)});

      const waitUntil = async (fn, ms = 3500) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (fn()) return true;
          await new Promise((r) => setTimeout(r, 35));
        }
        return false;
      };

      await waitUntil(() => Boolean(document.querySelector('[data-aw-role="image-board-btn"]')));
      const btn = document.querySelector('[data-aw-role="image-board-btn"]');
      const btnText = btn?.textContent?.trim() || '';
      const defaultUntouched = nativeImg.style.display !== 'none' && !document.getElementById('aw-native-board-overlay');

      // Click to enter GPU light-table board overlay
      btn.click();
      await waitUntil(() => {
        const bdRoot = document.querySelector('#aw-native-board-overlay .aw-bd-root');
        return Boolean(bdRoot && Number(bdRoot.getAttribute('data-bd-ready') || 0) >= 1);
      }, 3000);
      const overlayVisible = Boolean(document.getElementById('aw-native-board-overlay'));
      const overlayTheme = document.getElementById('aw-native-board-overlay')?.getAttribute('data-aw-theme') || '';
      const bdRoot = document.querySelector('#aw-native-board-overlay .aw-bd-root');
      const boardItemCount = Number(bdRoot?.getAttribute('data-bd-items') || 0);
      const boardReadyCount = Number(bdRoot?.getAttribute('data-bd-ready') || 0);
      const boardRenderer = bdRoot?.getAttribute('data-bd-renderer') || '';

      // Mode 1 Left-Chat File-Pill Drag Bridge: drag a chat button.inline-pill onto the open right-pane board!
      const chatPill = document.createElement('button');
      chatPill.type = 'button';
      chatPill.className = 'inline-pill';
      chatPill.setAttribute('data-file-uri', ${JSON.stringify(pathToFileURL(extDropPath).href)});
      chatPill.textContent = 'dropped_ref.png';
      chatPill.style.cssText = 'position:fixed;left:24px;top:120px;z-index:999;';
      document.body.appendChild(chatPill);

      const stageEl = document.querySelector('#aw-native-board-overlay [data-bd-role="stage"]');
      const stageRect = stageEl.getBoundingClientRect();
      const dropX = stageRect.left + stageRect.width * 0.65;
      const dropY = stageRect.top + stageRect.height * 0.5;
      chatPill.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 40, clientY: 130 }));
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: dropX, clientY: dropY }));
      const dragGhostVisible = Boolean(document.querySelector('.aw-bd-chat-drag-pill'));
      const stageDropActive = stageEl.getAttribute('data-drop') === '1';
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: dropX, clientY: dropY }));
      await waitUntil(() => Number(bdRoot?.getAttribute('data-bd-items') || 0) >= 2, 2500);
      const boardCountAfterChatDrag = Number(bdRoot?.getAttribute('data-bd-items') || 0);
      chatPill.setAttribute('data-file-uri',${JSON.stringify(pathToFileURL(nativeTextPath).href)});
      const dt=new DataTransfer();
      const drag=(type,target)=>target.dispatchEvent(new DragEvent(type,{dataTransfer:dt,bubbles:true,cancelable:true,clientX:dropX,clientY:dropY}));
      chatPill.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,button:0,pointerId:2}));
      drag('dragstart',chatPill);
      window.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:2}));
      drag('dragover',stageEl); const nativeMark=dt.getData('application/x-anchorwheel-local-path');
      drag('drop',stageEl);drag('dragend',chatPill);
      await waitUntil(()=>Number(bdRoot?.getAttribute('data-bd-items') || 0)===3);
      const nativeDropCount=Number(bdRoot.getAttribute('data-bd-items'));
      chatPill.remove();

      // Close back to untouched native image preview
      const closeBtn = document.querySelector('#aw-native-board-overlay [data-bd-act="close"]');
      closeBtn?.click();
      await new Promise((r) => setTimeout(r, 120));
      const closeDebug = {
        closeBtnFound: Boolean(closeBtn),
        overlayStillThere: Boolean(document.getElementById('aw-native-board-overlay')),
        nativeDisplay: nativeImg.style.display,
      };
      const restoredNative = !closeDebug.overlayStillThere && closeDebug.nativeDisplay !== 'none';
      // This time begin with the board closed: a native chip drag dropped on the strip opens the free board.
      document.body.appendChild(chatPill);
      const stripBtn=document.querySelector('[data-aw-role="image-board-btn"]');
      drag('dragstart',chatPill);drag('dragover',stripBtn);drag('drop',stripBtn);drag('dragend',chatPill);
      const centreDrop=await waitUntil(()=>Number(document.querySelector('#aw-native-board-overlay .aw-bd-root')?.dataset.bdItems)===1);
      chatPill.remove();

      // Both clipboard mechanisms reject/fail and no fixture composer is present.
      const clipboardDesc=Object.getOwnPropertyDescriptor(navigator,'clipboard');
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw Error('Clipboard unavailable')}}});
      const oldExecCommand=document.execCommand;
      document.execCommand=()=>false;
      const deliveryFailed=await deliverNotes('测试：无输入框与剪贴板');
      regressionBoard.addDraftShape({type:'rect',x1:0,y1:0,x2:130,y2:98});
      const draftNote=document.querySelector('#aw-native-board-overlay [data-bd-role="note-input"]');
      draftNote.value='保留这条批注';
      const boardSendFailed=await regressionBoard.sendPendingToAi();
      const preserved=regressionBoard.getState();
      document.execCommand=oldExecCommand;
      if(clipboardDesc) Object.defineProperty(navigator,'clipboard',clipboardDesc);
      else delete navigator.clipboard;

      const inputBox=document.createElement('div');
      inputBox.dataset.testid='agent-input-box';
      const textBox=document.createElement('textarea');
      inputBox.append(textBox);document.body.append(inputBox);
      const retry=await regressionBoard.sendPendingToAi();
      const populated=textBox.value.includes('保留这条批注');
      inputBox.remove();

      window.__agAnchorWheel?.destroy?.();
      return {
        btnText,
        defaultUntouched,
        overlayVisible,
        overlayTheme,
        boardItemCount,
        boardReadyCount,
        boardRenderer,
        dragGhostVisible,
        stageDropActive,
        boardCountAfterChatDrag,nativeDropCount,nativeMark,
        restoredNative,centreDrop,deliveryFailed,boardSendFailed,preservedPending:preserved.pendingCount,preservedSent:preserved.sentCount,retry,populated,
        closeDebug,
        rpcActions,
      };
    })()`);
      assert.equal(cdpM1.errors.length, 0, `Mode 1 console/runtime errors: ${cdpM1.errors.join(' | ')}`);
    } finally {
      cdpM1.close();
    }

    assert.equal(mode1Res.btnText, '图片画板');
    assert.equal(mode1Res.defaultUntouched, true, 'Mode 1 single-image default view must remain untouched');
    assert.equal(mode1Res.overlayVisible, true);
    assert.equal(mode1Res.overlayTheme, 'crystal');
    assert.equal(mode1Res.boardItemCount, 1);
    assert.ok(mode1Res.boardReadyCount >= 1, 'Mode 1 cross-origin raw image should decode & upload cleanly');
    assert.ok(mode1Res.boardRenderer === 'webgl2' || mode1Res.boardRenderer === 'canvas2d');
    assert.equal(mode1Res.dragGhostVisible, true, 'Dragging a left-chat file pill should display floating drag chip');
    assert.equal(mode1Res.stageDropActive, true, 'Hovering dragged chat pill over board stage should activate drop highlight');
    assert.equal(mode1Res.nativeDropCount,3,'HTML5 drag continues after pointercancel');
    assert.equal(mode1Res.nativeMark,nativeTextPath);
    assert.equal(mode1Res.boardCountAfterChatDrag, 2, 'Dropping chat file pill onto Mode 1 board should add image at drop point');
    assert.deepEqual(mode1Res.deliveryFailed,{ok:false,mode:'failed'});
    assert.equal(mode1Res.boardSendFailed.ok,false);
    assert.equal(mode1Res.preservedPending,1);
    assert.equal(mode1Res.preservedSent,0);
    assert.equal(mode1Res.retry.ok,true);
    assert.equal(mode1Res.populated,true);
    assert.equal(mode1Res.centreDrop,true,'Dropping on the always-visible toolbar opens the free board');
    assert.equal(mode1Res.restoredNative, true, JSON.stringify(mode1Res.closeDebug));
    assert.ok(mode1Res.rpcActions.includes('getImageBoard'));
    assert.ok(mode1Res.rpcActions.includes('resolveImageBoardItem'));

    assert.equal(cdp.errors.length, 0, `Unexpected browser console/runtime errors: ${cdp.errors.join(' | ')}`);
  } finally {
    cdp?.close();
    try { child.kill(); } catch {}
    await inst.stop();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
