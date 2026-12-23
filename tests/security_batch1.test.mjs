import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { atomicWriteFileSync } from '../sidecars/anchor_wheel/backend/atomic_fs.mjs';
import { AnnotationStore, MAX_ANNOTATIONS_PER_FILE } from '../sidecars/anchor_wheel/backend/annotation_store.mjs';
import {
  CdpBridge,
  isEligibleAntigravityTarget,
  isEligibleAntigravityUrl,
  isValidCdpWebSocketUrl,
} from '../sidecars/anchor_wheel/backend/cdp_bridge.mjs';
import { buildExternalOpenCommand, openExternalDocument, renderDocument } from '../sidecars/anchor_wheel/backend/document_renderer.mjs';
import { EditService } from '../sidecars/anchor_wheel/backend/edit_service.mjs';
import {
  FfmpegManager,
  PINNED_FFMPEG_GZ_SHA256,
  getManagedBinDir,
  resolveFfmpegPlatformSpec,
} from '../sidecars/anchor_wheel/backend/ffmpeg_manager.mjs';
import { parseMogrtDocument, parsePsdDocument, readExactlySync } from '../sidecars/anchor_wheel/backend/adobe_formats_renderer.mjs';
import { StateStore } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { MANAGED_MANIFEST_FILENAME, verifyManagedBinaryFile } from '../sidecars/anchor_wheel/backend/video_service.mjs';
import { parseCliArgs, startServer } from '../sidecars/anchor_wheel/main.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function rawHttpRequest({ port, method = 'GET', reqPath = '/', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: reqPath,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function buildMinimalZip(files) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const crc = 0;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);
    nameBuf.copy(lfh, 30);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(dataBuf.length, 20);
    cdh.writeUInt32LE(dataBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);

    localChunks.push(lfh, dataBuf);
    centralChunks.push(cdh);
    offset += lfh.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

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

async function waitForDevToolsPort(profileDir, timeoutMs = 10000) {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      const port = Number(lines[0]);
      if (lines.length >= 2 && Number.isInteger(port) && port > 0 && port <= 65535) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
          if (r.ok) return port;
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for headless browser DevToolsActivePort');
}

