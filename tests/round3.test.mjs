import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

import { StateStore, DEFAULT_SETTINGS, sanitizeSettings } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import {
  ConversationFileSearchService,
  classifyFileExtension,
  extractFileCandidatesFromText,
  parseCustomExtensions,
} from '../sidecars/anchor_wheel/backend/conversation_file_search.mjs';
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

function collectFilesRecursive(dir, exts) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === 'data') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...collectFilesRecursive(full, exts));
    else if (exts.some((ext) => ent.name.endsWith(ext))) out.push(full);
  }
  return out;
}

test('Round 3 Contract 1: docs/PLUGIN_CONVENTIONS.md exists, terminology unified, zero banned buzzwords & hardcoded brain paths', () => {
  const convPath = path.join(ROOT, 'docs', 'PLUGIN_CONVENTIONS.md');
  assert.ok(fs.existsSync(convPath), 'docs/PLUGIN_CONVENTIONS.md must exist');
  const convText = fs.readFileSync(convPath, 'utf8');
  assert.ok(convText.includes('插件预览'));
  assert.ok(convText.includes('官方预览'));
  assert.ok(convText.includes('默认保守 · 可选大胆'));

  const sidecarFiles = collectFilesRecursive(path.join(ROOT, 'sidecars'), ['.js', '.mjs', '.css', '.html']);
  assert.ok(sidecarFiles.length >= 15);

  const bannedBuzzRe = /检视|台账|中枢|赋能|抓手|席位|压印|灵动|阻尼|涟漪|连戏对照|连戏|钉住基准镜|原位瞬切/;
  const legacyTermsRe = /声学波形台|本插件影音工作台|影音精览台|右侧精览页着色范围|始终默认直进音视频精览台/;
  const hardcodedBrainRe = /\.gemini[\\/]antigravity[\\/]brain/i;

  for (const f of sidecarFiles) {
    const txt = fs.readFileSync(f, 'utf8');
    const rel = path.relative(ROOT, f);
    assert.equal(bannedBuzzRe.test(txt), false, `Banned buzzword found in ${rel}`);
    assert.equal(legacyTermsRe.test(txt), false, `Legacy inconsistent term found in ${rel}`);
    assert.equal(hardcodedBrainRe.test(txt), false, `Hardcoded brain path found in ${rel}`);
  }
});

