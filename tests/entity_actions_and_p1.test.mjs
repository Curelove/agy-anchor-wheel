import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CdpBridge } from '../sidecars/anchor_wheel/backend/cdp_bridge.mjs';
import { renderDocument } from '../sidecars/anchor_wheel/backend/document_renderer.mjs';
import { extractMarkdownOutline, extractRawMarkdownRefs } from '../sidecars/anchor_wheel/backend/md_ref_resolver.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import '../sidecars/anchor_wheel/shared/nav_shared.js';
import '../sidecars/anchor_wheel/shared/entity_actions.js';
import '../sidecars/anchor_wheel/shared/markdown_render.js';

const EA = globalThis.AnchorWheelEntityActions;
const MD = globalThis.AnchorWheelMarkdown;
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

function buildIsolatedBrowserArgs(exe, profileDir) {
  const defaultDir = path.join(profileDir, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  fs.writeFileSync(
    path.join(defaultDir, 'Preferences'),
    JSON.stringify({ signin: { allowed: false }, sync: { suppress_start: true } }),
    'utf8'
  );
  const args = [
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
    '--window-size=1280,820',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
  ];
  if (/msedge/i.test(path.basename(exe))) {
    args.push(
      '--disable-features=msImplicitSignIn,msEdgeSignInFromWeb,msEdgeAccountConsistency,msEdgeSync,msEdgeOnRamp'
    );
  }
  args.push('about:blank');
  return args;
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
        if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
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
  async evalAsync(expression) {
    const r = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r?.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'Eval exception');
    }
    return r?.result?.value;
  }
}

function buildMinimalZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(String(content || ''), 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt32LE(0, 14);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, nameBuf, dataBuf);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt32LE(0, 16);
    ch.writeUInt32LE(dataBuf.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt32LE(offset, 42);
    centralParts.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + dataBuf.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

test('EntityActions frozen composer formats: normal files/dirs, spaces, diagnostics, blocked_sensitive, and all 5 P1 coordinates', () => {
  const roots = ['C:\\Work\\proj'];

  // 1. Normal existing file & directory (workspace-relative vs external, spaces vs no-space)
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Work\\proj\\src\\main.js' }, roots),
    '@src/main.js '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'directory', path: 'C:\\Work\\proj\\docs\\api', isDirectory: true }, roots),
    '@docs/api/ '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'D:\\Outside\\notes.md' }, roots),
    '@D:/Outside/notes.md '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'directory', path: 'D:\\Outside\\dir', isDirectory: true }, roots),
    '@D:/Outside/dir/ '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Work\\proj\\docs\\my report\\v2 final.md' }, roots),
    '`@docs/my report/v2 final.md` '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'directory', path: 'C:\\Work\\proj\\my folder', isDirectory: true }, roots),
    '`@my folder/` '
  );

  // 2. Diagnostic unresolved_ref exact templates
  assert.equal(
    EA.formatEntityForComposer(
      {
        kind: 'unresolved_ref',
        category: 'missing_file',
        sourcePath: 'C:\\Work\\proj\\docs\\plan.md',
        sourceLine: 42,
        rawTarget: 'assets/missing.png',
      },
      roots
    ),
    '在 @docs/plan.md#L42 中引用的 `assets/missing.png` 本地尚未找到，请核对路径或补充生成。 '
  );
  assert.equal(
    EA.formatEntityForComposer(
      {
        kind: 'unresolved_ref',
        category: 'missing_file',
        sourcePath: 'C:\\Work\\proj\\docs\\my plan.md',
        rawTarget: 'assets/missing.png',
      },
      roots
    ),
    '在 `@docs/my plan.md` 中引用的 `assets/missing.png` 本地尚未找到，请核对路径或补充生成。 '
  );
  assert.equal(
    EA.formatEntityForComposer(
      {
        kind: 'unresolved_ref',
        category: 'ambiguous_name',
        sourcePath: 'C:\\Work\\proj\\docs\\plan.md',
        sourceLine: 12,
        rawTarget: 'config.json',
        candidates: [
          { resolvedPath: 'C:\\Work\\proj\\app\\config.json' },
          { resolvedPath: 'C:\\Work\\proj\\pkg\\config.json' },
          { resolvedPath: 'C:\\Work\\proj\\test\\config.json' },
          { resolvedPath: 'C:\\Work\\proj\\extra\\config.json' },
        ],
      },
      roots
    ),
    '在 @docs/plan.md#L12 中引用的 `config.json` 在工作区存在多处同名候选（app/config.json、pkg/config.json、test/config.json），请明确具体路径。 '
  );
  assert.equal(
    EA.formatEntityForComposer(
      {
        kind: 'unresolved_ref',
        category: 'wildcard_pattern',
        sourcePath: 'C:\\Work\\proj\\docs\\plan.md',
        sourceLine: 18,
        rawTarget: 'renders/*.png',
        matchCount: 7,
      },
      roots
    ),
    '在 @docs/plan.md#L18 中的通配引用 `renders/*.png`（当前目录匹配 7 个文件） '
  );

  // 3. blocked_sensitive & sensitive paths MUST NEVER emit @ path
  assert.equal(
    EA.formatEntityForComposer(
      {
        kind: 'unresolved_ref',
        category: 'blocked_sensitive',
        sourcePath: 'C:\\Work\\proj\\docs\\plan.md',
        rawTarget: '.env',
      },
      roots
    ),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Work\\proj\\.env' }, roots),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Users\\alice\\.ssh\\id_rsa' }, roots),
    ''
  );

  // 4. Cross-format P1 coordinates
  assert.equal(
    EA.formatEntityForComposer({ kind: 'slide', path: 'C:\\Work\\proj\\decks\\pitch.pptx', slideNo: 4 }, roots),
    '@decks/pitch.pptx（第 4 页） '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'slide', path: 'C:\\Work\\proj\\decks\\pitch.pptx', slideNo: 4, selectedText: '关键指标' },
      roots
    ),
    '@decks/pitch.pptx（第 4 页） 「关键指标」 '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'sheet_row', path: 'C:\\Work\\proj\\data\\budget.xlsx', sheetName: 'Q4', rowNo: 15 },
      roots
    ),
    '@data/budget.xlsx（工作表 Q4 · 第 15 行） '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'sheet_row', path: 'C:\\Work\\proj\\data\\budget.xlsx', sheetName: 'Q4', rowNo: 3, rowEnd: 7 },
      roots
    ),
    '@data/budget.xlsx（工作表 Q4 · 第 3-7 行） '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'sheet_row', path: 'C:\\Work\\proj\\data\\metrics.csv', sheetName: '', rowNo: 8 },
      roots
    ),
    '@data/metrics.csv（第 8 行） '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'sheet_row', path: 'C:\\Work\\proj\\data\\metrics.csv', sheetName: '', rowNo: 2, rowEnd: 5 },
      roots
    ),
    '@data/metrics.csv（第 2-5 行） '
  );
  assert.equal(
    EA.formatEntityForComposer(
      {
        kind: 'subtitle_cue',
        path: 'C:\\Work\\proj\\subs\\ep01.srt',
        cueTime: '00:01:23,400',
        cueText: '你好世界',
      },
      roots
    ),
    '@subs/ep01.srt [00:01:23,400] 「你好世界」 '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'archive_entry', path: 'C:\\Work\\proj\\dist\\release.zip', entryPath: 'assets/logo.svg' },
      roots
    ),
    '@dist/release.zip 内的 `assets/logo.svg` '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'doc_heading', path: 'C:\\Work\\proj\\docs\\spec.docx', heading: '架构设计' },
      roots
    ),
    '@docs/spec.docx（§ 架构设计） '
  );
  assert.equal(
    EA.formatEntityForComposer(
      { kind: 'doc_heading', path: 'C:\\Work\\proj\\docs\\spec.epub', heading: '第一章', selectedText: '引文' },
      roots
    ),
    '@docs/spec.epub（§ 第一章） 「引文」 '
  );

  // 5. Cross-OS paths, extended Windows \\?\ prefix, sensitive rule parity, and N+1 backtick fence escalation
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: '\\\\?\\C:\\Work\\proj\\src\\ext.js' }, roots),
    '@src/ext.js '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: '\\\\?\\UNC\\server\\share\\doc.md' }, roots),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: '\\\\.\\PhysicalDrive0' }, roots),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Work\\proj\\mcp_config.json' }, roots),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Work\\proj\\private_vault.json' }, roots),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: '/etc/shadow' }, ['/']),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', rawTarget: '.env.production' }, roots),
    ''
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: '/Work/proj/src/index.ts' }, ['/Work/proj']),
    '@src/index.ts '
  );
  if (process.platform !== 'darwin') {
    // Non-macOS POSIX volumes are case-sensitive and preserve literal backslashes in filenames
    assert.equal(
      EA.formatEntityForComposer({ kind: 'file', path: '/Work/Proj/src/index.ts' }, ['/Work/proj']),
      '@/Work/Proj/src/index.ts '
    );
  }
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: '/Work/proj/docs/a\\b.md' }, ['/Work/proj']),
    '@docs/a\\b.md '
  );
  assert.equal(
    EA.formatEntityForComposer({ kind: 'file', path: 'C:\\Work\\proj\\docs\\my `draft` v1.md' }, roots),
    '``@docs/my `draft` v1.md`` '
  );
  const nestedFenceSel = EA.formatEntityForComposer(
    {
      kind: 'selection',
      path: 'C:\\Work\\proj\\docs\\guide.md',
      lineStart: 10,
      lineEnd: 16,
      selectedText: 'Example:\n```js\nconsole.log(1);\n```',
    },
    roots
  );
  assert.match(nestedFenceSel, /^参考 @docs\/guide\.md#L10-L16 中的片段：\n````md\nExample:\n```js\nconsole\.log\(1\);\n```\n````\n$/);
});