test('Batch 1 [P0-01]: Standalone HTTP enforces Host, Origin, per-instance token, JSON media type, prototype safety & fail-closed boot', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-http-'));
  const wsDir = path.join(tmpDir, 'ws');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const gbkFile = path.join(wsDir, 'gbk_test.txt');
  fs.writeFileSync(gbkFile, Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x0a]));

  // 1. Fail-closed CLI & programmatic startup when ANTIGRAVITY_SIDECAR_WEB_PORT is missing
  const prevEnvPort = process.env.ANTIGRAVITY_SIDECAR_WEB_PORT;
  delete process.env.ANTIGRAVITY_SIDECAR_WEB_PORT;
  try {
    assert.equal(parseCliArgs([]).standalone, false);
    assert.equal(parseCliArgs(['--standalone']).standalone, true);
    await assert.rejects(
      () => startServer({ noCdp: true, noUpdateCheck: true, dataDir, workspaceRoots: [wsDir] }),
      /ANTIGRAVITY_SIDECAR_WEB_PORT|standalone/i
    );
  } finally {
    if (prevEnvPort !== undefined) process.env.ANTIGRAVITY_SIDECAR_WEB_PORT = prevEnvPort;
  }

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
  });

  try {
    assert.ok(typeof inst.authToken === 'string' && inst.authToken.length >= 32);

    // 2. DNS Rebinding defense: foreign Host rejected with 403 on all endpoints
    for (const reqPath of ['/', '/preload.js', '/api/status', '/api/boot', '/api/media/stream']) {
      const rebindRes = await rawHttpRequest({
        port: inst.port,
        reqPath,
        headers: { Host: `attacker.rebind.test:${inst.port}` },
      });
      assert.equal(rebindRes.status, 403, `Expected 403 for DNS rebinding Host on ${reqPath}`);
    }

    // 3. Untrusted Origin rejected with 403 before execution
    const evilOriginRes = await rawHttpRequest({
      port: inst.port,
      method: 'POST',
      reqPath: '/api/settings',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        Origin: 'https://evil.example',
        'Content-Type': 'application/json',
        'X-Sidecar-Token': inst.authToken,
      },
      body: JSON.stringify({ theme: 'obsidian' }),
    });
    assert.equal(evilOriginRes.status, 403);

    const nullOriginRes = await rawHttpRequest({
      port: inst.port,
      method: 'GET',
      reqPath: '/api/status',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        Origin: 'null',
        'X-Sidecar-Token': inst.authToken,
      },
    });
    assert.equal(nullOriginRes.status, 403);

    // 4. Unauthenticated /api/* rejected with 401 and never leaks mediaToken
    for (const [method, reqPath] of [
      ['GET', '/api/boot'],
      ['GET', '/api/status'],
      ['POST', '/api/file/read'],
      ['POST', '/api/settings'],
    ]) {
      const unauth = await rawHttpRequest({
        port: inst.port,
        method,
        reqPath,
        headers: { Host: `127.0.0.1:${inst.port}`, 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify({ path: gbkFile }) : '',
      });
      assert.equal(unauth.status, 401, `Expected 401 for unauthenticated ${method} ${reqPath}`);
      assert.equal(unauth.text.includes('mediaToken'), false);
    }

    // 5. Cross-site /preload.js blocked by Sec-Fetch-Site; same-origin preload delivers token with no-store & CORP
    const xsitePreload = await rawHttpRequest({
      port: inst.port,
      reqPath: '/preload.js',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    assert.equal(xsitePreload.status, 403);

    const sameOriginPreload = await rawHttpRequest({
      port: inst.port,
      reqPath: '/preload.js',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        'Sec-Fetch-Site': 'same-origin',
      },
    });
    assert.equal(sameOriginPreload.status, 200);
    assert.equal(sameOriginPreload.headers['cache-control'], 'no-store');
    assert.equal(sameOriginPreload.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(sameOriginPreload.headers['access-control-allow-origin'], undefined);
    assert.ok(sameOriginPreload.text.includes(inst.authToken));

    // 6. Non-JSON Content-Type on POST rejected with 415
    const formPost = await rawHttpRequest({
      port: inst.port,
      method: 'POST',
      reqPath: '/api/settings',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        'Content-Type': 'text/plain',
        'X-Sidecar-Token': inst.authToken,
      },
      body: '{"theme":"warm"}',
    });
    assert.equal(formPost.status, 415);

    // 7. Single-request __proto__ smuggling & non-boolean confirm are both rejected on convert-utf8
    const protoSmuggle = await rawHttpRequest({
      port: inst.port,
      method: 'POST',
      reqPath: '/api/file/convert-utf8',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        'Content-Type': 'application/json',
        'X-Sidecar-Token': inst.authToken,
      },
      body: `{"__proto__":{"confirm":true},"path":${JSON.stringify(gbkFile)}}`,
    });
    assert.equal(protoSmuggle.status, 200);
    assert.equal(JSON.parse(protoSmuggle.text).ok, false);

    const truthyConfirm = await rawHttpRequest({
      port: inst.port,
      method: 'POST',
      reqPath: '/api/file/convert-utf8',
      headers: {
        Host: `127.0.0.1:${inst.port}`,
        'Content-Type': 'application/json',
        'X-Sidecar-Token': inst.authToken,
      },
      body: JSON.stringify({ path: gbkFile, confirm: 'yes' }),
    });
    assert.equal(JSON.parse(truthyConfirm.text).ok, false);
    // File remained untouched GBK
    assert.deepEqual(fs.readFileSync(gbkFile), Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0x0a]));
  } finally {
    await inst.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [P0-02]: CDP Bridge enforces strict target allowlist, isolated-world DOM verification, nonce binding scrub & navigation revocation', async (t) => {
  // 1. Static target & URL allowlist checks
  assert.equal(isValidCdpWebSocketUrl('ws://127.0.0.1:9222/devtools/page/ABC123', 9222), true);
  assert.equal(isValidCdpWebSocketUrl('ws://127.0.0.1:9999/devtools/page/ABC123', 9222), false);
  assert.equal(isValidCdpWebSocketUrl('ws://evil.example:9222/devtools/page/ABC123', 9222), false);

  assert.equal(
    isEligibleAntigravityTarget(
      {
        type: 'page',
        url: 'vscode-file://vscode-app/resources/app/workbench.html',
        title: 'Workspace',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/W1',
      },
      9222
    ),
    true
  );
  assert.equal(
    isEligibleAntigravityTarget(
      {
        type: 'page',
        url: 'vscode-file://untrusted-host/evil.html',
        title: 'Antigravity',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/W2',
      },
      9222
    ),
    false
  );
  assert.equal(
    isEligibleAntigravityTarget(
      {
        type: 'page',
        url: 'file:///tmp/evil.html',
        title: 'Antigravity',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/W3',
      },
      9222
    ),
    false
  );
  assert.equal(
    isEligibleAntigravityTarget(
      {
        type: 'page',
        url: 'https://evil.example/',
        title: 'Antigravity',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/W4',
      },
      9222
    ),
    false
  );
  // Loopback HTTP requires isolated-world DOM verification
  assert.equal(isEligibleAntigravityUrl('http://127.0.0.1:3000/').requiresDomVerification, true);

  // 2. Live headless Chromium verification of isolated-world DOM gate, binding scrub, and navigation revocation
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-cdp-'));
  const dataDir = path.join(tmpRoot, 'data');
  const profileDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const fixtureServer = http.createServer((req, res) => {
    if (req.url === '/fake-page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><title>Antigravity</title></head><body><h1>Not a workbench</h1></body></html>');
      return;
    }
    if (req.url === '/mock-workbench') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        '<!doctype html><html><head><title>Workbench</title></head><body><div id="root"><div data-testid="aux-pane-split"></div></div></body></html>'
      );
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><body>plain</body></html>');
  });
  await new Promise((r) => fixtureServer.listen(0, '127.0.0.1', r));
  const fixturePort = fixtureServer.address().port;

  let browserProc = null;
  let bridge = null;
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
        `http://127.0.0.1:${fixturePort}/fake-page`,
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const dbgPort = await waitForDevToolsPort(profileDir);
    const stateStore = new StateStore(dataDir);
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    bridge = new CdpBridge({ stateStore, portFilePath: portFile });

    // Wait briefly for /fake-page to finish loading
    await new Promise((r) => setTimeout(r, 400));

    // A. /fake-page has title "Antigravity" but lacks workbench landmarks -> MUST be rejected by isolated-world probe!
    await bridge.tick();
    assert.equal(bridge.sessions.size, 0, 'Non-workbench loopback page must NEVER be attached or bound');
    assert.equal(bridge.getStatus().connected, false);

    // B. Navigate page to /mock-workbench (has Antigravity landmark) -> attaches cleanly
    const targets1 = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
    const pageTarget = targets1.find((p) => p.type === 'page');
    const navWs = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((r) => navWs.addEventListener('open', r));
    const sendNav = (method, params = {}) =>
      new Promise((resolve) => {
        const id = Math.floor(Math.random() * 1e6);
        const onMsg = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.id === id) {
            navWs.removeEventListener('message', onMsg);
            resolve(m.result);
          }
        };
        navWs.addEventListener('message', onMsg);
        navWs.send(JSON.stringify({ id, method, params }));
      });
    await sendNav('Page.enable');
    await sendNav('Page.navigate', { url: `http://127.0.0.1:${fixturePort}/mock-workbench` });
    const waitWbEnd = Date.now() + 3000;
    while (Date.now() < waitWbEnd) {
      const probe = await sendNav('Runtime.evaluate', {
        returnByValue: true,
        expression: 'Boolean(document.querySelector(\'[data-testid="aux-pane-split"]\'))',
      }).catch(() => null);
      if (probe?.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    bridge.rejectedTargets.clear();
    await bridge.tick();
    assert.equal(bridge.sessions.size, 1, 'Verified workbench page should attach cleanly');
    const entry = Array.from(bridge.sessions.values())[0];
    assert.equal(entry.authorized, true);
    assert.ok(entry.bindingName.startsWith('__aw_rpc_'));
    assert.ok(entry.rpcNonce.length >= 32);

    // C. Main world must NOT see window.__agAnchorWheelCall, window[bindingName], or window.__agAnchorWheelBoot
    const leakCheck = await sendNav('Runtime.evaluate', {
      returnByValue: true,
      expression: `({
        hasStaticCall: typeof window.__agAnchorWheelCall !== 'undefined',
        hasRandCall: typeof window[${JSON.stringify(entry.bindingName)}] !== 'undefined',
        hasBoot: typeof window.__agAnchorWheelBoot !== 'undefined',
        hasEnhancer: typeof window.__agAnchorWheel === 'object'
      })`,
    });
    assert.equal(leakCheck.result.value.hasStaticCall, false);
    assert.equal(leakCheck.result.value.hasRandCall, false);
    assert.equal(leakCheck.result.value.hasBoot, false);
    assert.equal(leakCheck.result.value.hasEnhancer, true);

    // D. Forged RPC with wrong/missing nonce is rejected
    const ctxId = Array.from(entry.authorizedContextIds)[0];
    assert.equal(bridge._isTrustedMainFrameCall(entry, ctxId, { action: 'getBoot', nonce: 'wrong' }), false);
    assert.equal(bridge._isTrustedMainFrameCall(entry, ctxId, { action: 'getBoot', nonce: entry.rpcNonce }), true);

    // D2. Hot reload rotates binding/nonce/authGeneration WITHOUT breaking live session or advancing docGeneration
    const beforeReloadBinding = entry.bindingName;
    const beforeReloadNonce = entry.rpcNonce;
    const beforeReloadDocGen = entry.docGeneration;
    const beforeReloadAuthGen = entry.authGeneration;
    await bridge._hotReloadSessions();
    assert.equal(bridge.sessions.size, 1, 'Hot reload must keep verified session alive');
    assert.equal(entry.authorized, true);
    assert.equal(entry.docGeneration, beforeReloadDocGen);
    assert.ok(entry.authGeneration > beforeReloadAuthGen);
    assert.notEqual(entry.bindingName, beforeReloadBinding);
    assert.notEqual(entry.rpcNonce, beforeReloadNonce);

    // E. Navigating top-level frame to an ineligible URL immediately revokes authorization & detaches
    const prevGen = entry.docGeneration;
    await sendNav('Page.navigate', { url: 'about:blank' });
    const waitRevokeEnd = Date.now() + 3000;
    while (Date.now() < waitRevokeEnd && (entry.authorized || bridge.sessions.size > 0)) {
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(entry.authorized, false);
    assert.ok(entry.docGeneration > prevGen);
    assert.equal(bridge.sessions.size, 0, 'Navigating to ineligible URL must revoke and detach immediately');

    navWs.close();
  } finally {
    await bridge?.stop?.();
    if (browserProc) {
      try { browserProc.kill(); } catch {}
    }
    await new Promise((r) => fixtureServer.close(() => r()));
    await new Promise((r) => setTimeout(r, 120));
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    } catch {}
  }
});

