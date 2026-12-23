import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import {
  buildExternalOpenCommand,
  clearDocumentCache,
  renderDocument,
} from '../sidecars/anchor_wheel/backend/document_renderer.mjs';
import { resolveMarkdownRef } from '../sidecars/anchor_wheel/backend/md_ref_resolver.mjs';
import { StateStore } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { readZipArchiveFromFile } from '../sidecars/anchor_wheel/backend/zip_xml.mjs';
import {
  buildIsolatedBrowserArgs,
  findBrowserExe,
  MiniCdp,
  waitForPortFile,
} from './headless_browser_fixture.mjs';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeStoredZipFile(filePath, entries) {
  const fd = fs.openSync(filePath, 'w');
  try {
    let offset = 0;
    const cds = [];
    for (const ent of entries) {
      const nameBuf = Buffer.from(ent.name, 'utf8');
      const dataBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(String(ent.data || ''), 'utf8');
      const crc = ent.skipCrc ? 0 : crc32(dataBuf);
      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0x0800, 6);
      lh.writeUInt16LE(0, 8);
      lh.writeUInt32LE(crc, 14);
      lh.writeUInt32LE(dataBuf.length, 18);
      lh.writeUInt32LE(dataBuf.length, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      lh.writeUInt16LE(0, 28);
      fs.writeSync(fd, lh);
      fs.writeSync(fd, nameBuf);
      fs.writeSync(fd, dataBuf);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(0, 10);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(dataBuf.length, 20);
      cd.writeUInt32LE(dataBuf.length, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt32LE(offset, 42);
      cds.push(cd, nameBuf);

      offset += lh.length + nameBuf.length + dataBuf.length;
    }
    const cdBuf = Buffer.concat(cds);
    fs.writeSync(fd, cdBuf);

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    fs.writeSync(fd, eocd);
  } finally {
    fs.closeSync(fd);
  }
}

function makeSolidPng(width, height, rgb = [46, 134, 193]) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([t, data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  row[0] = 0;
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = rgb[0];
    row[2 + x * 3] = rgb[1];
    row[3 + x * 3] = rgb[2];
  }
  const raw = Buffer.alloc(row.length * height);
  for (let y = 0; y < height; y++) row.copy(raw, y * row.length);
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

test('Windows buildExternalOpenCommand disables detached so powershell.exe actually runs -Command', async () => {
  const winCmd = buildExternalOpenCommand('C:\\demo\\《测试》 [1].pptx', 'win32');
  assert.equal(winCmd.command, 'powershell.exe');
  assert.equal(winCmd.options.detached, false);
  assert.equal(winCmd.options.windowsHide, true);
  assert.equal(winCmd.options.stdio, 'ignore');
  assert.equal(winCmd.options.env.AW_OPEN_PATH, 'C:\\demo\\《测试》 [1].pptx');

  if (process.platform === 'win32') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-ps-open-'));
    const marker = path.join(tmpDir, '《验证》 [1].txt');
    try {
      const code = await new Promise((resolve, reject) => {
        const child = spawn(
          winCmd.command,
          ['-NoProfile', '-NonInteractive', '-Command', 'Set-Content -LiteralPath $env:AW_OPEN_PATH -Value "ok" -Encoding UTF8'],
          {
            ...winCmd.options,
            env: { ...winCmd.options.env, AW_OPEN_PATH: marker },
          }
        );
        child.on('error', reject);
        child.on('exit', resolve);
      });
      assert.equal(code, 0);
      assert.equal(fs.existsSync(marker), true, 'powershell.exe with detached:false must execute -Command');
      assert.equal(fs.readFileSync(marker, 'utf8').trim(), 'ok');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
});

test('Large >32MB PPTX with embedded video renders cleanly via bounded fd-backed ZIP reader while >32MB PDF stays guarded', () => {
  clearDocumentCache();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-big-pptx-'));
  try {
    const bigPptx = path.join(tmpDir, '《纸灯寻光》_33MB实测.pptx');
    const dummyMp4 = Buffer.alloc(33 * 1024 * 1024, 0x00);
    writeStoredZipFile(bigPptx, [
      {
        name: 'ppt/presentation.xml',
        data: `<?xml version="1.0" encoding="UTF-8"?>
          <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
            <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
            <p:sldSz cx="12192000" cy="6858000"/>
          </p:presentation>`,
      },
      {
        name: 'ppt/_rels/presentation.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8"?>
          <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
            <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
          </Relationships>`,
      },
      {
        name: 'ppt/slides/slide1.xml',
        data: `<?xml version="1.0" encoding="UTF-8"?>
          <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
            <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>纸灯寻光大体积直览验证</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
          </p:sld>`,
      },
      {
        name: 'ppt/media/media1.mp4',
        data: dummyMp4,
        skipCrc: true,
      },
    ]);

    assert.ok(fs.statSync(bigPptx).size > 32 * 1024 * 1024);

    // Direct fd-backed reader check: skips huge entry and closes cleanly
    const zip = readZipArchiveFromFile(bigPptx);
    try {
      assert.equal(zip.hasEntry('ppt/slides/slide1.xml'), true);
      assert.equal(zip.hasEntry('ppt/media/media1.mp4'), true);
      assert.ok(zip.getEntryText('ppt/slides/slide1.xml').includes('纸灯寻光大体积直览验证'));
      assert.throws(() => zip.getEntryBuffer('ppt/media/media1.mp4'), /exceeds size cap/i);
    } finally {
      zip.close();
    }

    // End-to-end renderDocument check on >32MB PPTX
    const rendered = renderDocument(bigPptx);
    assert.equal(rendered.ok, true, rendered.error || '33MB PPTX should render via fd-backed lazy ZIP');
    assert.equal(rendered.format, 'pptx');
    assert.equal(rendered.outline.length, 1);
    assert.ok(rendered.bodyHtml.includes('纸灯寻光大体积直览验证'));

    // Markdown reference resolver should treat 33MB PPTX as previewable
    const mdRef = resolveMarkdownRef({
      rawTarget: path.basename(bigPptx),
      kind: 'markdown',
      sourceDir: tmpDir,
      searchRoots: [tmpDir],
    });
    assert.equal(mdRef.openable, true);
    assert.equal(mdRef.category, 'local_file_previewable');

    // Non-ZIP >32MB file (e.g. sparse 33MB PDF) still returns tooLarge with matching button text
    const hugePdf = path.join(tmpDir, 'huge.pdf');
    const pfd = fs.openSync(hugePdf, 'w');
    fs.ftruncateSync(pfd, 33 * 1024 * 1024);
    fs.closeSync(pfd);
    const pdfRes = renderDocument(hugePdf);
    assert.equal(pdfRes.ok, false);
    assert.equal(pdfRes.tooLarge, true);
    assert.ok(pdfRes.error.includes('用系统软件打开'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('StateStore defaults sidebarPreviewLimitWidth to false and persists boolean toggle cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-width-store-'));
  try {
    const store = new StateStore(tmpDir);
    assert.equal(store.getSettings().sidebarPreviewLimitWidth, false);

    store.updateSettings({ sidebarPreviewLimitWidth: true });
    assert.equal(store.getSettings().sidebarPreviewLimitWidth, true);

    const reloaded = new StateStore(tmpDir);
    assert.equal(reloaded.getSettings().sidebarPreviewLimitWidth, true);

    reloaded.updateSettings({ sidebarPreviewLimitWidth: 'invalid' });
    assert.equal(reloaded.getSettings().sidebarPreviewLimitWidth, true);

    reloaded.updateSettings({ sidebarPreviewLimitWidth: false });
    assert.equal(reloaded.getSettings().sidebarPreviewLimitWidth, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Headless Chromium E2E: uncapped fluid sidebar width by default & opt-in legacy width cap toggle in Settings', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge available for headless E2E');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-fluid-e2e-'));
  const dataDir = path.join(tmpDir, 'data');
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const widePngPath = path.join(tmpDir, 'wide_scene.png');
  fs.writeFileSync(widePngPath, makeSolidPng(1400, 900, [58, 125, 198]));
  const widePngDataUrl = `data:image/png;base64,${fs.readFileSync(widePngPath).toString('base64')}`;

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
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1100,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const url = `http://127.0.0.1:${inst.port}/?conversationId=e2e-fluid`;
    await cdp.send('Page.navigate', { url });
    await new Promise((r) => setTimeout(r, 400));

    const res = await cdp.evalJson(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const reader = document.getElementById('aw-reader');
      if (!reader) return { ok: false, error: 'missing #aw-reader' };
      // Wait for app.js initial async boot() to finish painting home desk so it never overwrites #aw-reader mid-test
      for (let i = 0; i < 60 && !reader.querySelector('.aw-home-desk'); i++) {
        await wait(50);
      }
      await wait(80);

      // 1. Default fluid mode: open standalone wide image (1400x900) in Mode 2
      const imgUrl = ${JSON.stringify(widePngDataUrl)};
      reader.removeAttribute('data-aw-doc-mode');
      reader.innerHTML = '<div class="aw-media-img-shell"><div class="aw-media-frame"><img id="e2e-img" src="' + imgUrl + '" /></div></div>';
      const imgEl = document.getElementById('e2e-img');
      await new Promise((r) => { if (imgEl.complete) r(); else { imgEl.onload = r; imgEl.onerror = r; } });
      await wait(60);
      const fluidImgRect = imgEl.getBoundingClientRect();

      // 2. Default fluid mode: mount video, slides, adobe, and markdown viewers inside #aw-reader
      reader.setAttribute('data-aw-doc-mode', '1');
      const vCtrl = window.AnchorWheelDocViewer.mountDocumentViewer(reader, {
        ok: true,
        format: 'video',
        formatLabel: 'MP4 视频',
        badge: 'MP4',
        path: ${JSON.stringify(path.join(tmpDir, 'demo.mp4'))},
        title: 'demo.mp4',
        mediaKind: 'video',
        streamUrl: '',
        durationSec: 12,
        width: 1920,
        height: 1080,
      }, { limitPreviewWidth: false });
      await wait(60);
      const fluidVideoCanvasW = reader.querySelector('.aw-doc-canvas-media')?.getBoundingClientRect().width || 0;
      const fluidVideoMaxH = getComputedStyle(reader.querySelector('.aw-video-el')).maxHeight;

      // Toggle limitPreviewWidth dynamically via controller API
      vCtrl.setLimitPreviewWidth(true);
      await wait(40);
      const limitedVideoCanvasW = reader.querySelector('.aw-doc-canvas-media')?.getBoundingClientRect().width || 0;
      vCtrl.destroy();

      // Slides
      const sCtrl = window.AnchorWheelDocViewer.mountDocumentViewer(reader, {
        ok: true,
        format: 'pptx',
        formatLabel: 'PPT',
        badge: 'PPTX',
        path: ${JSON.stringify(path.join(tmpDir, 'deck.pptx'))},
        title: 'deck.pptx',
        bodyHtml: '<div class="aw-slides-deck"><section class="aw-slide-frame-wrap"><div class="aw-slide-stage" style="aspect-ratio:16/9">Slide 1</div></section></div>',
      }, { limitPreviewWidth: false });
      await wait(40);
      const fluidSlideW = reader.querySelector('.aw-doc-canvas-slides')?.getBoundingClientRect().width || 0;
      sCtrl.setLimitPreviewWidth(true);
      await wait(40);
      const limitedSlideW = reader.querySelector('.aw-doc-canvas-slides')?.getBoundingClientRect().width || 0;
      sCtrl.destroy();

      // Adobe preview image (1400x900)
      const aCtrl = window.AnchorWheelDocViewer.mountDocumentViewer(reader, {
        ok: true,
        format: 'adobe_psd',
        formatLabel: 'PSD',
        badge: 'PSD',
        path: ${JSON.stringify(path.join(tmpDir, 'art.psd'))},
        title: 'art.psd',
        bodyHtml: '<div class="aw-adobe-view"><div class="aw-adobe-preview-stage"><img class="aw-adobe-preview-img" src="' + ${JSON.stringify(widePngDataUrl)} + '" /></div></div>',
      }, { limitPreviewWidth: false });
      const adobeImg = reader.querySelector('.aw-adobe-preview-img');
      await new Promise((r) => { if (adobeImg.complete) r(); else { adobeImg.onload = r; adobeImg.onerror = r; } });
      await wait(40);
      const fluidAdobeW = reader.querySelector('.aw-adobe-view')?.getBoundingClientRect().width || 0;
      const fluidAdobeImgH = adobeImg.getBoundingClientRect().height || 0;
      aCtrl.setLimitPreviewWidth(true);
      await wait(40);
      const limitedAdobeW = reader.querySelector('.aw-adobe-view')?.getBoundingClientRect().width || 0;
      const limitedAdobeImgH = adobeImg.getBoundingClientRect().height || 0;
      aCtrl.destroy();

      // 3. Toggle via Settings Modal UI ("预览与阅读" -> #aw-sm-limit-width -> Save) and verify persistence & Mode 2 image cap
      document.getElementById('aw-btn-settings')?.click();
      await wait(120);
      const previewTab = document.querySelector('[data-aw-sm-tab="preview"]');
      previewTab?.click();
      await wait(120);
      const limitCb = document.getElementById('aw-sm-limit-width');
      const initialChecked = Boolean(limitCb?.checked);
      if (limitCb && !limitCb.checked) {
        limitCb.checked = true;
        limitCb.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.getElementById('aw-sm-save')?.click();
      await wait(240);

      const rootAttrAfterSave = document.documentElement.getAttribute('data-aw-limit-width');
      reader.removeAttribute('data-aw-doc-mode');
      reader.innerHTML = '<div class="aw-media-img-shell"><div class="aw-media-frame"><img id="e2e-img-lim" src="' + imgUrl + '" /></div></div>';
      const imgLimEl = document.getElementById('e2e-img-lim');
      await new Promise((r) => { if (imgLimEl.complete) r(); else { imgLimEl.onload = r; imgLimEl.onerror = r; } });
      await wait(60);
      const limitedImgRect = imgLimEl.getBoundingClientRect();

      return {
        ok: true,
        fluidImgW: fluidImgRect.width,
        fluidImgH: fluidImgRect.height,
        limitedImgW: limitedImgRect.width,
        limitedImgH: limitedImgRect.height,
        fluidVideoCanvasW,
        limitedVideoCanvasW,
        fluidVideoMaxH,
        fluidSlideW,
        limitedSlideW,
        fluidAdobeW,
        limitedAdobeW,
        fluidAdobeImgH,
        limitedAdobeImgH,
        initialChecked,
        rootAttrAfterSave,
      };
    })()`, 15000);

    assert.equal(res.ok, true, res.error || 'E2E script failed');
    assert.equal(res.initialChecked, false, 'sidebarPreviewLimitWidth checkbox should default to unchecked');
    assert.equal(res.rootAttrAfterSave, '1', 'Saving checkbox should immediately set data-aw-limit-width="1"');

    // Default uncapped checks at 1440px wide viewport
    assert.ok(res.fluidVideoCanvasW > 1250, `Expected fluid video canvas >1250px, got ${res.fluidVideoCanvasW}`);
    assert.ok(res.fluidSlideW > 1250, `Expected fluid slide canvas >1250px, got ${res.fluidSlideW}`);
    assert.ok(res.fluidAdobeW > 1250, `Expected fluid adobe view >1250px, got ${res.fluidAdobeW}`);
    assert.ok(res.fluidAdobeImgH > 600, `Expected fluid adobe preview image height >600px, got ${res.fluidAdobeImgH}`);
    assert.ok(res.fluidImgW > 1250, `Expected fluid standalone image width >1250px, got ${res.fluidImgW}`);

    // Opt-in legacy cap checks
    assert.ok(res.limitedVideoCanvasW <= 981 && res.limitedVideoCanvasW >= 960, `Expected legacy video cap ~980px, got ${res.limitedVideoCanvasW}`);
    assert.ok(res.limitedSlideW <= 881 && res.limitedSlideW >= 860, `Expected legacy slide cap ~880px, got ${res.limitedSlideW}`);
    assert.ok(res.limitedAdobeW <= 861 && res.limitedAdobeW >= 740, `Expected legacy adobe cap 760-860px, got ${res.limitedAdobeW}`);
    assert.ok(res.limitedAdobeImgH <= 421, `Expected legacy adobe image height <=420px, got ${res.limitedAdobeImgH}`);
    assert.ok(res.limitedImgH <= 775, `Expected legacy standalone image height <=70vh (~770px), got ${res.limitedImgH}`);
    assert.ok(res.limitedImgW < res.fluidImgW - 100, `Expected legacy cap to constrain image width (${res.limitedImgW} vs ${res.fluidImgW})`);
  } finally {
    try { cdp?.close(); } catch {}
    try { child.kill(); } catch {}
    await inst.stop();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
  }
});