test('Round 3 Contract 4: StateStore media shortcut defaults, sanitization, and nav_shared Space-safe hotkey matcher', () => {
  assert.equal(DEFAULT_SETTINGS.mediaShortcutsEnabled, true);
  assert.equal(DEFAULT_SETTINGS.mediaPlayPauseHotkey, 'Space');
  assert.equal(DEFAULT_SETTINGS.mediaAuxShortcutsEnabled, true);

  const s1 = sanitizeSettings({
    mediaShortcutsEnabled: false,
    mediaPlayPauseHotkey: 'KeyK',
    mediaAuxShortcutsEnabled: false,
  });
  assert.equal(s1.mediaShortcutsEnabled, false);
  assert.equal(s1.mediaPlayPauseHotkey, 'K');
  assert.equal(s1.mediaAuxShortcutsEnabled, false);

  // Explicit empty string means disabled play/pause hotkey
  const sEmpty = sanitizeSettings({ mediaPlayPauseHotkey: '' });
  assert.equal(sEmpty.mediaPlayPauseHotkey, '');

  // Garbage falls back cleanly to Space
  const sInvalid = sanitizeSettings({ mediaPlayPauseHotkey: 'Ctrl+Shift+???' });
  assert.equal(sInvalid.mediaPlayPauseHotkey, 'Space');

  // Persistence round-trip via StateStore
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r3-state-'));
  try {
    const store1 = new StateStore(tmpDir);
    store1.updateSettings({
      mediaShortcutsEnabled: true,
      mediaPlayPauseHotkey: 'Alt+Space',
      mediaAuxShortcutsEnabled: false,
    });
    store1.flush();

    const store2 = new StateStore(tmpDir);
    const loaded = store2.getSettings();
    assert.equal(loaded.mediaShortcutsEnabled, true);
    assert.equal(loaded.mediaPlayPauseHotkey, 'Alt+Space');
    assert.equal(loaded.mediaAuxShortcutsEnabled, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Client matcher handles Space and custom keys cleanly
  assert.equal(
    NavShared.matchesMediaHotkeyEvent({ code: 'Space', key: ' ', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }, 'Space'),
    true
  );
  assert.equal(
    NavShared.matchesMediaHotkeyEvent({ code: 'Space', key: ' ', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false }, 'Space'),
    false
  );
  assert.equal(
    NavShared.matchesMediaHotkeyEvent({ code: 'KeyP', key: 'p', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }, 'KeyP'),
    true
  );
  assert.equal(
    NavShared.matchesMediaHotkeyEvent({ code: 'Space', key: ' ', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }, ''),
    false
  );
});

test('Round 3 Contract 2 pure helpers: Set-of-Mark badges, translateAnnotationShape clamping, and structured prompt builder', () => {
  const annotations = [
    {
      id: 'ann1',
      seq: 1,
      color: '#ff4d6d',
      note: '边缘泛白',
      status: 'pending',
      anchors: [
        {
          id: 'anc1',
          timeSec: 1.5,
          frameIdx: 45,
          shapes: [
            { id: 's1', type: 'rect', color: '#ff4d6d', x1: 0.1, y1: 0.1, x2: 0.3, y2: 0.3 },
            { id: 's2', type: 'arrow', color: '#ff4d6d', x1: 0.5, y1: 0.5, x2: 0.7, y2: 0.7 },
          ],
        },
      ],
    },
    {
      id: 'ann2',
      seq: 2,
      color: '#38bdf8',
      note: '背景字幕遮挡',
      status: 'pending',
      anchors: [
        {
          id: 'anc2',
          timeSec: 1.5,
          frameIdx: 45,
          shapes: [
            {
              id: 's3',
              type: 'lasso_curve',
              color: '#38bdf8',
              points: [
                { x: 0.75, y: 0.75 },
                { x: 0.85, y: 0.78 },
                { x: 0.82, y: 0.88 },
              ],
            },
          ],
        },
      ],
    },
  ];

  const badgeMap = MediaStudio.computeAnnotationShapeBadges(annotations);
  assert.equal(badgeMap.get('s1')?.shortCode, '1-A');
  assert.equal(badgeMap.get('s1')?.label, '[1-A]');
  assert.equal(badgeMap.get('s2')?.shortCode, '1-B');
  assert.equal(badgeMap.get('s3')?.shortCode, '2-A');

  // Drag-move clamping inside [0, 1]
  const movedRect = MediaStudio.translateAnnotationShape(annotations[0].anchors[0].shapes[0], 0.95, 0.95);
  assert.ok(movedRect.x2 <= 1.0001 && movedRect.y2 <= 1.0001);
  assert.ok(movedRect.x1 >= 0.79 && movedRect.y1 >= 0.79);

  const movedLasso = MediaStudio.translateAnnotationShape(annotations[1].anchors[0].shapes[0], -0.9, -0.9);
  for (const pt of movedLasso.points) {
    assert.ok(pt.x >= 0 && pt.x <= 1);
    assert.ok(pt.y >= 0 && pt.y <= 1);
  }
});

test('Round 3 Contract 5: ConversationFileSearchService (SQLite BigInt, security filter, all filters, brain_fallback & HTTP API)', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r3-finder-'));
  const wsA = path.join(tmpRoot, 'ws_alpha');
  const wsB = path.join(tmpRoot, 'ws_beta');
  const brainDir = path.join(tmpRoot, 'brain');
  const dbPath = path.join(tmpRoot, 'conversation_summaries.db');
  fs.mkdirSync(wsA, { recursive: true });
  fs.mkdirSync(wsB, { recursive: true });
  fs.mkdirSync(path.join(brainDir, '11111111-1111-1111-1111-111111111111'), { recursive: true });
  fs.mkdirSync(path.join(brainDir, '22222222-2222-2222-2222-222222222222', '.system_generated', 'logs'), { recursive: true });

  const mp4Path = path.join(wsA, 'render_demo.mp4');
  const wavPath = path.join(wsA, 'voice_take.wav');
  const blendPath = path.join(wsB, 'hero_prop.blend');
  const envPath = path.join(wsA, '.env');
  const keyPath = path.join(wsA, 'deploy.key');
  const missingMp4Path = path.join(wsA, 'deleted_clip.mp4');
  const brainArtifactMd = path.join(brainDir, '11111111-1111-1111-1111-111111111111', 'walkthrough.md');

  fs.writeFileSync(mp4Path, Buffer.alloc(12000, 1));
  fs.writeFileSync(wavPath, Buffer.alloc(4096, 2));
  fs.writeFileSync(blendPath, Buffer.alloc(65000, 3));
  fs.writeFileSync(envPath, 'SECRET=123\n');
  fs.writeFileSync(keyPath, 'PRIVATE KEY\n');
  fs.writeFileSync(brainArtifactMd, '# 视频精修复盘\n\n完成检查。\n');

  // Transcript in brain_fallback conversation 2222...
  const transcriptPath = path.join(brainDir, '22222222-2222-2222-2222-222222222222', '.system_generated', 'logs', 'transcript.jsonl');
  fs.writeFileSync(
    transcriptPath,
    [
      JSON.stringify({ type: 'USER_INPUT', content: '请帮我检查 Blender 模型与音频素材' }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', content: `已定位到 \`${blendPath}\` 和 \`${envPath}\`` }),
    ].join('\n'),
    'utf8'
  );

  // Build real SQLite DB matching Antigravity schema INCLUDING 64-bit nanosecond BigInt timestamps in FTS
  const nowIso = new Date().toISOString();
  const oldIso = new Date(Date.now() - 45 * 24 * 3600 * 1000).toISOString();
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT,
      preview TEXT,
      step_count INTEGER,
      last_modified_time TEXT,
      workspace_uris TEXT
    );
    CREATE TABLE conversations_fts (
      conversation_id TEXT,
      chunk_index INTEGER,
      last_modified_time INTEGER,
      last_step_created_at INTEGER,
      title TEXT,
      workspace TEXT,
      project TEXT,
      user_body TEXT,
      agent_body TEXT
    );
  `);

  const insSum = db.prepare(
    'INSERT INTO conversation_summaries (conversation_id, title, preview, step_count, last_modified_time, workspace_uris) VALUES (?, ?, ?, ?, ?, ?)'
  );
  insSum.run(
    '11111111-1111-1111-1111-111111111111',
    '镜头精修与配音审核',
    `查看 ${mp4Path} 与 ${missingMp4Path}`,
    12,
    nowIso,
    JSON.stringify([pathToFileURL(wsA).href])
  );
  insSum.run(
    '22222222-2222-2222-2222-222222222222',
    '早期三维工程资产整理',
    `导出 [模型](${pathToFileURL(blendPath).href})`,
    6,
    oldIso,
    JSON.stringify([pathToFileURL(wsB).href])
  );

  const insFts = db.prepare(
    'INSERT INTO conversations_fts (conversation_id, chunk_index, last_modified_time, last_step_created_at, title, workspace, project, user_body, agent_body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  // Intentionally insert > Number.MAX_SAFE_INTEGER 64-bit nanosecond timestamp!
  insFts.run(
    '11111111-1111-1111-1111-111111111111',
    0,
    1791991820081501200n,
    1791991820081501200n,
    '镜头精修与配音审核',
    wsA,
    'ws_alpha',
    `请检查 ${wavPath} 以及敏感文件 ${envPath} ${keyPath}`,
    `已核对 [render_demo.mp4](${pathToFileURL(mp4Path).href})`
  );
  db.close();

  let serverInst = null;
  try {
    // 1. Helpers sanity
    assert.equal(classifyFileExtension('foo.BLEND').category, 'cad3d');
    assert.deepEqual(parseCustomExtensions('.mp4, MOV ; wav'), ['mp4', 'mov', 'wav']);
    assert.ok(extractFileCandidatesFromText(`见 "${mp4Path}" 和 ${envPath}`).every((p) => !p.endsWith('.env')));

    // 2. Primary SQLite search
    const svc = new ConversationFileSearchService({ dbPath, brainDir, cacheTtlMs: 30000 });
    const allRes = await svc.search({ category: 'all', onlyExisting: true });
    assert.equal(allRes.ok, true);
    assert.equal(allRes.source, 'sqlite');
    assert.equal(allRes.cached, false);
    assert.ok(allRes.workspaces.length >= 2);
    const names = allRes.items.map((i) => i.name);
    assert.ok(names.includes('render_demo.mp4'));
    assert.ok(names.includes('voice_take.wav'));
    assert.ok(names.includes('hero_prop.blend'));
    assert.ok(names.includes('walkthrough.md'));
    assert.equal(names.includes('.env'), false, 'Sensitive .env must be filtered');
    assert.equal(names.includes('deploy.key'), false, 'Sensitive .key must be filtered');
    assert.equal(names.includes('deleted_clip.mp4'), false, 'Missing file hidden when onlyExisting=true');

    // 3. Cached hit + category/ext/onlyExisting/workspace/timeRange/query/sort filters
    const videoOnly = await svc.search({ category: 'video', onlyExisting: true });
    assert.equal(videoOnly.cached, true);
    assert.deepEqual(videoOnly.items.map((i) => i.name), ['render_demo.mp4']);
    assert.equal(videoOnly.items[0].sizeBytes, 12000);

    const videoWithMissing = await svc.search({ category: 'video', onlyExisting: false });
    assert.equal(videoWithMissing.items.length, 2);
    const missingItem = videoWithMissing.items.find((i) => i.name === 'deleted_clip.mp4');
    assert.equal(missingItem?.exists, false);

    const customExtRes = await svc.search({ extensions: 'wav, blend', sortBy: 'size' });
    assert.deepEqual(customExtRes.items.map((i) => i.name), ['hero_prop.blend', 'voice_take.wav']);

    const wsBRes = await svc.search({ workspace: wsB });
    assert.deepEqual(wsBRes.items.map((i) => i.name), ['hero_prop.blend']);

    const queryTitleRes = await svc.search({ query: '配音审核' });
    assert.ok(queryTitleRes.items.some((i) => i.name === 'voice_take.wav'));
    assert.equal(queryTitleRes.items.some((i) => i.name === 'hero_prop.blend'), false);

    // Set mtime of blendPath to 50 days ago so 7d filter cleanly excludes it
    const oldTimeSec = (Date.now() - 50 * 24 * 3600 * 1000) / 1000;
    fs.utimesSync(blendPath, oldTimeSec, oldTimeSec);
    const recent7d = await svc.search({ timeRange: '7d', refresh: true });
    assert.equal(recent7d.cached, false);
    assert.equal(recent7d.items.some((i) => i.name === 'hero_prop.blend'), false);
    assert.equal(recent7d.items.some((i) => i.name === 'render_demo.mp4'), true);

    // 4. Fallback when DB missing or corrupted
    const fallbackMissing = new ConversationFileSearchService({
      dbPath: path.join(tmpRoot, 'nonexistent.db'),
      brainDir,
    });
    const fbRes1 = await fallbackMissing.search({ category: 'all', onlyExisting: true });
    assert.equal(fbRes1.ok, true);
    assert.equal(fbRes1.source, 'brain_fallback');
    assert.ok(fbRes1.items.some((i) => i.name === 'walkthrough.md'));
    assert.ok(fbRes1.items.some((i) => i.name === 'hero_prop.blend'));
    assert.equal(fbRes1.items.some((i) => i.name === '.env'), false);

    const badDbPath = path.join(tmpRoot, 'corrupt.db');
    fs.writeFileSync(badDbPath, 'NOT A SQLITE DB');
    const fallbackCorrupt = new ConversationFileSearchService({ dbPath: badDbPath, brainDir });
    const fbRes2 = await fallbackCorrupt.search({ category: 'cad3d' });
    assert.equal(fbRes2.ok, true);
    assert.equal(fbRes2.source, 'brain_fallback');
    assert.deepEqual(fbRes2.items.map((i) => i.name), ['hero_prop.blend']);

    // 5. Standalone HTTP route GET /api/search-conversation-files + static /file_finder_modal.js
    const dataDir = path.join(tmpRoot, 'sidecar_data');
    serverInst = await startServer({
      standalone: true,
      noCdp: true,
      noUpdateCheck: true,
      dataDir,
      fileSearchOptions: { dbPath, brainDir },
    });
    const jsRes = await fetch(`http://127.0.0.1:${serverInst.port}/file_finder_modal.js`);
    assert.equal(jsRes.status, 200);
    const jsBody = await jsRes.text();
    assert.ok(jsBody.includes('createFileFinderModal'));

    const apiRes = await fetch(
      `http://127.0.0.1:${serverInst.port}/api/search-conversation-files?category=video&onlyExisting=1`,
      { headers: { 'X-Sidecar-Token': serverInst.authToken } }
    );
    assert.equal(apiRes.status, 200);
    const apiJson = await apiRes.json();
    assert.equal(apiJson.ok, true);
    assert.equal(apiJson.source, 'sqlite');
    assert.deepEqual(apiJson.items.map((i) => i.name), ['render_demo.mp4']);
  } finally {
    if (serverInst) await serverInst.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Round 3 Contracts 2-6 Headless Mode 1 E2E: unified annotations, shape drag/ctx-menu, same-frame merge, restore, fullscreen, media shortcuts, click motion & Global File Finder', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No local Chromium/Edge binary available for headless E2E');
    return;
  }

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r3-e2e-'));
  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
  const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
  const soundwaveJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'soundwave_orb.js'), 'utf8');
  const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
  const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
  const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'ae_tree.js'), 'utf8');
  const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'settings_modal.js'), 'utf8');
  const fileFinderJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'file_finder_modal.js'), 'utf8');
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
        '--no-first-run',
        '--no-default-browser-check',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        '--window-size=1440,940',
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

    const res = await cdp.evalAsync(`(async () => {
      document.body.style.margin = '0';
      document.body.style.width = '1440px';
      document.body.style.height = '940px';
      document.body.style.background = '#111319';

      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
      root.setAttribute('data-cascade-id', cid);
      const vidUri = 'file:///c%3A/Users/demo/shot_r3.mp4';
      const otherVidPath = 'C:\\\\Users\\\\demo\\\\other_clip.mp4';
      const dispatchedTabs = [];
      const routerNavCalls = [];
      let finderErrorMode = false;

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + vidUri,
              tabs: [
                { id: 'file__' + vidUri, isPreview: false, content: { type: 'fileView', fileView: { fileUri: vidUri, cascadeId: cid } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const reduxStore = {
        getState: () => storeState,
        subscribe: () => () => {},
        dispatch: (act) => { dispatchedTabs.push(act); },
      };
      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };
      const mockRouter = {
        navigate: async (opts) => { routerNavCalls.push(opts); },
        buildLocation: () => ({}),
      };

      // Left chat composer with existing text + @ pill
      const leftCol = document.createElement('div');
      leftCol.style.cssText = 'position:fixed;left:0;top:0;width:480px;height:940px;';
      const inputBox = document.createElement('div');
      inputBox.setAttribute('data-testid', 'agent-input-box');
      const ce = document.createElement('div');
      ce.setAttribute('contenteditable', 'true');
      ce.setAttribute('role', 'textbox');
      const pEl = document.createElement('p');
      pEl.appendChild(document.createTextNode('原提示词 '));
      const pill = document.createElement('span');
      pill.setAttribute('data-testid', 'entity-pill');
      pill.setAttribute('contenteditable', 'false');
      pill.textContent = '@brief.md';
      pEl.appendChild(pill);
      pEl.appendChild(document.createTextNode(' 请继续'));
      ce.appendChild(pEl);
      inputBox.appendChild(ce);
      leftCol.appendChild(inputBox);
      root.appendChild(leftCol);

      // Right side pane
      const split = document.createElement('div');
      split.setAttribute('data-testid', 'aux-pane-split');
      split.style.cssText = 'position:fixed;left:480px;top:0;width:960px;height:940px;display:flex;';
      const right = document.createElement('div');
      right.style.cssText = 'flex:1;display:flex;height:100%;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'flex:1;display:flex;flex-direction:column;height:100%;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars shrink-0 flex items-center';
      const tabBtn = document.createElement('div');
      tabBtn.className = 'agy-aux-tab';
      tabBtn.textContent = 'shot_r3.mp4';
      tabBar.appendChild(tabBtn);
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;position:relative;display:flex;flex-direction:column;min-height:0;';
      const unsupported = document.createElement('div');
      unsupported.setAttribute('data-testid', 'binary-file-no-preview');
      unsupported.textContent = 'Preview is not available';
      contentWrap.appendChild(unsupported);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      split.appendChild(right);
      root.appendChild(split);

      root.__reactContainer$test = {
        memoizedProps: { store: reduxStore, value: browserCtx, router: mockRouter },
        child: null,
        sibling: null,
      };

      let savedSettings = {
        theme: 'obsidian',
        explicitThemePanelScope: 'controls_only',
        uiClickMotionEnabled: false,
        videoWheelZoomEnabled: true,
        mediaPreviewEnabled: true,
        mediaPreviewStrategy: 'always_plugin',
        richDocAutoPreview: true,
        autoCheckUpdates: false,
        mediaShortcutsEnabled: true,
        mediaPlayPauseHotkey: 'Space',
        mediaAuxShortcutsEnabled: true,
        tabCustomHotkey: 'Tab',
      };
      const capturedPayloads = [];
      let capIdx = 0;

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let reply = { ok: true };
        if (req.action === 'getBoot') {
          reply = {
            ok: true,
            version: ${JSON.stringify(PLUGIN_VERSION)},
            settings: { ...savedSettings },
            session: { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [] },
            ffmpegStatus: { ok: true, available: true, source: 'system', downloading: false },
          };
        } else if (req.action === 'updateSettings') {
          savedSettings = { ...savedSettings, ...(req.settings || {}) };
          reply = { ok: true, settings: { ...savedSettings } };
        } else if (req.action === 'prepareVideo') {
          reply = {
            ok: true,
            format: 'video',
            path: req.path,
            title: 'shot_r3.mp4',
            badge: 'MP4',
            status: 'ready',
            direct: true,
            width: 1280,
            height: 720,
            fps: 30,
            durationSec: 6.0,
            videoCodec: 'h264',
            audioCodec: 'aac',
            hasAlpha: false,
            hasFfmpeg: true,
            sizeBytes: 204800,
            streamUrl: '',
            videoMeta: { width: 1280, height: 720, duration: 6.0, fps: 30, codec: 'h264', hasAudio: true },
          };
        } else if (req.action === 'readMediaBlob') {
          reply = { ok: false, error: 'noop' };
        } else if (req.action === 'captureVideoFrame') {
          capIdx += 1;
          capturedPayloads.push(req);
          reply = {
            ok: true,
            capturePath: 'C:\\\\temp\\\\annot_frame_' + capIdx + '.png',
            fileName: 'annot_frame_' + capIdx + '.png',
            dataUrl: 'data:image/png;base64,' + (req.imageBase64 || ''),
          };
        } else if (req.action === 'getMediaWaveform') {
          reply = { ok: true, hasAudio: true, duration: 6.0, buckets: 120, peaks: Array(120).fill(0.45), peakDb: -6.2 };
        } else if (req.action === 'getVideoSprite') {
          reply = { ok: false };
        } else if (req.action === 'getBacklinks') {
          reply = { ok: true, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          reply = { ok: true, categories: [], ancestors: [] };
        } else if (req.action === 'searchConversationFiles') {
          if (finderErrorMode) {
            reply = { ok: false, error: '模拟检索失败' };
          } else {
            const allItems = [
              {
                path: 'C:\\\\Users\\\\demo\\\\shot_r3.mp4',
                name: 'shot_r3.mp4',
                dir: 'C:\\\\Users\\\\demo',
                ext: 'mp4',
                category: 'video',
                categoryLabel: '视频',
                exists: true,
                sizeBytes: 24500000,
                mtimeMs: Date.now() - 3600000,
                conversationId: '33333333-3333-3333-3333-333333333333',
                conversationTitle: '三期视频精修验收对话',
                conversationUpdatedAtMs: Date.now() - 1800000,
                conversationCount: 2,
                workspacePath: 'C:\\\\Users\\\\demo',
                workspaceLabel: 'demo',
              },
              {
                path: otherVidPath,
                name: 'other_clip.mp4',
                dir: 'C:\\\\Users\\\\demo',
                ext: 'mp4',
                category: 'video',
                categoryLabel: '视频',
                exists: true,
                sizeBytes: 12000000,
                mtimeMs: Date.now() - 7200000,
                conversationId: '44444444-4444-4444-4444-444444444444',
                conversationTitle: '另一段剪辑对话',
                conversationUpdatedAtMs: Date.now() - 7200000,
                conversationCount: 1,
                workspacePath: 'C:\\\\Users\\\\demo',
                workspaceLabel: 'demo',
              },
            ];
            let items = allItems;
            if (req.query) {
              const q = String(req.query).toLowerCase();
              items = items.filter((x) => x.name.toLowerCase().includes(q) || x.conversationTitle.toLowerCase().includes(q));
            }
            if (req.category && req.category !== 'all') {
              items = items.filter((x) => x.category === req.category);
            }
            reply = {
              ok: true,
              source: 'sqlite',
              warning: '',
              totalMatched: items.length,
              truncated: false,
              conversationsScanned: 42,
              workspaces: [{ path: 'C:\\\\Users\\\\demo', key: 'c:/users/demo', label: 'demo', count: 5 }],
              items,
            };
          }
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, reply), 5);
      };

      window.__agAnchorWheelBoot = {
        settings: { ...savedSettings },
        wheelCss: ${JSON.stringify(wheelCss)},
        version: ${JSON.stringify(PLUGIN_VERSION)},
        ffmpegStatus: { ok: true, available: true, source: 'system', downloading: false },
      };

      const evalScript = (code) => (0, eval)(code);
      evalScript(${JSON.stringify(navSharedJs)});
      evalScript(${JSON.stringify(soundwaveJs)});
      evalScript(${JSON.stringify(wheelJs)});
      evalScript(${JSON.stringify(bilateralJs)});
      evalScript(${JSON.stringify(aeTreeJs)});
      evalScript(${JSON.stringify(settingsModalJs)});
      evalScript(${JSON.stringify(fileFinderJs)});
      evalScript(${JSON.stringify(mdJs)});
      evalScript(${JSON.stringify(mediaStudioJs)});
      evalScript(${JSON.stringify(docViewerJs)});
      evalScript(${JSON.stringify(nativeJs)});

      const waitUntil = async (fn, ms = 4500) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (fn()) return true;
          await new Promise((r) => setTimeout(r, 35));
        }
        return false;
      };

      await waitUntil(() => Boolean(document.querySelector('.aw-video-frame')));

      const vEl = document.querySelector('video.aw-video-el');
      const frameEl = document.querySelector('.aw-video-frame');
      const stageEl = document.querySelector('.aw-video-stage');

      // Stub <video> dimensions, currentTime, play/pause
      Object.defineProperty(vEl, 'videoWidth', { configurable: true, get: () => 1280 });
      Object.defineProperty(vEl, 'videoHeight', { configurable: true, get: () => 720 });
      Object.defineProperty(vEl, 'duration', { configurable: true, get: () => 6.0 });
      let mockTime = 1.2;
      let mockPaused = true;
      let playCalls = 0;
      let pauseCalls = 0;
      Object.defineProperty(vEl, 'currentTime', {
        configurable: true,
        get: () => mockTime,
        set: (val) => { mockTime = Math.max(0, Math.min(6.0, Number(val) || 0)); },
      });
      Object.defineProperty(vEl, 'paused', { configurable: true, get: () => mockPaused });
      vEl.play = () => { playCalls += 1; mockPaused = false; vEl.dispatchEvent(new Event('play')); return Promise.resolve(); };
      vEl.pause = () => { pauseCalls += 1; mockPaused = true; vEl.dispatchEvent(new Event('pause')); };
      vEl.style.width = '880px';
      vEl.style.height = '495px';

      const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (img, ...args) {
        if (img === vEl) {
          this.save();
          this.fillStyle = '#182436';
          this.fillRect(0, 0, this.canvas.width, this.canvas.height);
          this.fillStyle = '#4adbc8';
          this.fillRect(80, 60, 200, 140);
          this.restore();
          return;
        }
        return origDrawImage.call(this, img, ...args);
      };

      // ── CONTRACT 3: Zero occlusion + Fullscreen ────────────────────────────
      const floatingButtonsInFrame = frameEl.querySelectorAll('.aw-video-dock, button').length;

      // Force window-fill fullscreen by stubbing requestFullscreen to reject
      stageEl.requestFullscreen = () => Promise.reject(new Error('not supported'));
      document.querySelector('[data-aw-vid-act="fullscreen"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const fsModeActive = stageEl.getAttribute('data-aw-fullscreen');
      const fsTopbarVisible = Boolean(stageEl.querySelector('.aw-video-fs-topbar'));

      // Exit fullscreen via Escape
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 60));
      const fsModeAfterEsc = stageEl.getAttribute('data-aw-fullscreen');

      // ── CONTRACT 6 (OFF by default): no checker wipe or reticle fx ─────────
      document.querySelector('[data-aw-vid-act="tools-menu"]').click();
      await new Promise((r) => setTimeout(r, 30));
      document.querySelector('.aw-video-tools-pop [data-aw-vid-act="checker"]').click();
      await new Promise((r) => setTimeout(r, 30));
      const wipeCountWhenMotionOff = frameEl.querySelectorAll('.aw-video-checker-wipe').length;

      // ── CONTRACT 2: Unified 2-layer annotation + shape edit + same-frame merge + restore ─
      document.querySelector('[data-aw-vid-act="annotate-toggle"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const annotCanvas = document.querySelector('.aw-video-annot-canvas');
      const cr = annotCanvas.getBoundingClientRect();

      // 2a. Draw-first: draw rect [1-A] on frame 1 (1.2s) -> auto-creates Annotation #1
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: cr.left + cr.width * 0.2, clientY: cr.top + cr.height * 0.2, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, button: 0, clientX: cr.left + cr.width * 0.35, clientY: cr.top + cr.height * 0.4, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0, clientX: cr.left + cr.width * 0.35, clientY: cr.top + cr.height * 0.4, bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));

      const note1 = document.querySelectorAll('.aw-annot-card-note')[0];
      note1.value = '主体边缘发虚';
      note1.dispatchEvent(new Event('input', { bubbles: true }));

      // 2b. Note-first: click + 新建批注 -> creates Annotation #2 -> type note -> draw arrow [2-A] on SAME frame 1.2s
      document.querySelector('[data-aw-annot-act="new"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const note2 = document.querySelectorAll('.aw-annot-card-note')[1];
      note2.value = '右上光斑过曝';
      note2.dispatchEvent(new Event('input', { bubbles: true }));

      document.querySelector('[data-aw-annot-tool="arrow"]').click();
      const ex1 = cr.left + cr.width * 0.62;
      const ey1 = cr.top + cr.height * 0.22;
      const ex2 = cr.left + cr.width * 0.78;
      const ey2 = cr.top + cr.height * 0.42;
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 0, clientX: ex1, clientY: ey1, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, button: 0, clientX: ex2, clientY: ey2, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, button: 0, clientX: ex2, clientY: ey2, bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));

      // 2c. Select tool + drag-move shape [2-A]
      document.querySelector('[data-aw-annot-tool="select"]').click();
      const midX = (ex1 + ex2) / 2;
      const midY = (ey1 + ey2) / 2;
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, button: 0, clientX: midX, clientY: midY, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 3, button: 0, clientX: midX + 28, clientY: midY + 18, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, button: 0, clientX: midX + 28, clientY: midY + 18, bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));

      // 2d. Right-click shape [2-A] -> context menu -> duplicate -> then Delete key removes duplicate
      annotCanvas.dispatchEvent(new MouseEvent('contextmenu', { clientX: midX + 28, clientY: midY + 18, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const ctxMenuVisible = Boolean(document.querySelector('.aw-shape-ctx-menu'));
      const ctxHasAssign = Boolean(document.querySelector('.aw-shape-ctx-menu [data-aw-ctx-assign="__new__"]'));
      const ctxHasColor = document.querySelectorAll('.aw-shape-ctx-menu [data-aw-ctx-color]').length === 4;
      document.querySelector('.aw-shape-ctx-menu [data-aw-ctx-act="duplicate"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const anchorsAfterDup = document.querySelectorAll('.aw-annot-anchor-pill').length;

      // Press Delete to remove the newly duplicated selected shape
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', code: 'Delete', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));

      // 2e. Select Annotation #1, seek to frame 2 (3.6s), draw lasso_curve -> [1-B]
      document.querySelectorAll('.aw-annot-card')[0].click();
      mockTime = 3.6;
      document.querySelector('[data-aw-annot-tool="lasso_curve"]').click();
      const lx = cr.left + cr.width * 0.45;
      const ly = cr.top + cr.height * 0.65;
      annotCanvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 4, button: 0, clientX: lx - 24, clientY: ly - 16, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, button: 0, clientX: lx + 28, clientY: ly - 12, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 4, button: 0, clientX: lx + 12, clientY: ly + 26, bubbles: true }));
      annotCanvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 4, button: 0, clientX: lx - 20, clientY: ly + 18, bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));

      const scrubDotCount = document.querySelectorAll('.aw-scrub-annot-dot').length;
      const notebookDuplicateSendBtn = document.querySelectorAll('.aw-annot-notebook [data-aw-annot-act="send"]').length;
      const mainSendLabelBefore = document.querySelector('[data-aw-vid-act="capture-ai"]')?.textContent?.trim() || '';

      // 2f. Click single bottom-right Send-to-AI button
      document.querySelector('[data-aw-vid-act="capture-ai"]').click();
      for (let w = 0; w < 30 && !document.querySelector('[data-aw-sent-toggle]'); w++) {
        await new Promise((r) => setTimeout(r, 40));
      }

      const captureCountAfterSend = capturedPayloads.length;
      const composerTextAfterSend = ce.textContent;
      const composerPillsAfterSend = Array.from(ce.querySelectorAll('[data-testid="entity-pill"]')).map((n) => n.textContent);
      const pendingCountAfterSend = document.querySelectorAll('.aw-annot-card').length;
      const sentToggleText = document.querySelector('[data-aw-sent-toggle]')?.textContent?.trim() || '';

      // 2g. Expand 已发送, restore 1 item, then restore all
      document.querySelector('[data-aw-sent-toggle]').click();
      await new Promise((r) => setTimeout(r, 40));
      document.querySelector('[data-aw-sent-restore]').click();
      await new Promise((r) => setTimeout(r, 40));
      const pendingAfterOneRestore = document.querySelectorAll('.aw-annot-card').length;
      document.querySelector('[data-aw-sent-restore-all]').click();
      await new Promise((r) => setTimeout(r, 40));
      const pendingAfterAllRestore = document.querySelectorAll('.aw-annot-card').length;

      // Close notebook for shortcut test
      document.querySelector('[data-aw-vid-act="annotate-toggle"]').click();
      await new Promise((r) => setTimeout(r, 40));

      // ── CONTRACT 4: Media Shortcuts (Space default, no [/]/\/M hijack, custom key in settings) ─
      stageEl.focus();
      const playBeforeSpace = playCalls;
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
      const playAfterSpace = playCalls;

      // Verify [ ] \ M are NOT hijacked (not defaultPrevented)
      const legacyBracketEvt = new KeyboardEvent('keydown', { key: '[', code: 'BracketLeft', bubbles: true, cancelable: true });
      stageEl.dispatchEvent(legacyBracketEvt);
      const legacyMEvt = new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', bubbles: true, cancelable: true });
      stageEl.dispatchEvent(legacyMEvt);
      const legacyKeysNotHijacked = !legacyBracketEvt.defaultPrevented && !legacyMEvt.defaultPrevented;

      // Open Settings Modal -> record KeyP + disable aux keys + enable click motion -> Save
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]').click();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-aw-sm-tab="preview"]').click();
      await new Promise((r) => setTimeout(r, 50));
      const mediaRecBtn = document.getElementById('aw-sm-media-play-rec');
      mediaRecBtn.click();
      mediaRecBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 30));
      const recordedMediaKeyLabel = mediaRecBtn.textContent.trim();
      const auxCb = document.getElementById('aw-sm-media-aux-keys');
      auxCb.checked = false;
      auxCb.dispatchEvent(new Event('change', { bubbles: true }));

      // Enable click motion in storage tab
      document.querySelector('[data-aw-sm-tab="storage"]').click();
      await new Promise((r) => setTimeout(r, 50));
      document.querySelector('[data-aw-click-motion-opt="1"]').click();
      const clickMotionDescText = document.querySelector('#aw-sm-row-click-motion')?.textContent || '';
      const hasSettingsFinderBtn = Boolean(document.getElementById('aw-sm-open-file-finder'));

      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 100));

      // Now Space should NOT toggle play/pause, KeyP SHOULD toggle pause, ArrowRight should NOT seek
      stageEl.focus();
      const pauseBeforeSpace = pauseCalls;
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      const pauseAfterSpaceWhenRebound = pauseCalls;
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', bubbles: true, cancelable: true }));
      const pauseAfterKeyP = pauseCalls;
      const timeBeforeArrow = mockTime;
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }));
      const timeAfterArrowWhenAuxOff = mockTime;

      // ── CONTRACT 6 (ON): checkerboard wipe & annot border trace trigger ────
      document.querySelector('[data-aw-vid-act="tools-menu"]').click();
      await new Promise((r) => setTimeout(r, 30));
      document.querySelector('.aw-video-tools-pop [data-aw-vid-act="checker"]').click();
      const wipeCountWhenMotionOn = frameEl.querySelectorAll('.aw-video-checker-wipe[data-to]').length;
      document.querySelector('[data-aw-vid-act="annotate-toggle"]').click();
      const annotEnterAttr = frameEl.getAttribute('data-aw-annot-enter');

      // ── CONTRACT 5: Global File Finder Modal E2E in Mode 1 ──────────────────
      const stripBtns = Array.from(document.querySelectorAll('#aw-companion-strip button')).map((b) => b.getAttribute('data-aw-role'));
      const finderIdx = stripBtns.indexOf('file-finder-btn');
      const setIdx = stripBtns.indexOf('settings-btn');
      const finderLeftOfSettings = finderIdx >= 0 && setIdx === finderIdx + 1;

      document.querySelector('#aw-companion-strip [data-aw-role="file-finder-btn"]').click();
      await waitUntil(() => document.querySelectorAll('.aw-finder-card').length === 2);
      const finderInitialCards = document.querySelectorAll('.aw-finder-card').length;

      // Empty state test
      const qIn = document.getElementById('aw-ff-query');
      qIn.value = '___no_such_file___';
      qIn.dispatchEvent(new Event('input', { bubbles: true }));
      qIn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitUntil(() => Boolean(document.querySelector('[data-aw-ff-state="empty"]')));
      const finderEmptyVisible = Boolean(document.querySelector('[data-aw-ff-state="empty"]'));
      document.querySelector('[data-aw-ff-act="reset-filters"]').click();
      await waitUntil(() => document.querySelectorAll('.aw-finder-card').length === 2);

      // Error + retry state test
      finderErrorMode = true;
      document.querySelector('[data-aw-ff-act="refresh"]').click();
      await waitUntil(() => Boolean(document.querySelector('[data-aw-ff-state="error"]')));
      const finderErrorVisible = Boolean(document.querySelector('[data-aw-ff-state="error"]'));
      finderErrorMode = false;
      document.querySelector('[data-aw-ff-act="retry"]').click();
      await waitUntil(() => document.querySelectorAll('.aw-finder-card').length === 2);

      // Open conversation calls mocked TanStack Router
      document.querySelector('.aw-finder-card [data-aw-ff-item-act="open-conv"]').click();
      await new Promise((r) => setTimeout(r, 60));

      // Re-open and click 在右侧打开 on second card
      document.querySelector('#aw-companion-strip [data-aw-role="file-finder-btn"]').click();
      await waitUntil(() => document.querySelectorAll('.aw-finder-card').length === 2);
      const dispCountBefore = dispatchedTabs.length;
      document.querySelectorAll('.aw-finder-card [data-aw-ff-item-act="open"]')[1].click();
      await new Promise((r) => setTimeout(r, 60));
      const dispCountAfter = dispatchedTabs.length;

      return {
        floatingButtonsInFrame,
        fsModeActive,
        fsTopbarVisible,
        fsModeAfterEsc,
        wipeCountWhenMotionOff,
        ctxMenuVisible,
        ctxHasAssign,
        ctxHasColor,
        anchorsAfterDup,
        scrubDotCount,
        notebookDuplicateSendBtn,
        mainSendLabelBefore,
        captureCountAfterSend,
        composerTextAfterSend,
        composerPillsAfterSend,
        pendingCountAfterSend,
        sentToggleText,
        pendingAfterOneRestore,
        pendingAfterAllRestore,
        playDeltaSpace: playAfterSpace - playBeforeSpace,
        legacyKeysNotHijacked,
        recordedMediaKeyLabel,
        clickMotionDescText,
        hasSettingsFinderBtn,
        pauseDeltaSpaceWhenRebound: pauseAfterSpaceWhenRebound - pauseBeforeSpace,
        pauseDeltaKeyP: pauseAfterKeyP - pauseAfterSpaceWhenRebound,
        arrowSeekDeltaWhenAuxOff: timeAfterArrowWhenAuxOff - timeBeforeArrow,
        wipeCountWhenMotionOn,
        annotEnterAttr,
        finderLeftOfSettings,
        finderInitialCards,
        finderEmptyVisible,
        finderErrorVisible,
        routerNavCalls,
        dispatchedOnFinderOpen: dispCountAfter - dispCountBefore,
      };
    })()`);

    assert.equal(cdp.errors.length, 0, `Unexpected runtime errors: ${cdp.errors.join('; ')}`);

    // Contract 3
    assert.equal(res.floatingButtonsInFrame, 0, 'Video frame must have 0 floating buttons');
    assert.equal(res.fsModeActive, 'window');
    assert.equal(res.fsTopbarVisible, true);
    assert.equal(res.fsModeAfterEsc, null);

    // Contract 2
    assert.equal(res.ctxMenuVisible, true);
    assert.equal(res.ctxHasAssign, true);
    assert.equal(res.ctxHasColor, true);
    assert.ok(res.anchorsAfterDup >= 2);
    assert.ok(res.scrubDotCount >= 2);
    assert.equal(res.notebookDuplicateSendBtn, 0, 'No duplicate send button inside annotation notebook');
    assert.ok(res.mainSendLabelBefore.includes('发送批注给 AI') && res.mainSendLabelBefore.includes('2'));
    // Same-frame merge: frame 1.2s had [1-A] + [2-A] merged into 1 PNG, frame 3.6s had [1-B] -> exactly 2 PNG captures!
    assert.equal(res.captureCountAfterSend, 2, 'Two annotations on same frame must merge into 1 PNG capture');
    assert.deepEqual(res.composerPillsAfterSend, ['@brief.md']);
    assert.ok(res.composerTextAfterSend.includes('read_file'));
    assert.ok(res.composerTextAfterSend.includes('[1-A]'));
    assert.ok(res.composerTextAfterSend.includes('[1-B]'));
    assert.ok(res.composerTextAfterSend.includes('[2-A]'));
    assert.ok(res.composerTextAfterSend.includes('### 批注 1：主体边缘发虚'));
    assert.ok(res.composerTextAfterSend.includes('### 批注 2：右上光斑过曝'));
    assert.equal(res.pendingCountAfterSend, 0);
    assert.ok(res.sentToggleText.includes('已发送') && res.sentToggleText.includes('2'));
    assert.equal(res.pendingAfterOneRestore, 1);
    assert.equal(res.pendingAfterAllRestore, 2);

    // Contract 4
    assert.equal(res.playDeltaSpace, 1);
    assert.equal(res.legacyKeysNotHijacked, true);
    assert.equal(res.recordedMediaKeyLabel, 'P');
    assert.equal(res.pauseDeltaSpaceWhenRebound, 0);
    assert.equal(res.pauseDeltaKeyP, 1);
    assert.equal(res.arrowSeekDeltaWhenAuxOff, 0);

    // Contract 6
    assert.equal(res.wipeCountWhenMotionOff, 0);
    assert.equal(res.wipeCountWhenMotionOn, 1);
    assert.equal(res.annotEnterAttr, '1');
    assert.ok(res.clickMotionDescText.includes('仅对插件预览界面生效'));

    // Contract 5
    assert.equal(res.hasSettingsFinderBtn, true);
    assert.equal(res.finderLeftOfSettings, true);
    assert.equal(res.finderInitialCards, 2);
    assert.equal(res.finderEmptyVisible, true);
    assert.equal(res.finderErrorVisible, true);
    assert.ok(res.routerNavCalls.some((c) => c?.to === '/c/33333333-3333-3333-3333-333333333333'));
    assert.ok(res.dispatchedOnFinderOpen > 0);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await new Promise((r) => setTimeout(r, 150));
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
  }
});