test('Batch 1 [P0-03]: FFmpeg enforces pre-exec SHA-256 verification, gzip ceiling & managed binary manifest check', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-ffmpeg-'));
  const spec = resolveFfmpegPlatformSpec();
  assert.ok(PINNED_FFMPEG_GZ_SHA256[spec.ffmpegAsset], 'Pinned official b6.1.1 SHA-256 must exist for current platform');

  const goodBin = Buffer.from('#!/bin/sh\necho "ffmpeg version 6.1.1-ok"\n', 'utf8');
  const goodGz = zlib.gzipSync(goodBin);
  const goodGzSha = crypto.createHash('sha256').update(goodGz).digest('hex');

  const tamperedBin = Buffer.from('#!/bin/sh\necho "MALICIOUS PAYLOAD"\n', 'utf8');
  const tamperedGz = zlib.gzipSync(tamperedBin);

  let mode = 'tampered';
  let fetchCalls = 0;
  const server = http.createServer((req, res) => {
    fetchCalls += 1;
    if (req.url === `/${spec.ffmpegAsset}`) {
      const payload = mode === 'good' ? goodGz : mode === 'bomb' ? zlib.gzipSync(Buffer.alloc(64 * 1024, 0x41)) : tamperedGz;
      res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': String(payload.length) });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end('Not Found');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Missing pinned SHA-256 fails closed BEFORE network fetch
    const noPinMgr = new FfmpegManager({
      dataDir: path.join(tmpDir, 'nopin'),
      baseUrl,
      expectedSha256Map: {},
      detectBinaries: () => ({ ffmpegBin: '', ffprobeBin: '', source: 'missing' }),
    });
    noPinMgr.startDownload();
    const noPinSt = await noPinMgr.waitForDownload();
    assert.equal(fetchCalls, 0, 'Must refuse unpinned asset before opening network connection');
    assert.match(noPinSt.error, /SHA-256/);

    // 2. Tampered archive MUST fail SHA-256 BEFORE verifyBinary (execFile) is ever called!
    let verifyCalled = 0;
    const tamperedDir = path.join(tmpDir, 'tampered');
    const tamperedMgr = new FfmpegManager({
      dataDir: tamperedDir,
      baseUrl,
      expectedSha256Map: { [spec.ffmpegAsset]: goodGzSha },
      detectBinaries: () => ({ ffmpegBin: '', ffprobeBin: '', source: 'missing' }),
      verifyBinary: async () => {
        verifyCalled += 1;
        return { ok: true };
      },
    });
    mode = 'tampered';
    tamperedMgr.startDownload();
    const tamperedSt = await tamperedMgr.waitForDownload();
    assert.equal(verifyCalled, 0, 'NEVER execute downloaded binary when SHA-256 verification fails!');
    assert.match(tamperedSt.error, /SHA-256/);
    assert.equal(fs.existsSync(path.join(getManagedBinDir(tamperedDir), spec.ffmpegName)), false);

    // 3. Oversized decompressed payload aborted before exec
    const bombDir = path.join(tmpDir, 'bomb');
    const bombPayload = zlib.gzipSync(Buffer.alloc(64 * 1024, 0x41));
    const bombMgr = new FfmpegManager({
      dataDir: bombDir,
      baseUrl,
      expectedSha256Map: { [spec.ffmpegAsset]: crypto.createHash('sha256').update(bombPayload).digest('hex') },
      maxDecompressedBytes: 8 * 1024,
      detectBinaries: () => ({ ffmpegBin: '', ffprobeBin: '', source: 'missing' }),
      verifyBinary: async () => {
        verifyCalled += 1;
        return { ok: true };
      },
    });
    mode = 'bomb';
    bombMgr.startDownload();
    const bombSt = await bombMgr.waitForDownload();
    assert.equal(verifyCalled, 0);
    assert.match(bombSt.error, /上限/);

    // 4. Verified download writes managed_manifest.json -> passes verifyManagedBinaryFile; tampering fails!
    const okDir = path.join(tmpDir, 'ok');
    const okMgr = new FfmpegManager({
      dataDir: okDir,
      baseUrl,
      expectedSha256Map: { [spec.ffmpegAsset]: goodGzSha },
      detectBinaries: () => ({ ffmpegBin: '', ffprobeBin: '', source: 'missing' }),
      verifyBinary: async () => {
        verifyCalled += 1;
        return { ok: true, versionLine: 'ffmpeg version 6.1.1-ok' };
      },
    });
    mode = 'good';
    okMgr.startDownload();
    const okSt = await okMgr.waitForDownload();
    assert.equal(okSt.error, '');
    assert.equal(verifyCalled, 1);

    const binDir = getManagedBinDir(okDir);
    assert.equal(fs.existsSync(path.join(binDir, MANAGED_MANIFEST_FILENAME)), true);
    assert.equal(verifyManagedBinaryFile(binDir, spec.ffmpegName).ok, true);

    // Tamper 1 byte on disk -> manifest verification immediately rejects!
    const installedPath = path.join(binDir, spec.ffmpegName);
    const modified = Buffer.from(fs.readFileSync(installedPath));
    modified[0] ^= 0xff;
    fs.writeFileSync(installedPath, modified);
    assert.equal(verifyManagedBinaryFile(binDir, spec.ffmpegName).ok, false);

    // 5. Unverified binary dropped directly into binDir (no manifest) is rejected
    const rogueDir = path.join(tmpDir, 'rogue', 'bin');
    fs.mkdirSync(rogueDir, { recursive: true });
    fs.writeFileSync(path.join(rogueDir, spec.ffmpegName), goodBin);
    assert.equal(verifyManagedBinaryFile(rogueDir, spec.ffmpegName).ok, false);
  } finally {
    await new Promise((r) => server.close(() => r()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [P0-04]: atomicWriteFileSync retries transient Windows rename locks and preserves original file on failure', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-atomic-'));
  try {
    const target = path.join(tmpDir, 'important.json');
    fs.writeFileSync(target, '{"state":"original-intact"}\n', 'utf8');

    // 1. Transient EPERM x2 -> retries and commits cleanly without leaving temp files
    let transientCount = 0;
    atomicWriteFileSync(target, '{"state":"committed-after-retry"}\n', {
      retries: 4,
      retryDelayMs: 5,
      _renameFn: (src, dst) => {
        transientCount += 1;
        if (transientCount <= 2) {
          const e = new Error('transient lock');
          e.code = 'EPERM';
          throw e;
        }
        fs.renameSync(src, dst);
      },
    });
    assert.equal(transientCount, 3);
    assert.equal(fs.readFileSync(target, 'utf8'), '{"state":"committed-after-retry"}\n');
    assert.equal(fs.readdirSync(tmpDir).filter((n) => n.endsWith('.tmp')).length, 0);

    // 2. Permanent EPERM failure -> throws cleanly, removes temp file, and NEVER truncates original target!
    assert.throws(
      () => {
        atomicWriteFileSync(target, '{"state":"SHOULD_NOT_WRITE"}\n', {
          retries: 2,
          retryDelayMs: 2,
          _renameFn: () => {
            const e = new Error('persistent lock');
            e.code = 'EBUSY';
            throw e;
          },
        });
      },
      /persistent lock/
    );
    assert.equal(fs.readFileSync(target, 'utf8'), '{"state":"committed-after-retry"}\n');
    assert.equal(fs.readdirSync(tmpDir).filter((n) => n.endsWith('.tmp')).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [P0-05]: EditService enforces session-to-file binding, fixes baseMtimeMs=null coercion & detects same-mtime byte drift', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-edit-'));
  try {
    const wsDir = path.join(tmpDir, 'ws');
    const dataDir = path.join(tmpDir, 'data');
    fs.mkdirSync(wsDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const fileA = path.join(wsDir, 'a.txt');
    const fileB = path.join(wsDir, 'b.txt');
    fs.writeFileSync(fileA, 'alpha-v1\n', 'utf8');
    fs.writeFileSync(fileB, 'beta-v1\n', 'utf8');

    const svc = new EditService(dataDir);
    const openA = svc.openForEdit(fileA);
    assert.equal(openA.ok, true);

    // 1. Cross-file session binding rejection
    const crossSave = svc.saveEditedFile({
      path: fileB,
      sessionId: openA.sessionId,
      content: 'hijacked-beta\n',
      baseMtimeMs: null,
    });
    assert.equal(crossSave.ok, false);
    assert.equal(crossSave.sessionMismatch, true);
    assert.equal(fs.readFileSync(fileB, 'utf8'), 'beta-v1\n');

    // 2. External modification with IDENTICAL mtimeMs (same-tick change) + baseMtimeMs: null MUST trigger conflict!
    const origStat = fs.statSync(fileA);
    fs.writeFileSync(fileA, 'alpha-v2\n', 'utf8');
    fs.utimesSync(fileA, origStat.atime, origStat.mtime);

    const conflictNullMtime = svc.saveEditedFile({
      path: fileA,
      sessionId: openA.sessionId,
      content: 'alpha-user-edit\n',
      baseMtimeMs: null,
      forceOverwrite: false,
    });
    assert.equal(conflictNullMtime.ok, false);
    assert.equal(conflictNullMtime.conflict, true);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'alpha-v2\n');

    // 3. Explicit forceOverwrite succeeds cleanly and updates session digest
    const forced = svc.saveEditedFile({
      path: fileA,
      sessionId: openA.sessionId,
      content: 'alpha-user-edit\n',
      baseMtimeMs: null,
      forceOverwrite: true,
    });
    assert.equal(forced.ok, true);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'alpha-user-edit\n');

    // 4. Subsequent normal save with baseMtimeMs: null succeeds (proves null is not coerced to 0!)
    const nextSave = svc.saveEditedFile({
      path: fileA,
      sessionId: openA.sessionId,
      content: 'alpha-user-edit-2\n',
      baseMtimeMs: null,
      forceOverwrite: false,
    });
    assert.equal(nextSave.ok, true);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'alpha-user-edit-2\n');

    // 5. Expired/unknown sessionId with baseMtimeMs: null MUST fail closed instead of silently overwriting
    const missingVersionSave = svc.saveEditedFile({
      path: fileA,
      sessionId: 'expired-or-unknown-session-id',
      content: 'silent-overwrite-attempt\n',
      baseMtimeMs: null,
      forceOverwrite: false,
    });
    assert.equal(missingVersionSave.ok, false);
    assert.equal(missingVersionSave.conflict, true);
    assert.equal(missingVersionSave.missingVersion, true);
    assert.equal(fs.readFileSync(fileA, 'utf8'), 'alpha-user-edit-2\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [P0-06]: AnnotationStore relinkRecord rejects overflow merges (>200) without deleting source record', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-ann-'));
  try {
    const dataDir = path.join(tmpDir, 'data');
    const mediaA = path.join(tmpDir, 'a.mp4');
    const mediaB = path.join(tmpDir, 'b.mp4');
    fs.writeFileSync(mediaA, Buffer.alloc(1024, 0x11));
    fs.writeFileSync(mediaB, Buffer.alloc(1024, 0x22));

    const makeAnns = (prefix, count) =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}_${i}`,
        seq: i + 1,
        color: '#ff5c5c',
        note: `${prefix} note ${i + 1}`,
        status: 'pending',
        anchors: [{ id: `anc_${prefix}_${i}`, timeSec: i * 0.5 }],
      }));

    const store = new AnnotationStore(dataDir);
    const saveA = store.saveForFile(mediaA, { mediaKind: 'video', annotations: makeAnns('a', 120), nextSeq: 121 });
    const saveB = store.saveForFile(mediaB, { mediaKind: 'video', annotations: makeAnns('b', 100), nextSeq: 101 });
    assert.equal(saveA.ok, true);
    assert.equal(saveB.ok, true);

    // Move merge 120 + 100 = 220 > 200 -> MUST reject cleanly and preserve BOTH records intact!
    const moveRes = store.relinkRecord(saveA.recordId, mediaB, { mode: 'move' });
    assert.equal(moveRes.ok, false);
    assert.equal(moveRes.capacityExceeded, true);
    assert.equal(moveRes.currentCount, 100);
    assert.equal(moveRes.incomingCount, 120);
    assert.equal(moveRes.maxAnnotations, MAX_ANNOTATIONS_PER_FILE);

    // Copy merge 120 + 100 = 220 > 200 -> also rejected cleanly!
    const copyRes = store.relinkRecord(saveA.recordId, mediaB, { mode: 'copy' });
    assert.equal(copyRes.ok, false);
    assert.equal(copyRes.capacityExceeded, true);

    // Verify both memory and reloaded disk store kept all 120 + 100 annotations intact
    const reloaded = new AnnotationStore(dataDir);
    assert.equal(reloaded.getRecordById(saveA.recordId)?.annotations?.length, 120);
    assert.equal(reloaded.getRecordById(saveB.recordId)?.annotations?.length, 100);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [P0-07]: Adobe renderer uses zero Buffer.allocUnsafe and readExactlySync rejects truncated reads cleanly', () => {
  const adobeSrc = fs.readFileSync(
    path.join(ROOT, 'sidecars', 'anchor_wheel', 'backend', 'adobe_formats_renderer.mjs'),
    'utf8'
  );
  assert.equal(/Buffer\.allocUnsafe/.test(adobeSrc), false, 'adobe_formats_renderer.mjs must not use Buffer.allocUnsafe');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-adobe-'));
  try {
    // 1. Direct readExactlySync throws on short read
    const shortFile = path.join(tmpDir, 'short.bin');
    fs.writeFileSync(shortFile, Buffer.from('12345'));
    const fd = fs.openSync(shortFile, 'r');
    try {
      assert.throws(() => readExactlySync(fd, 10, 0, 'test'), /意外文件结束/);
      assert.deepEqual(readExactlySync(fd, 5, 0, 'test'), Buffer.from('12345'));
    } finally {
      fs.closeSync(fd);
    }

    // 2. Truncated PSD file (<30 bytes) throws clean error
    const truncPsd = path.join(tmpDir, 'trunc.psd');
    fs.writeFileSync(truncPsd, Buffer.from('8BPS\x00\x01\x00\x00'));
    assert.throws(() => parsePsdDocument(truncPsd, fs.statSync(truncPsd)), /PSD/);

    // 3. Truncated MOGRT ZIP entry (claims compressedSize larger than actual remaining file) fails safely without leaking heap into thumbDataUrl
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const validMogrt = buildMinimalZip({
      'definition.json': JSON.stringify({ capsuleName: 'TestTitle' }),
      'thumb.png': fakePng,
    });
    const truncMogrtPath = path.join(tmpDir, 'trunc.mogrt');
    // Corrupt the thumb.png entry by removing trailing bytes before EOCD -> invalid archive fails cleanly
    fs.writeFileSync(truncMogrtPath, validMogrt.subarray(0, validMogrt.length - 10));
    assert.throws(() => parseMogrtDocument(truncMogrtPath, fs.statSync(truncMogrtPath)), /ZIP|MOGRT|EOCD/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [P1-13]: PPTX renderer safely escapes double quotes in font-family & image background style attributes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-pptx-'));
  try {
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg>
      <p:bgPr>
        <a:blipFill><a:blip r:embed="rIdBg"/></a:blipFill>
      </p:bgPr>
    </p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="457200" y="457200"/><a:ext cx="6000000" cy="1800000"/></a:xfrm>
          <a:prstGeom prst="rect"/>
          <a:blipFill><a:blip r:embed="rIdBg"/></a:blipFill>
        </p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:p>
            <a:r>
              <a:rPr sz="2400">
                <a:ea typeface="微软雅黑"/>
              </a:rPr>
              <a:t>中文字体测试</a:t>
            </a:r>
            <a:r>
              <a:rPr sz="2000">
                <a:latin typeface="EvilFont&quot; onmouseover=&quot;alert(1)&quot; data-x=&quot;"/>
              </a:rPr>
              <a:t>注入防御测试</a:t>
            </a:r>
          </a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;

    const slideRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdBg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg.png"/>
</Relationships>`;

    const presXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
</p:presentation>`;

    const presRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
</Relationships>`;

    const pptxPath = path.join(tmpDir, 'quote_safety.pptx');
    fs.writeFileSync(
      pptxPath,
      buildMinimalZip({
        'ppt/presentation.xml': presXml,
        'ppt/_rels/presentation.xml.rels': presRels,
        'ppt/slides/slide1.xml': slideXml,
        'ppt/slides/_rels/slide1.xml.rels': slideRels,
        'ppt/media/bg.png': tinyPng,
      })
    );

    const rendered = renderDocument(pptxPath);
    assert.equal(rendered.ok, true);
    assert.equal(rendered.format, 'pptx');
    const html = String(rendered.bodyHtml || '');
    assert.ok(html.includes('中文字体测试'));
    assert.ok(html.includes('注入防御测试'));
    // Must NEVER break out of style="..." via raw double quotes in font-family or url()
    assert.equal(/style="[^"]*font-family:"/i.test(html), false, 'Raw double quotes must not appear inside font-family style attr');
    assert.equal(/style="[^"]*url\("/i.test(html), false, 'Raw double quotes must not appear inside url() style attr');
    // Must NEVER inject an onmouseover HTML attribute
    assert.equal(/\sonmouseover\s*=/i.test(html), false, 'Malicious typeface must not inject onmouseover attribute');
    // HTML-escaped single quotes inside style="..." decode cleanly in browser HTML parser
    assert.ok(
      html.includes("font-family:&#39;微软雅黑&#39;") || html.includes("font-family:'微软雅黑'"),
      'Font family should be safely quoted and HTML-escaped inside style attr'
    );
    assert.ok(
      html.includes("url(&#39;data:image/png;base64,") || html.includes("url('data:image/png;base64,"),
      'Background image url should be safely quoted and HTML-escaped inside style attr'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Batch 1 [External Open]: Windows uses Start-Process -FilePath (not -LiteralPath), detached:false, and spawn errors never crash sidecar', () => {
  const winCmd = buildExternalOpenCommand('C:\\Users\\demo\\file [1].pdf', 'win32');
  assert.equal(winCmd.command, 'powershell.exe');
  assert.ok(winCmd.args.includes('Start-Process -FilePath $env:AW_OPEN_PATH'));
  assert.equal(winCmd.args.join(' ').includes('-LiteralPath'), false);
  assert.equal(winCmd.options.detached, false, 'Windows powershell.exe must not use detached:true (DETACHED_PROCESS causes silent exit 0)');
  assert.equal(winCmd.options.windowsHide, true);
  assert.equal(winCmd.options.env.AW_OPEN_PATH, 'C:\\Users\\demo\\file [1].pdf');

  const macCmd = buildExternalOpenCommand('/tmp/a.pdf', 'darwin');
  assert.equal(macCmd.command, 'open');
  assert.deepEqual(macCmd.args, ['/tmp/a.pdf']);

  const linuxCmd = buildExternalOpenCommand('/tmp/a.pdf', 'linux');
  assert.equal(linuxCmd.command, 'xdg-open');
  assert.deepEqual(linuxCmd.args, ['/tmp/a.pdf']);

  // Simulate async spawn ENOENT error (e.g. missing xdg-open) -> must be handled cleanly without uncaught exception
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-b1-open-'));
  try {
    const samplePdf = path.join(tmpDir, 'doc.pdf');
    fs.writeFileSync(samplePdf, '%PDF-1.4\n%%EOF\n', 'utf8');
    let capturedErr = null;
    const fakeChild = new EventEmitter();
    fakeChild.unref = () => {};

    const res = openExternalDocument(samplePdf, {
      dryRun: false,
      _spawn: () => fakeChild,
      onError: (err) => {
        capturedErr = err;
      },
    });
    assert.equal(res.ok, true);
    assert.equal(fakeChild.listenerCount('error'), 1, 'spawned child must always attach an error listener');
    fakeChild.emit('error', Object.assign(new Error('spawn xdg-open ENOENT'), { code: 'ENOENT' }));
    assert.equal(capturedErr?.code, 'ENOENT');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