test('Renderers emit data-aw-ref-line, data-slide-no, data-aw-cue-index/time, and data-aw-archive-entry', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-p1-render-'));
  try {
    // 1. Markdown ref line numbers across heading, paragraph, list, and table
    const mdText = [
      '# Title `hdr.md`',
      '',
      'See `para.js` now.',
      '- item `list.ts`',
      '| Col |',
      '| --- |',
      '| `tbl.py` |',
    ].join('\n');
    const refMap = {
      'hdr.md': { openable: true, resolvedPath: '/a/hdr.md', category: 'local_file_previewable' },
      'para.js': { openable: true, resolvedPath: '/a/para.js', category: 'local_file_previewable' },
      'list.ts': { openable: true, resolvedPath: '/a/list.ts', category: 'local_file_previewable' },
      'tbl.py': { openable: true, resolvedPath: '/a/tbl.py', category: 'local_file_previewable' },
    };
    const mdHtml = MD.renderMarkdown(mdText, { refMap });
    assert.match(mdHtml, /data-aw-ref-key="hdr\.md"[^>]*data-aw-ref-line="1"/);
    assert.match(mdHtml, /data-aw-ref-key="para\.js"[^>]*data-aw-ref-line="3"/);
    assert.match(mdHtml, /data-aw-ref-key="list\.ts"[^>]*data-aw-ref-line="4"/);
    assert.match(mdHtml, /data-aw-ref-key="tbl\.py"[^>]*data-aw-ref-line="7"/);

    // 1b. Nested 4-backtick outer fence containing 3-backtick inner fence must not leak fake refs or headings
    const nestedMd = [
      '# Real Heading',
      '````markdown',
      '# Fake Heading Inside Outer Fence',
      '```js',
      'import "./fake_inside_fence.js";',
      '```',
      'Still inside 4-backtick block `fake_chip.md`',
      '````',
      'Outside ref `real_outside.md`.',
    ].join('\n');
    const nestedOutline = extractMarkdownOutline(nestedMd);
    assert.equal(nestedOutline.length, 1);
    assert.equal(nestedOutline[0].text, 'Real Heading');
    const nestedRefs = extractRawMarkdownRefs(nestedMd);
    assert.deepEqual(
      nestedRefs.map((r) => r.rawTarget),
      ['real_outside.md']
    );
    const nestedHtml = MD.renderMarkdown(nestedMd, {
      refMap: {
        'fake_chip.md': { openable: true, resolvedPath: '/a/fake_chip.md', category: 'local_file_previewable' },
        'real_outside.md': { openable: true, resolvedPath: '/a/real_outside.md', category: 'local_file_previewable' },
      },
    });
    assert.doesNotMatch(nestedHtml, /data-aw-ref-key="fake_chip\.md"/);
    assert.match(nestedHtml, /data-aw-ref-key="real_outside\.md"[^>]*data-aw-ref-line="9"/);

    // 2. SRT subtitle cue attributes
    const srtPath = path.join(tmpDir, 'demo.srt');
    fs.writeFileSync(
      srtPath,
      '1\n00:00:01,000 --> 00:00:03,500\n第一行台词\n\n2\n00:00:05,200 --> 00:00:08,000\n第二行台词\n',
      'utf8'
    );
    const srtRes = await renderDocument(srtPath);
    assert.equal(srtRes.ok, true);
    assert.match(srtRes.bodyHtml, /data-aw-cue-index="1"\s+data-aw-cue-time="00:00:01,000 → 00:00:03,500"/);
    assert.match(srtRes.bodyHtml, /data-aw-cue-index="2"\s+data-aw-cue-time="00:00:05,200 → 00:00:08,000"/);

    // 3. ZIP archive entry attributes (document_renderer)
    const zipPath = path.join(tmpDir, 'bundle.zip');
    fs.writeFileSync(
      zipPath,
      buildMinimalZip([
        { name: 'docs/readme.md', content: '# hi' },
        { name: 'assets/logo.svg', content: '<svg/>' },
      ])
    );
    const zipRes = await renderDocument(zipPath);
    assert.equal(zipRes.ok, true);
    assert.match(zipRes.bodyHtml, /data-aw-archive-entry="docs\/readme\.md"/);
    assert.match(zipRes.bodyHtml, /data-aw-archive-entry="assets\/logo\.svg"/);

    // 4. ODP slide data-slide-no attribute
    const odpPath = path.join(tmpDir, 'deck.odp');
    const odpXml =
      '<?xml version="1.0" encoding="UTF-8"?>' +
      '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
      'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
      'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">' +
      '<office:body><office:presentation>' +
      '<draw:page draw:name="page1"><draw:frame><draw:text-box><text:p>第一页内容</text:p></draw:text-box></draw:frame></draw:page>' +
      '<draw:page draw:name="page2"><draw:frame><draw:text-box><text:p>第二页内容</text:p></draw:text-box></draw:frame></draw:page>' +
      '</office:presentation></office:body></office:document-content>';
    fs.writeFileSync(odpPath, buildMinimalZip([{ name: 'content.xml', content: odpXml }]));
    const odpRes = await renderDocument(odpPath);
    assert.equal(odpRes.ok, true);
    assert.match(odpRes.bodyHtml, /class="aw-slide-card"[^>]*data-slide-no="1"/);
    assert.match(odpRes.bodyHtml, /class="aw-slide-card"[^>]*data-slide-no="2"/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CdpBridge bundle registration, insertIntoComposer mock evaluation, and HTTP /api/composer/insert security', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-composer-api-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  fs.mkdirSync(wsDir, { recursive: true });

  // 1. Bundle ordering: entity_actions.js registered after nav_shared.js and before radial_wheel.js
  const mockBridge = new CdpBridge({
    stateStore: {
      dataDir,
      getSettings: () => ({}),
      getSession: () => ({}),
    },
    backlinkIndex: { getWorkspaceRoots: () => [] },
    version: PLUGIN_VERSION,
  });
  const bundle = mockBridge.buildInjectBundle({ bindingName: '__awCall', resolveName: '__awRes', rpcNonce: 'n1' });
  const navIdx = bundle.indexOf('AnchorWheelNavShared');
  const eaIdx = bundle.indexOf('AnchorWheelEntityActions');
  const uiIdx = bundle.indexOf('AnchorWheelUI');
  assert.ok(navIdx > 0 && eaIdx > navIdx && uiIdx > eaIdx, 'entity_actions.js must sit right after nav_shared.js');

  // 2. Mock authorized CDP session: insertIntoComposer evaluates insertIntoChatComposer with returnByValue
  const evalCalls = [];
  mockBridge.sessions.set('t1', {
    authorized: true,
    authorizedUrl: 'http://localhost:3000/conversation/conv-abc-123',
    mainFrameId: 'frame-1',
    docGeneration: 1,
    authorizedContextIds: new Set([11]),
    contextFrames: new Map([[11, { isDefault: true, frameId: 'frame-1', docGeneration: 1 }]]),
    session: {
      closed: false,
      async send(method, params) {
        evalCalls.push({ method, params });
        return { result: { value: { ok: true, inserted: true, conversationId: 'conv-abc-123' } } };
      },
    },
  });
  const cdpRes = await mockBridge.insertIntoComposer({ text: '@src/app.js ', conversationId: 'conv-abc-123' });
  assert.equal(cdpRes.ok, true);
  assert.equal(cdpRes.inserted, true);
  assert.equal(evalCalls.length, 1);
  assert.equal(evalCalls[0].method, 'Runtime.evaluate');
  assert.equal(evalCalls[0].params.contextId, 11);
  assert.equal(evalCalls[0].params.returnByValue, true);
  assert.match(evalCalls[0].params.expression, /insertIntoChatComposer/);
  assert.match(evalCalls[0].params.expression, /@src(?:\/|\\u002f)app\.js /);

    // Oversize rejection inside cdpBridge
    const bigBridgeRes = await mockBridge.insertIntoComposer({ text: 'a'.repeat(32769) });
    assert.equal(bigBridgeRes.ok, false);

    // 2b. Multi-window Electron vscode-file:// disambiguation (probes first, inserts ONLY into matched/focused window)
    const multiBridge = new CdpBridge({
      stateStore: { dataDir, getSettings: () => ({}), getSession: () => ({}) },
      backlinkIndex: { getWorkspaceRoots: () => [] },
      version: PLUGIN_VERSION,
    });
    const w1Calls = [];
    const w2Calls = [];
    multiBridge.sessions.set('win1', {
      authorized: true,
      authorizedUrl: 'vscode-file://vscode-app/workbench.html',
      mainFrameId: 'f1',
      docGeneration: 1,
      authorizedContextIds: new Set([1]),
      contextFrames: new Map([[1, { isDefault: true, frameId: 'f1', docGeneration: 1 }]]),
      session: {
        closed: false,
        async send(_m, params) {
          w1Calls.push(params.expression);
          if (params.expression.includes('probeComposerTarget')) {
            return {
              result: {
                value: { ok: true, matchesCid: false, conversationId: 'conv-other', hasComposer: true, hasFocus: false, visible: true },
              },
            };
          }
          return { result: { value: { ok: false, inserted: false, reason: 'conversation_mismatch' } } };
        },
      },
    });
    multiBridge.sessions.set('win2', {
      authorized: true,
      authorizedUrl: 'vscode-file://vscode-app/workbench.html',
      mainFrameId: 'f2',
      docGeneration: 1,
      authorizedContextIds: new Set([2]),
      contextFrames: new Map([[2, { isDefault: true, frameId: 'f2', docGeneration: 1 }]]),
      session: {
        closed: false,
        async send(_m, params) {
          w2Calls.push(params.expression);
          if (params.expression.includes('probeComposerTarget')) {
            return {
              result: {
                value: { ok: true, matchesCid: true, conversationId: 'conv-target', hasComposer: true, hasFocus: true, visible: true },
              },
            };
          }
          return { result: { value: { ok: true, inserted: true, conversationId: 'conv-target' } } };
        },
      },
    });
    const multiRes = await multiBridge.insertIntoComposer({ text: '@README.md ', conversationId: 'conv-target' });
    assert.equal(multiRes.ok, true);
    assert.equal(multiRes.inserted, true);
    assert.equal(multiRes.conversationId, 'conv-target');
    assert.equal(w1Calls.some((e) => e.includes('insertIntoChatComposer')), false, 'Mismatched window must never receive insert call');
    assert.equal(w2Calls.filter((e) => e.includes('insertIntoChatComposer')).length, 1);

    // 2c. Timeout during insertIntoChatComposer must return uncertain:true and NOT spray into second window
    let win2TouchedOnTimeout = false;
    multiBridge.sessions.get('win1').session.send = async (_m, params) => {
      if (params.expression.includes('probeComposerTarget')) {
        return { result: { value: { ok: true, matchesCid: false, conversationId: 'c1', hasComposer: true, hasFocus: true, visible: true } } };
      }
      throw new Error('CDP timeout: Runtime.evaluate');
    };
    multiBridge.sessions.get('win2').session.send = async (_m, params) => {
      if (params.expression.includes('probeComposerTarget')) {
        return { result: { value: { ok: true, matchesCid: false, conversationId: 'c2', hasComposer: true, hasFocus: false, visible: true } } };
      }
      win2TouchedOnTimeout = true;
      return { result: { value: { ok: true, inserted: true } } };
    };
    const timeoutRes = await multiBridge.insertIntoComposer({ text: '@README.md ', conversationId: 'standalone' });
    assert.equal(timeoutRes.inserted, false);
    assert.equal(timeoutRes.uncertain, true);
    assert.equal(win2TouchedOnTimeout, false, 'Must not attempt second window after timeout');

  // 3. Real HTTP server: /entity_actions.js + /api/composer/insert security
  const { server, port, authToken } = await startServer({
    standalone: true,
    noCdp: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
  });
  const base = `http://127.0.0.1:${port}`;
  const authHeaders = {
    'Content-Type': 'application/json',
    'X-Sidecar-Token': authToken,
  };

  try {
    const assetRes = await fetch(`${base}/entity_actions.js`);
    assert.equal(assetRes.status, 200);
    const assetText = await assetRes.text();
    assert.match(assetText, /AnchorWheelEntityActions/);

    // Missing token -> 401
    const unauthRes = await fetch(`${base}/api/composer/insert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '@README.md ' }),
    });
    assert.equal(unauthRes.status, 401);

    // External Origin must be rejected with 403
    const evilOriginRes = await fetch(`${base}/api/composer/insert`, {
      method: 'POST',
      headers: { ...authHeaders, Origin: 'https://evil.example.com' },
      body: JSON.stringify({ text: '@README.md ' }),
    });
    assert.equal(evilOriginRes.status, 403);

    // Empty text -> 400
    const emptyRes = await fetch(`${base}/api/composer/insert`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: '   ' }),
    });
    assert.equal(emptyRes.status, 400);

    // Over 32768 chars -> 413
    const overRes = await fetch(`${base}/api/composer/insert`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: 'x'.repeat(32769) }),
    });
    assert.equal(overRes.status, 413);

    // Query-string-only smuggling with empty body must be rejected with 400
    const qsOnlyRes = await fetch(`${base}/api/composer/insert?text=${encodeURIComponent('@README.md ')}`, {
      method: 'POST',
      headers: authHeaders,
      body: '',
    });
    assert.equal(qsOnlyRes.status, 400);

    // Valid loopback request when CDP is disconnected -> graceful { ok: false, inserted: false }
    const validRes = await fetch(`${base}/api/composer/insert`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ text: '@src/main.js ', conversationId: 'default' }),
    });
    assert.equal(validRes.status, 200);
    const validJson = await validRes.json();
    assert.equal(validJson.inserted, false);
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Headless E2E: Mode 1 6-surface unified menu, zero-intrusion official MD, scrollTop lock, right-wheel coexistence, P1 coords & responsive strip + Mode 2 fallback', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No local Chrome/Edge binary available for headless E2E');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-v0180-e2e-'));
  const profileDir = path.join(tmpRoot, 'profile');
  const wsDir = path.join(tmpRoot, 'workspace');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(path.join(wsDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(wsDir, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(wsDir, 'src', 'demo.js'), 'export const demo = 1;\n', 'utf8');
  fs.writeFileSync(
    path.join(wsDir, 'docs', 'report.md'),
    '# Report\n\nValid ref `src/demo.js`.\n\nMissing ref `missing/nope.png`.\n\nSecret `.env`.\n',
    'utf8'
  );

  // Build real CDP inject bundle
  const bridge = new CdpBridge({
    stateStore: { dataDir, getSettings: () => ({}), getSession: () => ({}) },
    backlinkIndex: { getWorkspaceRoots: () => [wsDir] },
    version: PLUGIN_VERSION,
  });
  const injectBundle = bridge.buildInjectBundle({
    bindingName: '__agAnchorWheelCall',
    resolveName: '__agAnchorWheelResolve',
    rpcNonce: 'test-nonce-0180',
  });

  // Start real Mode 2 standalone server for Mode 2 parity & fallback check
  const { server: m2Server, port: m2Port, authToken: m2Token } = await startServer({
    standalone: true,
    noCdp: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
  });

  let browserProc = null;
  let ws = null;
  try {
    browserProc = spawn(exe, buildIsolatedBrowserArgs(exe, profileDir), {
      stdio: 'ignore',
      windowsHide: true,
    });
    const cdpPort = await waitForPortFile(profileDir);
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const page = pages.find((p) => p.type === 'page') || pages[0];
    assert.ok(page);
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // Part A: Mode 1 full E2E on simulated Antigravity host DOM
    const reportPath = path.join(wsDir, 'docs', 'report.md');
    const demoPath = path.join(wsDir, 'src', 'demo.js');
    const envPath = path.join(wsDir, '.env');
    const m1 = await cdp.evalAsync(`(async () => {
      const WS = ${JSON.stringify(wsDir)};
      const REPORT_PATH = ${JSON.stringify(reportPath)};
      const DEMO_PATH = ${JSON.stringify(demoPath)};
      const ENV_PATH = ${JSON.stringify(envPath)};
      const toFileUri = (p) => 'file:///' + String(p).replace(/\\\\/g, '/').replace(/^\\/+/, '');

      document.body.innerHTML = \`
        <div id="root" style="width:1200px;height:780px;display:flex;background:#0e0e11;color:#f2f2f5">
          <div data-testid="aux-pane-split" style="display:flex;width:1200px;height:780px">
            <div id="left-chat" style="width:420px;padding:12px;border-right:1px solid #333;flex-shrink:0">
              <div data-testid="agent-input-box" style="min-height:80px;border:1px solid #444;padding:8px">
                <div id="mock-composer" contenteditable="true" style="min-height:60px"></div>
              </div>
            </div>
            <div id="right-col-wrap" style="width:540px;height:780px;flex-shrink:0">
              <div id="right-col" class="flex flex-col browser-hole-ancestor" style="width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden">
                <div id="native-tabbar" style="height:32px;flex:0 0 32px;display:flex">
                  <div class="agy-aux-tab" role="tab" aria-selected="true">report.md</div>
                </div>
                <div id="right-content" style="flex:1;min-height:0;overflow:auto;position:relative;display:flex;flex-direction:column">
                  <div class="markdown-body" style="padding:16px;height:1400px">
                    <p id="official-para">Official Markdown Preview</p>
                    <a id="official-a" href="\${toFileUri(DEMO_PATH)}">demo.js</a>
                    <button id="official-pill" class="inline-pill" data-testid="entity-pill" type="button">demo.js</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const cid = '11111111-2222-3333-4444-555555555555';
      const paneState = {
        activeTabId: 'file__' + toFileUri(REPORT_PATH),
        isPaneOpen: true,
        tabs: [
          {
            id: 'file__' + toFileUri(REPORT_PATH),
            title: 'report.md',
            content: { type: 'fileView', fileView: { fileUri: toFileUri(REPORT_PATH) } },
          },
        ],
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => ({
          sidePanelV2: { conversationPanes: { [cid]: paneState } },
          settingsScreen: { selectedWorkspaceUri: toFileUri(WS) },
          workspace: { roots: [WS], workspaceFolders: [{ uri: toFileUri(WS) }] },
        }),
        dispatch: (act) => {
          for (const fn of listeners) fn();
          return act;
        },
        subscribe: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };
      const rootEl = document.getElementById('root');
      rootEl.__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: {
          memoizedProps: {
            openUrlInBrowserPane: () => {},
            getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
          },
          child: null,
          sibling: null,
        },
        sibling: null,
      };

      const settings = {
        middleMode: 'bilateral_wheel',
        tabMode: 'ae_tree',
        tabTriggerEnabled: true,
        tabCloseOnSelect: false,
        wheelTriggerButton: 'middle',
        wheelTriggerModifier: 'none',
        autoCheckUpdates: false,
        rightPaneSelectionMenuEnabled: true,
      };
      const session = {
        conversationId: cid,
        activeGroupId: 'grp-1',
        groups: [
          {
            id: 'grp-1',
            anchorPath: REPORT_PATH,
            anchorTitle: 'report.md',
            children: [{ path: DEMO_PATH, title: 'demo.js' }],
          },
        ],
        history: { entries: [{ path: REPORT_PATH, title: 'report.md', scrollTop: 0 }], index: 0 },
      };

      const refMap = {
        'src/demo.js': {
          rawTarget: 'src/demo.js',
          kind: 'inline_path',
          category: 'local_file_previewable',
          openable: true,
          exists: true,
          resolvedPath: DEMO_PATH,
          label: 'src/demo.js',
          line: 3,
        },
        'missing/nope.png': {
          rawTarget: 'missing/nope.png',
          kind: 'inline_path',
          category: 'missing_file',
          openable: false,
          exists: false,
          resolvedPath: WS + '/missing/nope.png',
          reasonTitle: '未找到本地文件',
          reasonDetail: '目标路径当前不存在。',
          label: 'missing/nope.png',
          line: 5,
        },
        '.env': {
          rawTarget: '.env',
          kind: 'inline_path',
          category: 'blocked_sensitive',
          openable: false,
          exists: true,
          resolvedPath: ENV_PATH,
          reasonTitle: '敏感凭据文件已拦截',
          reasonDetail: '禁止在侧边栏打开或引用敏感凭据文件。',
          label: '.env',
          line: 7,
        },
      };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true, session };
        if (req.action === 'getBoot') {
          res = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings, session };
        } else if (req.action === 'getBacklinks') {
          res = {
            ok: true,
            path: req.path,
            title: 'report.md',
            backlinks: [{ sourcePath: DEMO_PATH, sourceTitle: 'demo.js', line: 1, snippet: 'ref report.md' }],
            outlinks: Object.values(refMap),
          };
        } else if (req.action === 'getNavContext') {
          res = {
            ok: true,
            activePath: req.path,
            childSourceScope: 'opened_and_outlinks',
            parentDirection: 'left',
            current: {
              path: REPORT_PATH,
              key: REPORT_PATH.toLowerCase(),
              title: 'report.md',
              isDirectory: false,
              children: [{ path: DEMO_PATH, title: 'demo.js', isDirectory: false, categoryId: 'doc', categoryLabel: '文档' }],
            },
            ancestors: [{ path: WS + '/docs', title: 'docs', isDirectory: true }],
            parent: { path: WS + '/docs', title: 'docs', isDirectory: true },
            categories: [
              { id: 'doc', label: '文档', items: [{ path: DEMO_PATH, title: 'demo.js', isDirectory: false }] },
            ],
            totalCurrentChildren: 1,
          };
        } else if (req.action === 'renderDocument' || req.action === 'renderDoc') {
          const mdText = ${JSON.stringify(
            '# Report\n\nValid ref `src/demo.js`.\n\nMissing ref `missing/nope.png`.\n\nSecret `.env`.\n\n' +
              Array.from({ length: 40 }, (_, i) => `Line filler paragraph ${i + 1}`).join('\n\n')
          )};
          res = {
            ok: true,
            format: 'markdown',
            badge: 'MD',
            path: REPORT_PATH,
            title: 'report.md',
            text: mdText,
            refs: Object.values(refMap),
            refMap,
            outline: [{ id: 'h-1', level: 1, text: 'Report' }],
          };
        } else if (req.action === 'resolveMdRef') {
          const hit = refMap[req.rawTarget] || null;
          res = hit ? { ok: true, ref: hit } : { ok: false };
        } else if (req.action === 'searchConversationFiles') {
          res = {
            ok: true,
            total: 1,
            items: [
              {
                path: DEMO_PATH,
                name: 'demo.js',
                ext: 'js',
                category: 'doc',
                exists: true,
                conversationId: cid,
                conversationTitle: 'Current Conv',
                workspacePath: WS,
              },
            ],
            workspaces: [{ path: WS, label: 'workspace', count: 1 }],
          };
        } else if (req.action === 'updateSettings') {
          Object.assign(settings, req.settings || {});
          res = { ok: true, settings };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      eval(${JSON.stringify(injectBundle)});
      await new Promise((r) => setTimeout(r, 180));

      const composer = document.getElementById('mock-composer');
      const getComposerRaw = () => (composer.textContent || '').replace(/\u00a0/g, ' ');
      const clearComposer = () => { composer.innerHTML = ''; };

      // 1. Official Markdown Preview zero-intrusion: right-click a[href] and button.inline-pill MUST NOT open menu
      document.getElementById('official-a').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 160 })
      );
      await new Promise((r) => setTimeout(r, 30));
      const officialAMenu = Boolean(document.querySelector('.aw-ctx-menu'));
      document.getElementById('official-pill').dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 620, clientY: 160 })
      );
      await new Promise((r) => setTimeout(r, 30));
      const officialPillMenu = Boolean(document.querySelector('.aw-ctx-menu'));

      // 2. Open MD Plugin Preview -> test openable chip right-click + scrollTop preservation + Shift+Right-click escape
      document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 220));
      const docScroll = document.querySelector('#aw-native-doc-overlay .aw-doc-scroll');
      docScroll.scrollTop = 260;
      const beforeScrollTop = docScroll.scrollTop;

      const validChip = document.querySelector('[data-aw-ref-key="src/demo.js"]');
      // Shift+Right-click MUST NOT open menu
      validChip.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, shiftKey: true, clientX: 640, clientY: 220 })
      );
      await new Promise((r) => setTimeout(r, 30));
      const shiftEscapeBlocked = !document.querySelector('.aw-ctx-menu');

      // Normal right-click on openable MD chip -> verify copy-name/copy-rel-path/copy-path + quote to composer + preserve scrollTop
      validChip.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 640, clientY: 220 })
      );
      await new Promise((r) => setTimeout(r, 60));
      const mdChipMenuOpen = Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]'));
      const mdChipCopyItems = {
        hasCopyName: Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="copy-name"]')),
        hasCopyRelPath: Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="copy-rel-path"]')),
        copyPathLabel: document.querySelector('.aw-ctx-menu [data-aw-ctx-act="copy-path"] .aw-host-menuitem-label')?.textContent || '',
      };
      document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const quotedValidText = getComposerRaw();
      const afterScrollTop = docScroll.scrollTop;

      // 3. Unopenable missing_file chip right-click & diagnostic popover quote button
      clearComposer();
      const missingChip = document.querySelector('[data-aw-ref-key="missing/nope.png"]');
      missingChip.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 640, clientY: 260 })
      );
      await new Promise((r) => setTimeout(r, 60));
      document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const quotedMissingFromMenu = getComposerRaw();

      clearComposer();
      missingChip.click();
      await new Promise((r) => setTimeout(r, 90));
      const diagQuoteBtn = document.querySelector('.aw-md-ref-popover [data-aw-ref-act="quote"]');
      const hasDiagQuoteBtn = Boolean(diagQuoteBtn);
      diagQuoteBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
      const quotedMissingFromDiag = getComposerRaw();

      // 3b. Live disk re-check on right-clicking previously unopenable chip: upgrades to openable immediately
      clearComposer();
      refMap['missing/nope.png'] = {
        rawTarget: 'missing/nope.png',
        kind: 'inline_path',
        category: 'local_file_previewable',
        openable: true,
        exists: true,
        resolvedPath: WS + '/missing/nope.png',
        label: 'missing/nope.png',
        line: 5,
      };
      missingChip.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 640, clientY: 260 })
      );
      await new Promise((r) => setTimeout(r, 80));
      const liveReCheckUpgradedAttr = missingChip.getAttribute('data-aw-openable') === '1';
      document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const liveReCheckQuoted = getComposerRaw();

      // 4. blocked_sensitive (.env) chip MUST NOT offer quote action
      const envChip = document.querySelector('[data-aw-ref-key=".env"]');
      envChip.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 640, clientY: 290 })
      );
      await new Promise((r) => setTimeout(r, 60));
      const envHasQuoteAct = Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]'));
      window.AnchorWheelEntityActions.closeMenu();

      // 5. Backlinks popover right-click & Escape hierarchy (closes ctx menu without closing popover)
      document.querySelector('#aw-companion-strip [data-aw-role="links-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 50));
      const backRow = document.querySelector('.aw-popover [data-aw-jump]');
      backRow?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 160 })
      );
      await new Promise((r) => setTimeout(r, 40));
      const backRowMenuOpen = Boolean(document.querySelector('.aw-ctx-menu'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 30));
      const escClosedCtxOnly = !document.querySelector('.aw-ctx-menu') && Boolean(document.querySelector('.aw-popover'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 30));

      // 6. Global File Finder: @ button + right-click unified menu
      clearComposer();
      window.__agAnchorWheel.openFileFinderModal();
      await new Promise((r) => setTimeout(r, 120));
      const ffQuoteBtn = document.querySelector('[data-aw-ff-item-act="quote"]');
      const hasFfQuoteBtn = Boolean(ffQuoteBtn);
      ffQuoteBtn?.click();
      await new Promise((r) => setTimeout(r, 50));
      const ffQuotedText = getComposerRaw();
      const ffCard = document.querySelector('.aw-finder-card[data-aw-ff-idx]');
      ffCard?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 320 })
      );
      await new Promise((r) => setTimeout(r, 40));
      const ffCtxOpen = Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]'));
      window.AnchorWheelEntityActions.closeMenu();
      document.querySelector('.aw-finder-modal [data-aw-ff-act="close"]')?.click();
      await new Promise((r) => setTimeout(r, 40));

      // 7. AE Tree persistent right-click: menu opens WITHOUT closing AE Tree; Escape closes menu first
      document.querySelector('#aw-companion-strip [data-aw-role="tree-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const treeChild = document.querySelector('.aw-tree-child');
      treeChild?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 760, clientY: 280 })
      );
      await new Promise((r) => setTimeout(r, 40));
      const treeCtxAndPersistent =
        Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]')) &&
        Boolean(document.querySelector('.aw-tree-panel'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 30));
      const treeStayedAfterEsc = !document.querySelector('.aw-ctx-menu') && Boolean(document.querySelector('.aw-tree-panel'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 30));

      // 8. Right-click wheel coexistence (wheelTriggerButton === 'right')
      window.__agAnchorWheel.onBackendSync({
        settings: { ...settings, wheelTriggerButton: 'right', wheelHoldSensitivity: 'responsive' },
      });
      await new Promise((r) => setTimeout(r, 30));
      // 8a. Hold/drag right button on blank area -> opens bilateral wheel & suppresses contextmenu
      const blankEl = document.querySelector('#aw-native-doc-overlay .aw-doc-canvas');
      blankEl.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, buttons: 2, clientX: 800, clientY: 420 }));
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 2, buttons: 2, clientX: 825, clientY: 420 }));
      await new Promise((r) => setTimeout(r, 30));
      const rightDragOpenedWheel = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 2, buttons: 0, clientX: 825, clientY: 420 }));
      validChip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 825, clientY: 420 }));
      await new Promise((r) => setTimeout(r, 30));
      const rightDragSuppressedCtx = !document.querySelector('.aw-ctx-menu');
      await new Promise((r) => setTimeout(r, 320));
      // 8b. Stationary short right-click on chip -> opens menu, wheel stays closed
      validChip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 2, buttons: 2, clientX: 640, clientY: 220 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 2, buttons: 0, clientX: 640, clientY: 220 }));
      validChip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 640, clientY: 220 }));
      await new Promise((r) => setTimeout(r, 50));
      const shortRightOpenedCtx = Boolean(document.querySelector('.aw-ctx-menu')) && !window.__agAnchorWheel.getDebugState().bilateralOpen;
      window.AnchorWheelEntityActions.closeMenu();

      // 9. window.__agAnchorWheel.insertIntoChatComposer direct bridge
      clearComposer();
      const directInsert = window.__agAnchorWheel.insertIntoChatComposer({ text: '@docs/report.md ', conversationId: cid });
      const directInsertText = getComposerRaw();

      // 10. Cross-format P1 coordinates right-click via DocViewer
      const coordHost = document.createElement('div');
      coordHost.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:400px;z-index:100;background:#111';
      document.body.appendChild(coordHost);
      const coordQuotes = {};
      let archiveHasCopyEntryPath = false;
      let multiRowCoordQuote = '';
      let multiRowSelHeader = '';
      const mountAndQuote = async (key, docData, selector, onMenuOpen) => {
        const inst = window.AnchorWheelDocViewer.mountDocumentViewer(coordHost, docData, {
          getWorkspaceRoots: () => [WS],
          onQuoteToComposer: (q) => { coordQuotes[key] = q; },
        });
        await new Promise((r) => setTimeout(r, 30));
        const target = coordHost.querySelector(selector);
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
        await new Promise((r) => setTimeout(r, 30));
        if (onMenuOpen) onMenuOpen(coordHost);
        document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]')?.click();
        await new Promise((r) => setTimeout(r, 20));
        inst.destroy();
      };
      await mountAndQuote(
        'slide',
        { format: 'pptx', badge: 'PPTX', path: WS + '/decks/pitch.pptx', bodyHtml: '<div class="aw-slide-card" data-slide-no="2"><p>Hello</p></div>' },
        '.aw-slide-card p'
      );
      await mountAndQuote(
        'sheet',
        {
          format: 'xlsx',
          badge: 'XLSX',
          path: WS + '/data/budget.xlsx',
          sections: [
            {
              title: 'Sales',
              html: '<div class="aw-sheet-wrap"><table class="aw-sheet-table"><tbody><tr data-aw-row="1"><td>Item</td><td>Val</td></tr><tr data-aw-row="2"><td>A</td><td>10</td></tr><tr data-aw-row="3"><td>B</td><td>20</td></tr></tbody></table></div>',
            },
          ],
        },
        'tbody tr:nth-child(2) td',
        (hostEl) => {
          const r1Node = hostEl.querySelector('tbody tr[data-aw-row="1"] td');
          const r3Node = hostEl.querySelector('tbody tr[data-aw-row="3"] td:last-child');
          const multiCoord = window.AnchorWheelEntityActions.extractDocCoordinateFromNode(r1Node, {
            filePath: WS + '/data/budget.xlsx',
            format: 'xlsx',
            forSelection: true,
            endNode: r3Node,
          });
          multiRowCoordQuote = window.AnchorWheelEntityActions.formatEntityForComposer(
            { kind: 'selection', filePath: WS + '/data/budget.xlsx', selectedText: 'A 10 B 20', coord: multiCoord },
            [WS]
          );
          const selHandle = window.AnchorWheelEntityActions.openSelectionContextMenu({
            doc: document,
            selCtx: { selectedText: 'A 10 B 20', filePath: WS + '/data/budget.xlsx', title: 'budget.xlsx', coord: multiCoord },
            x: 120,
            y: 120,
            workspaceRoots: [WS],
            handlers: { onQuoteToComposer: () => {} },
          });
          multiRowSelHeader = document.querySelector('[data-aw-role="selection-ctx-menu"] .aw-ctx-header-name')?.textContent || '';
          selHandle?.close?.();
          // Re-open row context menu for normal single-row quote check
          hostEl.querySelector('tbody tr:nth-child(2) td').dispatchEvent(
            new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 })
          );
        }
      );
      await mountAndQuote(
        'subtitle',
        {
          format: 'srt',
          badge: 'SRT',
          path: WS + '/subs/ep01.srt',
          bodyHtml: '<table><tbody><tr data-aw-cue-index="1" data-aw-cue-time="00:00:12,500"><td>1</td><td>00:00:12,500</td><td>你好世界</td></tr></tbody></table>',
        },
        'tr[data-aw-cue-index="1"] td:last-child'
      );
      await mountAndQuote(
        'archive',
        {
          format: 'zip',
          badge: 'ZIP',
          path: WS + '/dist/release.zip',
          bodyHtml: '<table><tbody><tr data-aw-archive-entry="nested/a.txt"><td>nested/a.txt</td></tr></tbody></table>',
        },
        'tr[data-aw-archive-entry] td',
        () => {
          archiveHasCopyEntryPath = Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="copy-entry-path"]'));
        }
      );
      await mountAndQuote(
        'heading',
        {
          format: 'docx',
          badge: 'DOCX',
          path: WS + '/docs/spec.docx',
          bodyHtml: '<h2 id="h2-1">架构设计</h2><p>正文段落</p>',
        },
        'h2#h2-1'
      );
      coordHost.remove();

      // 11. Width-responsive Companion Strip across 540px (full), 430px (compact), 340px (narrow)
      // Close doc overlay so primary mode pill (MD 插件预览) is present on strip
      document.querySelector('#aw-native-doc-overlay [data-aw-doc-act="raw"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const rightCol = document.getElementById('right-col-wrap');
      const strip = document.getElementById('aw-companion-strip');

      rightCol.style.width = '540px';
      await new Promise((r) => setTimeout(r, 80));
      const tierFull = {
        tier: strip.getAttribute('data-aw-strip-tier'),
        hasMore: Boolean(strip.querySelector('[data-aw-role="strip-more-btn"]')),
        hasLinks: Boolean(strip.querySelector('[data-aw-role="links-btn"]')),
        noClip: strip.scrollWidth <= strip.clientWidth + 1,
      };

      rightCol.style.width = '430px';
      await new Promise((r) => setTimeout(r, 80));
      const tierCompact = {
        tier: strip.getAttribute('data-aw-strip-tier'),
        hasMore: Boolean(strip.querySelector('[data-aw-role="strip-more-btn"]')),
        hasLinks: Boolean(strip.querySelector('[data-aw-role="links-btn"]')),
        hasDocBtn: Boolean(strip.querySelector('[data-aw-role="doc-preview-btn"]')),
        noClip: strip.scrollWidth <= strip.clientWidth + 1,
      };

      rightCol.style.width = '340px';
      await new Promise((r) => setTimeout(r, 80));
      const moreBtn = strip.querySelector('[data-aw-role="strip-more-btn"]');
      const tierNarrow = {
        tier: strip.getAttribute('data-aw-strip-tier'),
        hasMore: Boolean(moreBtn),
        hasAnchorPill: Boolean(strip.querySelector('.aw-anchor-pill')),
        hasPrimaryPill: Boolean(strip.querySelector('[data-aw-role="doc-preview-btn"]')),
        hasSettings: Boolean(strip.querySelector('[data-aw-role="settings-btn"]')),
        noClip: strip.scrollWidth <= strip.clientWidth + 1,
      };
      moreBtn?.click();
      await new Promise((r) => setTimeout(r, 40));
      const narrowMoreMenuItems = document.querySelectorAll('[data-aw-role="strip-more-menu"] [data-aw-more-act]').length;
      window.AnchorWheelEntityActions.closeMenu();

      return {
        officialAMenu,
        officialPillMenu,
        shiftEscapeBlocked,
        mdChipMenuOpen,
        mdChipCopyItems,
        quotedValidText,
        beforeScrollTop,
        afterScrollTop,
        quotedMissingFromMenu,
        hasDiagQuoteBtn,
        quotedMissingFromDiag,
        liveReCheckUpgradedAttr,
        liveReCheckQuoted,
        envHasQuoteAct,
        backRowMenuOpen,
        escClosedCtxOnly,
        hasFfQuoteBtn,
        ffQuotedText,
        ffCtxOpen,
        treeCtxAndPersistent,
        treeStayedAfterEsc,
        rightDragOpenedWheel,
        rightDragSuppressedCtx,
        shortRightOpenedCtx,
        directInsert,
        directInsertText,
        coordQuotes,
        archiveHasCopyEntryPath,
        multiRowCoordQuote,
        multiRowSelHeader,
        tierFull,
        tierCompact,
        tierNarrow,
        narrowMoreMenuItems,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(m1.officialAMenu, false, 'Official MD Preview a[href] must never be intercepted');
    assert.equal(m1.officialPillMenu, false, 'Official MD Preview entity pill must never be intercepted');
    assert.equal(m1.shiftEscapeBlocked, true, 'Shift+Right-click must escape cleanly');
    assert.equal(m1.mdChipMenuOpen, true);
    assert.deepEqual(m1.mdChipCopyItems, {
      hasCopyName: true,
      hasCopyRelPath: true,
      copyPathLabel: '复制完整路径',
    });
    assert.equal(m1.quotedValidText, '@src/demo.js ');
    assert.equal(m1.afterScrollTop, m1.beforeScrollTop, 'Right-pane scrollTop must be preserved on composer focus');
    assert.equal(
      m1.quotedMissingFromMenu,
      '在 @docs/report.md#L5 中引用的 `missing/nope.png` 本地尚未找到，请核对路径或补充生成。 '
    );
    assert.equal(m1.hasDiagQuoteBtn, true);
    assert.equal(m1.quotedMissingFromDiag, m1.quotedMissingFromMenu);
    assert.equal(m1.liveReCheckUpgradedAttr, true, 'Right-clicking previously missing chip must live-upgrade when disk file appears');
    assert.equal(m1.liveReCheckQuoted, '@missing/nope.png ');
    assert.equal(m1.envHasQuoteAct, false, 'blocked_sensitive must never expose @ path quote');
    assert.equal(m1.backRowMenuOpen, true);
    assert.equal(m1.escClosedCtxOnly, true);
    assert.equal(m1.hasFfQuoteBtn, true);
    assert.equal(m1.ffQuotedText, '@src/demo.js ');
    assert.equal(m1.ffCtxOpen, true);
    assert.equal(m1.treeCtxAndPersistent, true);
    assert.equal(m1.treeStayedAfterEsc, true);
    assert.equal(m1.rightDragOpenedWheel, true);
    assert.equal(m1.rightDragSuppressedCtx, true);
    assert.equal(m1.shortRightOpenedCtx, true);
    assert.equal(m1.directInsert.ok, true);
    assert.equal(m1.directInsert.inserted, true);
    assert.equal(m1.directInsertText, '@docs/report.md ');
    assert.equal(m1.coordQuotes.slide, '@decks/pitch.pptx（第 2 页） ');
    assert.equal(m1.coordQuotes.sheet, '@data/budget.xlsx（工作表 Sales · 第 2 行） ');
    assert.equal(m1.coordQuotes.subtitle, '@subs/ep01.srt [00:00:12,500] 「你好世界」 ');
    assert.equal(m1.coordQuotes.archive, '@dist/release.zip 内的 `nested/a.txt` ');
    assert.equal(m1.archiveHasCopyEntryPath, true, 'Archive entry context menu must include copy-entry-path');
    assert.equal(m1.multiRowCoordQuote, '@data/budget.xlsx（工作表 Sales · 第 1-3 行） 「A 10 B 20」 ');
    assert.match(m1.multiRowSelHeader, /Sales 第 1-3 行/);
    assert.equal(m1.coordQuotes.heading, '@docs/spec.docx（§ 架构设计） ');
    assert.deepEqual(m1.tierFull, { tier: 'full', hasMore: false, hasLinks: true, noClip: true });
    assert.deepEqual(m1.tierCompact, { tier: 'compact', hasMore: false, hasLinks: true, hasDocBtn: true, noClip: true });
    assert.deepEqual(m1.tierNarrow, {
      tier: 'narrow',
      hasMore: true,
      hasAnchorPill: true,
      hasPrimaryPill: true,
      hasSettings: true,
      noClip: true,
    });
    assert.ok(m1.narrowMoreMenuItems >= 4, 'Narrow overflow menu must contain folded secondary actions');

    // Part B: Mode 2 Standalone Workbench CDP-first composer insert & clipboard fallback + breadcrumb/chip right-click
    const m2Url = `http://127.0.0.1:${m2Port}/?file=${encodeURIComponent(reportPath)}&token=${encodeURIComponent(m2Token)}`;
    await cdp.send('Page.navigate', { url: m2Url });

    const m2 = await cdp.evalAsync(`(async () => {
      const waitEnd = Date.now() + 6000;
      while (Date.now() < waitEnd) {
        if (window.__awWorkbench && window.__awWorkbench.getState?.()?.activeTabPath) break;
        await new Promise((r) => setTimeout(r, 80));
      }
      if (!window.__awWorkbench) throw new Error('Mode 2 workbench failed to boot within 6000ms');
      let composerCalls = [];
      const origFetch = window.fetch.bind(window);
      window.fetch = async (url, opts) => {
        if (String(url).includes('/api/composer/insert')) {
          const body = JSON.parse(opts?.body || '{}');
          composerCalls.push(body);
          if (body.text && body.text.includes('__SIMULATE_CDP_OK__')) {
            return new Response(JSON.stringify({ ok: true, inserted: true }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
        }
        return origFetch(url, opts);
      };

      // 1. Breadcrumb right-click opens unified menu
      document.getElementById('aw-breadcrumb')?.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 60 })
      );
      await new Promise((r) => setTimeout(r, 40));
      const bcMenuOpen = Boolean(document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]'));
      // Click quote -> calls POST /api/composer/insert, falls back cleanly when CDP disconnected
      document.querySelector('.aw-ctx-menu [data-aw-ctx-act="quote-to-chat"]')?.click();
      await new Promise((r) => setTimeout(r, 120));

      // 2. Verify Mode 2 reports 'composer' mode when /api/composer/insert succeeds
      const cdpOkRes = await window.__awWorkbench.sendToComposerOrClipboard('@__SIMULATE_CDP_OK__ ', { silent: true });
      // 3. Verify Mode 2 reports 'clipboard' fallback when /api/composer/insert returns inserted:false
      const fallbackRes = await window.__awWorkbench.sendToComposerOrClipboard('@src/demo.js ', { silent: true });

      return {
        hasEntityActions: Boolean(window.AnchorWheelEntityActions),
        bcMenuOpen,
        composerCallsCount: composerCalls.length,
        firstQuoted: composerCalls[0]?.text || '',
        cdpOkMode: cdpOkRes.mode,
        fallbackMode: fallbackRes.mode,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(m2.hasEntityActions, true);
    assert.equal(m2.bcMenuOpen, true);
    assert.ok(m2.composerCallsCount >= 3);
    assert.equal(m2.firstQuoted, '@docs/report.md ');
    assert.equal(m2.cdpOkMode, 'composer');
    assert.equal(m2.fallbackMode, 'clipboard');
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await new Promise((r) => m2Server.close(r));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
