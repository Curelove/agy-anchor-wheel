import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { ConflictScanner, summarizeConflicts } from '../sidecars/anchor_wheel/backend/conflict_scanner.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../sidecars/anchor_wheel/backend/state_store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8')).version;

function findBrowserExe() {
  const candidates =
    process.platform === 'win32'
      ? [
          process.env.AW_TEST_BROWSER,
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        ]
      : process.env.AW_CI_BROWSER === '1' || process.env.AW_TEST_BROWSER
      ? [
          process.env.AW_TEST_BROWSER,
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/usr/bin/google-chrome',
          '/usr/bin/google-chrome-stable',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
        ]
      : [];
  for (const c of candidates.filter(Boolean)) {
    if (fs.existsSync(c)) return c;
  }
  return '';
}

async function waitForPortFile(profileDir, timeoutMs = 15000) {
  const portFile = path.join(profileDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(portFile)) {
      const raw = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
      const port = Number(raw);
      if (Number.isInteger(port) && port > 0) return port;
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
      const msg = JSON.parse(String(ev.data));
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(msg.params?.exceptionDetails?.text || 'Runtime exception');
      }
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
        else p.resolve(msg.result);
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
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval failed');
    }
    return res.result?.value;
  }
}

test('ConflictScanner: detects enabled host-UI plugin conflicts accurately, respects sibling config toggles, and skips disabled / non-UI plugins', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-conflict-scan-'));
  try {
    const pluginsDir = path.join(tmpRoot, 'plugins');
    const configPath = path.join(tmpRoot, 'config.json');
    fs.mkdirSync(pluginsDir, { recursive: true });

    // 1. Enabled UI-injecting plugin with window-capture right-click on aux-tabs + omni preview + vertical tabs OFF
    const prismDir = path.join(pluginsDir, 'sample-ui-suite');
    fs.mkdirSync(path.join(prismDir, 'vendor'), { recursive: true });
    fs.writeFileSync(
      path.join(prismDir, 'plugin.json'),
      JSON.stringify({ name: 'sample-ui-suite', displayName: 'Sample UI Suite', version: '2.1.0' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(prismDir, 'config.example.json'),
      JSON.stringify({ contextMenu: true, omniModule: 'on', sidePanelVerticalTabs: 'off' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(prismDir, 'config.json'),
      JSON.stringify({ omniModule: 'on', sidePanelVerticalTabs: 'off' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(prismDir, 'i18n-locales.js'),
      `const LOCALES = { rowContextMenuTitle: ['全局右键菜单 (/quick)'], setOmniTitle: ['全能预览面板'] };`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(prismDir, 'vendor', 'ctx.js'),
      `
      const AUX = '.agy-aux-tab, [data-side-panel-strip], [data-testid="aux-pane-split"]';
      function onCtx(ev) { ev.preventDefault?.(); ev.stopImmediatePropagation?.(); }
      window.addEventListener('contextmenu', onCtx, { capture: true });
      const omniModule = true;
      function openUrlInBrowserPane() {}
      const vtabs = 'sidePanelVerticalTabs';
      `,
      'utf8'
    );

    // 2. Pure MCP / sidebar plugin (should NEVER produce false positives even with its own CSS!)
    const sidebarDir = path.join(pluginsDir, 'pure-sidebar-tool');
    fs.mkdirSync(sidebarDir, { recursive: true });
    fs.writeFileSync(
      path.join(sidebarDir, 'plugin.json'),
      JSON.stringify({ name: 'pure-sidebar-tool', displayName: 'Pure Sidebar Tool', version: '1.0.0' }),
      'utf8'
    );
    fs.writeFileSync(path.join(sidebarDir, 'styles.css'), `:root { --bg: #fff; --fg: #111; }`, 'utf8');
    fs.writeFileSync(path.join(sidebarDir, 'sidebar.test.mjs'), `const fake = 'Runtime.evaluate';`, 'utf8');

    // 3. Disabled plugin (should be completely skipped)
    const disabledDir = path.join(pluginsDir, 'disabled-hijacker');
    fs.mkdirSync(disabledDir, { recursive: true });
    fs.writeFileSync(
      path.join(disabledDir, 'plugin.json'),
      JSON.stringify({ name: 'disabled-hijacker', displayName: 'Disabled Hijacker', version: '0.5.0' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(disabledDir, 'inject.js'),
      `window.addEventListener('contextmenu', (e) => { e.stopImmediatePropagation(); }, true); const x = '.agy-aux-tab';`,
      'utf8'
    );

    fs.writeFileSync(
      configPath,
      JSON.stringify({
        plugins: {
          'sample-ui-suite': { enabled: true },
          'pure-sidebar-tool': { enabled: true },
          'disabled-hijacker': { enabled: false },
        },
      }),
      'utf8'
    );

    const scanner = new ConflictScanner({ pluginsDir, configPath });
    const rep1 = await scanner.scan({ force: true });
    assert.equal(rep1.ok, true);
    assert.equal(rep1.scannedCount, 2);
    assert.equal(rep1.disabledCount, 1);
    assert.equal(rep1.uiInjectingCount, 1);

    const sum1 = summarizeConflicts(rep1.items);
    assert.equal(sum1.confirmedCount, 1);
    assert.equal(sum1.potentialCount, 1);
    assert.equal(sum1.shouldExpandTab, true);
    const ctxItem = rep1.items.find((x) => x.id === 'sample-ui-suite:right_click_menu');
    assert.ok(ctxItem);
    assert.equal(ctxItem.severity, 'confirmed');
    assert.equal(ctxItem.switchName, '全局右键菜单 (/quick)');
    assert.ok(!rep1.items.some((x) => x.kind === 'vertical_tabs_layout'), 'Vertical tabs is off -> must NOT flag');
    assert.ok(!rep1.items.some((x) => x.sourceId === 'pure-sidebar-tool'), 'Pure sidebar plugin -> 0 false positive');
    assert.ok(!rep1.items.some((x) => x.sourceId === 'disabled-hijacker'), 'Disabled plugin -> skipped');

    // Turn off AnchorWheel's own right-click takeover -> right-click conflict clears cleanly!
    const repYield = await scanner.scan({
      force: true,
      currentSettings: { tabContextMenuEnabled: false, rightPaneSelectionMenuEnabled: false },
    });
    assert.ok(!repYield.items.some((x) => x.kind === 'right_click_menu'), 'Self-yielding own right-click must clear right-click conflict');

    // Turn off contextMenu & omniModule in sibling config -> conflicts immediately clear!
    fs.writeFileSync(
      path.join(prismDir, 'config.json'),
      JSON.stringify({ contextMenu: false, omniModule: 'off', sidePanelVerticalTabs: 'off' }),
      'utf8'
    );
    const rep2 = await scanner.scan({ force: true });
    const sum2 = summarizeConflicts(rep2.items);
    assert.equal(sum2.actionableCount, 0);
    assert.equal(sum2.shouldExpandTab, false);

    // StateStore settings sanitization for tabContextMenuEnabled, ignoredConflictIds & mutedConflictToastIds
    assert.equal(DEFAULT_SETTINGS.tabContextMenuEnabled, true);
    assert.deepEqual(DEFAULT_SETTINGS.ignoredConflictIds, []);
    const san = sanitizeSettings({
      tabContextMenuEnabled: false,
      ignoredConflictIds: ['sample-ui-suite:right_click_menu', 'bad id with spaces!', 'sample-ui-suite:right_click_menu'],
      mutedConflictToastIds: ['obsidian-prism:right_click_menu'],
    });
    assert.equal(san.tabContextMenuEnabled, false);
    assert.deepEqual(san.ignoredConflictIds, ['sample-ui-suite:right_click_menu']);
    assert.deepEqual(san.mutedConflictToastIds, ['obsidian-prism:right_click_menu']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HTTP API /api/conflicts and /api/conflicts/ignore persist ignored & restored conflict IDs', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-conflict-api-'));
  const pluginsDir = path.join(tmpRoot, 'plugins');
  const configPath = path.join(tmpRoot, 'config.json');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(pluginsDir, { recursive: true });
  const sibDir = path.join(pluginsDir, 'clash-menu');
  fs.mkdirSync(sibDir, { recursive: true });
  fs.writeFileSync(path.join(sibDir, 'plugin.json'), JSON.stringify({ displayName: 'Clash Menu', version: '1.2.3' }), 'utf8');
  fs.writeFileSync(
    path.join(sibDir, 'main.js'),
    `window.addEventListener('contextmenu', (ev) => { ev.stopImmediatePropagation(); }, { capture: true }); const t = '.agy-aux-tab';`,
    'utf8'
  );
  fs.writeFileSync(configPath, JSON.stringify({ plugins: { 'clash-menu': { enabled: true } } }), 'utf8');

  let srv = null;
  try {
    srv = await startServer({
      standalone: true,
      noCdp: true,
      noUpdateCheck: true,
      port: 0,
      dataDir,
      conflictScannerOptions: { pluginsDir, configPath },
    });
    const base = `http://127.0.0.1:${srv.port}`;
    const preloadTxt = await (await fetch(`${base}/preload.js`)).text();
    const tokMatch = /const token = ("[^"]*")/.exec(preloadTxt);
    const token = tokMatch ? JSON.parse(tokMatch[1]) : '';
    const headers = { 'Content-Type': 'application/json', 'X-Sidecar-Token': token };

    const getRes = await (await fetch(`${base}/api/conflicts?force=1`, { headers })).json();
    assert.equal(getRes.ok, true);
    assert.equal(getRes.summary.confirmedCount, 1);
    assert.equal(getRes.summary.shouldExpandTab, true);

    const igRes = await (
      await fetch(`${base}/api/conflicts/ignore`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ id: 'clash-menu:right_click_menu', ignored: true }),
      })
    ).json();
    assert.equal(igRes.ok, true);
    assert.equal(igRes.conflictReport.summary.actionableCount, 0);
    assert.equal(igRes.conflictReport.summary.ignoredCount, 1);

    const restRes = await (
      await fetch(`${base}/api/conflicts/ignore`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ restoreAll: true }),
      })
    ).json();
    assert.equal(restRes.ok, true);
    assert.equal(restRes.conflictReport.summary.confirmedCount, 1);
    assert.equal(restRes.conflictReport.summary.ignoredCount, 0);
  } finally {
    await srv?.stop?.();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Mode 1 Headless E2E: Breathing vertical spine tab, smooth expand/collapse, detail drawer, live right-click interception catcher & multi-viewport zero overflow', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No local Chromium/Edge binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-conflict-e2e-'));
  const profileDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
  const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
  const entityActionsJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'entity_actions.js'), 'utf8');
  const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
  const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
  const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'ae_tree.js'), 'utf8');
  const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'settings_modal.js'), 'utf8');
  const mdJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'markdown_render.js'), 'utf8');
  const nativeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'native', 'native_enhancer.js'), 'utf8');

  let browserProc = null;
  let ws = null;
  try {
    browserProc = spawn(
      exe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );
    const port = await waitForPortFile(profileDir, 15000);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) || targets[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

    const res = await cdp.evalAsync(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const cid = '22222222-3333-4444-5555-666666666666';
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'tab-doc1.md',
              tabs: [
                { id: 'tab-doc1.md', content: { type: 'fileView', fileView: { fileUri: 'file:///C:/demo/doc1.md', cascadeId: cid } } },
                { id: 'tab-doc2.md', content: { type: 'fileView', fileView: { fileUri: 'file:///C:/demo/doc2.md', cascadeId: cid } } },
              ],
            },
          },
        },
      };
      const reduxStore = { getState: () => storeState, subscribe: () => () => {}, dispatch: () => {} };
      const browserCtx = { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) };
      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx, router: { navigate: () => {} } }, child: null, sibling: null };

      document.body.style.margin = '0';
      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const right = document.createElement('div');
      right.style.cssText = 'width:100%;max-width:680px;height:780px;display:flex;flex-direction:column;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:100%;max-width:680px;height:780px;display:flex;flex-direction:column;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars';
      tabBar.innerHTML = '<div class="agy-aux-tab" style="padding:4px 10px;display:inline-flex;">doc1.md</div><div class="agy-aux-tab" style="padding:4px 10px;display:inline-flex;">doc2.md</div>';
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;height:680px;position:relative;';
      contentWrap.innerHTML = '<article style="padding:16px">Hello AnchorWheel</article>';
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.appendChild(right);
      root.appendChild(aux);

      let savedSettings = {
        theme: 'crystal',
        autoCheckUpdates: false,
        tabContextMenuEnabled: true,
        rightPaneSelectionMenuEnabled: true,
        ignoredConflictIds: [],
        mutedConflictToastIds: [],
        closeAllTabsHotkey: '',
      };
      let mockBackendConflicts = {
        ok: true,
        scannedAt: Date.now(),
        scannedCount: 10,
        disabledCount: 2,
        uiInjectingCount: 0,
        items: [],
      };
      const mockSession = { groups: [], activeGroupId: null, history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let reply = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          reply = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: savedSettings, session: mockSession, conflictReport: mockBackendConflicts };
        } else if (req.action === 'updateSettings') {
          savedSettings = { ...savedSettings, ...(req.settings || {}) };
          reply = { ok: true, settings: savedSettings };
        } else if (req.action === 'getConflicts') {
          const sum = window.AnchorWheelNavShared.summarizeConflictItemsClient(mockBackendConflicts.items, savedSettings.ignoredConflictIds);
          reply = { ...mockBackendConflicts, summary: sum, ignoredConflictIds: savedSettings.ignoredConflictIds, mutedConflictToastIds: savedSettings.mutedConflictToastIds };
        } else if (req.action === 'ignoreConflict') {
          const nextIg = new Set(savedSettings.ignoredConflictIds);
          const nextMute = new Set(savedSettings.mutedConflictToastIds);
          const cidTarget = String(req.conflictId || '').trim();
          if (req.restoreAll) { nextIg.clear(); nextMute.clear(); }
          else if (cidTarget) {
            if (req.muteToastOnly) { if (req.ignored === false) nextMute.delete(cidTarget); else nextMute.add(cidTarget); }
            else { if (req.ignored === false) nextIg.delete(cidTarget); else nextIg.add(cidTarget); }
          }
          savedSettings = { ...savedSettings, ignoredConflictIds: Array.from(nextIg), mutedConflictToastIds: Array.from(nextMute) };
          const sum = window.AnchorWheelNavShared.summarizeConflictItemsClient(mockBackendConflicts.items, savedSettings.ignoredConflictIds);
          reply = { ok: true, settings: savedSettings, conflictReport: { ...mockBackendConflicts, summary: sum, ignoredConflictIds: savedSettings.ignoredConflictIds } };
        } else if (req.action === 'getBacklinks') {
          reply = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          reply = { ok: true, activePath: req.path, current: { path: req.path, title: 'doc1.md', children: [] }, ancestors: [], categories: [] };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, reply), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: savedSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(nativeJs)});
      await wait(240);

      // 1. Calm state: open Settings -> spine tab sits OUTSIDE .aw-settings-head-tabs and stays collapsed as rounded vertical line!
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await wait(120);
      const spineCalm = document.getElementById('aw-sm-conflict-spine');
      const calmCheck = {
        exists: Boolean(spineCalm),
        outsideMainTabs: Boolean(spineCalm && !spineCalm.closest('.aw-settings-head-tabs')),
        expandedAttr: spineCalm?.getAttribute('data-expanded'),
        collapsedWidth: Math.round(spineCalm?.getBoundingClientRect().width || 0),
        barWidth: Math.round(spineCalm?.querySelector('.aw-conflict-spine-bar')?.getBoundingClientRect().width || 0),
      };
      // Click collapsed vertical line -> opens healthy empty state & expands tab
      spineCalm?.click();
      await wait(420);
      const calmTabOpened = Boolean(document.querySelector('.aw-cf-empty .aw-cf-check-grid'));
      document.getElementById('aw-sm-close')?.click();
      await wait(80);

      // 2. Simulate a foreign plugin hijacking window capture contextmenu on .agy-aux-tab!
      let foreignMenuEl = null;
      const foreignHijack = (ev) => {
        if (!ev.target?.closest?.('.agy-aux-tab')) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        ev.stopPropagation();
        foreignMenuEl?.remove();
        foreignMenuEl = document.createElement('div');
        foreignMenuEl.setAttribute('role', 'menu');
        foreignMenuEl.setAttribute('data-ag-prism-ctx-menu', '1');
        foreignMenuEl.style.cssText = 'position:fixed;top:40px;left:420px;width:190px;height:140px;background:#faf8f4;';
        foreignMenuEl.textContent = '关闭标签';
        document.body.appendChild(foreignMenuEl);
      };
      window.addEventListener('contextmenu', foreignHijack, { capture: true });

      const tabEl = tabBar.querySelector('.agy-aux-tab');
      tabEl.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 2, clientX: 60, clientY: 14 }));
      tabEl.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 2, clientX: 60, clientY: 14 }));
      tabEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: 60, clientY: 14 }));
      await wait(240);

      const gearHasConflict = document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.getAttribute('data-has-conflict') === '1';
      const noticeCard = document.getElementById('aw-native-conflict-notice');
      const noticeVisible = Boolean(noticeCard);
      foreignMenuEl?.remove();
      window.removeEventListener('contextmenu', foreignHijack, { capture: true });

      // Click "查看详情" on corner notice -> opens Settings directly on conflicts tab with expanded spine + live card
      noticeCard?.querySelector('[data-aw-cfn-act="detail"]')?.click();
      await wait(440);
      const spineAlert = document.getElementById('aw-sm-conflict-spine');
      const alertWidth = Math.round(spineAlert?.getBoundingClientRect().width || 0);
      const firstCard = document.querySelector('.aw-cf-card');
      const initiallyCollapsed = firstCard?.getAttribute('data-open') === '0';
      const hasLiveBadge = Boolean(firstCard?.querySelector('.aw-cf-meta-tag[data-kind="live"]'));

      // Expand card details smoothly -> verify zero boilerplate & test ignore + restore + 1-click self-yield!
      firstCard?.querySelector('[data-aw-cf-toggle]')?.click();
      await wait(320);
      const expandedOpen = firstCard?.getAttribute('data-open') === '1';
      const detailVisibleHeight = Math.round(firstCard?.querySelector('.aw-cf-detail-wrap')?.getBoundingClientRect().height || 0);
      const modalText = document.querySelector('.aw-settings-modal')?.textContent || '';
      const hasBoilerplate =
        modalText.includes('本页仅只读查看') ||
        modalText.includes('汇总仅保留一句话结论') ||
        modalText.includes('批量关闭标签页');
      const hasDisableOwnCtxBtn = Boolean(firstCard?.querySelector('[data-aw-cf-disable-own-ctx]'));

      // 2a. Ignore the item -> switch back to modes -> spine folds back to rounded vertical line!
      firstCard?.querySelector('[data-aw-cf-ignore]')?.click();
      await wait(140);
      const ignoredFoldCount = document.querySelectorAll('#aw-sm-cf-ignored-fold .aw-cf-ignored-row').length;
      document.querySelector('[data-aw-sm-tab="modes"]')?.click();
      await wait(420);
      const foldedBackAttr = document.getElementById('aw-sm-conflict-spine')?.getAttribute('data-expanded');
      const foldedBackWidth = Math.round(document.getElementById('aw-sm-conflict-spine')?.getBoundingClientRect().width || 0);

      // 2b. Restore all -> expand card -> click "停用本插件右键菜单" -> clears conflict & persists both switches OFF!
      document.getElementById('aw-sm-conflict-spine')?.click();
      await wait(80);
      document.getElementById('aw-sm-cf-restore-all')?.click();
      await wait(140);
      document.querySelector('.aw-cf-card [data-aw-cf-toggle]')?.click();
      await wait(140);
      document.querySelector('[data-aw-cf-disable-own-ctx]')?.click();
      await wait(220);
      const afterSelfYieldSettings = {
        tabContextMenuEnabled: savedSettings.tabContextMenuEnabled,
        rightPaneSelectionMenuEnabled: savedSettings.rightPaneSelectionMenuEnabled,
      };
      const afterSelfYieldCardCount = document.querySelectorAll('.aw-cf-card').length;

      return {
        calmCheck,
        calmTabOpened,
        gearHasConflict,
        noticeVisible,
        alertExpandedAttr: spineAlert?.getAttribute('data-expanded'),
        alertWidth,
        initiallyCollapsed,
        hasLiveBadge,
        expandedOpen,
        detailVisibleHeight,
        hasBoilerplate,
        hasDisableOwnCtxBtn,
        ignoredFoldCount,
        foldedBackAttr,
        foldedBackWidth,
        afterSelfYieldSettings,
        afterSelfYieldCardCount,
      };
    })()`);

    // Check narrow 390x844 overflow via CDP emulation
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await new Promise((r) => setTimeout(r, 120));
    const narrowCheck = await cdp.evalAsync(`(() => {
      const modal = document.querySelector('.aw-settings-modal');
      const head = document.querySelector('.aw-settings-head');
      return {
        docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        modalOverflow: modal ? modal.scrollWidth - modal.clientWidth : 0,
        headOverflow: head ? head.scrollWidth - head.clientWidth : 0,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.calmCheck.exists, true);
    assert.equal(res.calmCheck.outsideMainTabs, true);
    assert.equal(res.calmCheck.expandedAttr, '0');
    assert.ok(res.calmCheck.collapsedWidth <= 26, `Calm vertical spine should be compact (<=26px), got ${res.calmCheck.collapsedWidth}`);
    assert.ok(res.calmCheck.barWidth >= 4 && res.calmCheck.barWidth <= 8, `Expected rounded vertical bar ~5px, got ${res.calmCheck.barWidth}`);
    assert.equal(res.calmTabOpened, true);
    assert.equal(res.gearHasConflict, true);
    assert.equal(res.noticeVisible, true);
    assert.equal(res.alertExpandedAttr, '1');
    assert.ok(res.alertWidth >= 70, `Expanded spine tab should unfold cleanly (>=70px), got ${res.alertWidth}`);
    assert.equal(res.initiallyCollapsed, true);
    assert.equal(res.hasLiveBadge, true);
    assert.equal(res.expandedOpen, true);
    assert.ok(res.detailVisibleHeight >= 90, `Expanded detail drawer should reveal content, got ${res.detailVisibleHeight}`);
    assert.equal(res.hasBoilerplate, false, 'Conflict page must not show redundant boilerplate or invisible button names');
    assert.equal(res.hasDisableOwnCtxBtn, true, 'Right-click conflict card must offer 1-click self-yield button');
    assert.equal(res.ignoredFoldCount, 1);
    assert.equal(res.foldedBackAttr, '0');
    assert.ok(res.foldedBackWidth <= 26, `After ignoring all conflicts, spine should fold back (<=26px), got ${res.foldedBackWidth}`);
    assert.equal(res.afterSelfYieldSettings.tabContextMenuEnabled, false);
    assert.equal(res.afterSelfYieldSettings.rightPaneSelectionMenuEnabled, false);
    assert.equal(res.afterSelfYieldCardCount, 0);
    assert.ok(narrowCheck.docOverflow <= 1, `390px doc overflow: ${narrowCheck.docOverflow}`);
    assert.ok(narrowCheck.modalOverflow <= 1, `390px modal overflow: ${narrowCheck.modalOverflow}`);
    assert.ok(narrowCheck.headOverflow <= 1, `390px header overflow: ${narrowCheck.headOverflow}`);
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

test('Mode 1 Universal Ctrl+F E2E: searches folded AEP layers & every format with zero exceptions while yielding to left chat composer', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No local Chromium/Edge binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-ctrlf-e2e-'));
  const profileDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
  const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
  const entityActionsJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'entity_actions.js'), 'utf8');
  const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
  const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
  const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'ae_tree.js'), 'utf8');
  const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'settings_modal.js'), 'utf8');
  const docViewerJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'doc_viewer.js'), 'utf8');
  const mdJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'markdown_render.js'), 'utf8');
  const nativeJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'native', 'native_enhancer.js'), 'utf8');

  let browserProc = null;
  let ws = null;
  try {
    browserProc = spawn(
      exe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );
    const port = await waitForPortFile(profileDir, 15000);
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl) || targets[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });

    const res = await cdp.evalAsync(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const cid = '33333333-4444-5555-6666-777777777777';
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const leftChat = document.createElement('div');
      leftChat.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:100vh;';
      const composer = document.createElement('textarea');
      composer.setAttribute('data-testid', 'agent-input-box');
      composer.value = 'chat draft';
      leftChat.appendChild(composer);
      root.appendChild(leftChat);

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'tab-proj.aep',
              tabs: [
                { id: 'tab-proj.aep', content: { type: 'fileView', fileView: { fileUri: 'file:///C:/demo/proj.aep', cascadeId: cid } } },
              ],
            },
          },
        },
      };
      const reduxStore = { getState: () => storeState, subscribe: () => () => {}, dispatch: () => {} };
      const browserCtx = { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) };
      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx, router: { navigate: () => {} } }, child: null, sibling: null };

      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      aux.style.cssText = 'margin-left:380px;';
      const right = document.createElement('div');
      right.style.cssText = 'width:760px;height:780px;display:flex;flex-direction:column;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:760px;height:780px;display:flex;flex-direction:column;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars';
      tabBar.innerHTML = '<div class="agy-aux-tab" style="padding:4px 10px;display:inline-flex;">proj.aep</div>';
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;height:680px;position:relative;';
      contentWrap.innerHTML = '<div class="host-fallback">Unsupported binary</div>';
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.appendChild(right);
      root.appendChild(aux);

      const savedSettings = {
        theme: 'crystal',
        autoCheckUpdates: false,
        richDocAutoStrategy: 'always_plugin',
        ignoredConflictIds: [],
        mutedConflictToastIds: [],
      };
      const mockSession = { groups: [], activeGroupId: null, history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };
      const aepDocPayload = {
        ok: true,
        format: 'adobe',
        formatLabel: 'After Effects 工程',
        badge: 'AEP',
        path: 'C:\\\\demo\\\\proj.aep',
        title: 'proj.aep',
        ext: 'aep',
        autoRender: true,
        meta: { statsLabel: '1 个合成 · 2 图层 · 1 项效果' },
        outline: [{ id: 'aep-comps', title: '合成列表 (1)', level: 1 }],
        bodyHtml: '<article class="aw-adobe-doc"><section id="aep-comps"><h2>合成列表</h2><div class="aw-adobe-folds"><details class="aw-adobe-fold" id="fold-1"><summary>主时间线</summary><table><tbody><tr><td>1</td><td>SUB_25_主标题</td><td>文字</td></tr></tbody></table></details></div></section><section id="aep-fx"><span class="aw-adobe-effect-chip">ADBE Pro Levels2</span></section></article>',
        plainText: '主时间线 SUB_25_主标题 ADBE Pro Levels2',
      };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let reply = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          reply = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: savedSettings, session: mockSession, conflictReport: { ok: true, scannedAt: Date.now(), scannedCount: 0, items: [] } };
        } else if (req.action === 'renderDocument') {
          reply = aepDocPayload;
        } else if (req.action === 'getBacklinks') {
          reply = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          reply = { ok: true, activePath: req.path, current: { path: req.path, title: 'proj.aep', children: [] }, ancestors: [], categories: [] };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, reply), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: savedSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(nativeJs)});
      await wait(420);

      const overlayMounted = Boolean(document.querySelector('#aw-native-doc-overlay .aw-doc-viewer'));
      const foldInitiallyClosed = document.getElementById('fold-1')?.open === false;

      // 1. Focus inside left chat composer -> Ctrl+F must NOT open AnchorWheel find bar!
      composer.focus();
      composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
      await wait(80);
      const openedWhenChatFocused = !document.querySelector('#aw-native-doc-overlay .aw-doc-findbar')?.hidden;

      // 2. Click inside right-pane AEP preview -> Ctrl+F opens find bar & focuses input!
      const docArticle = document.querySelector('#aw-native-doc-overlay .aw-adobe-doc');
      composer.blur();
      docArticle.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true }));
      await wait(80);
      const findBar = document.querySelector('#aw-native-doc-overlay .aw-doc-findbar');
      const findInput = document.querySelector('#aw-native-doc-overlay .aw-doc-find-input');
      const openedWhenRightFocused = Boolean(findBar && !findBar.hidden);
      const inputFocused = document.activeElement === findInput;

      // 3. Search text inside closed <details> -> auto-expands <details> and highlights <mark>!
      findInput.value = 'SUB_25_主标题';
      findInput.dispatchEvent(new Event('input', { bubbles: true }));
      await wait(220);
      const foldAutoOpened = document.getElementById('fold-1')?.open === true;
      const hitCount = document.querySelectorAll('#aw-native-doc-overlay mark.aw-doc-hit').length;
      const currentHitText = document.querySelector('#aw-native-doc-overlay mark.aw-doc-hit[data-current="1"]')?.textContent || '';

      // 4. Press Escape -> closes find bar & removes highlights!
      findInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await wait(80);
      const closedOnEsc = Boolean(findBar && findBar.hidden);
      const hitsAfterEsc = document.querySelectorAll('#aw-native-doc-overlay mark.aw-doc-hit').length;

      // 5. Verify ZERO format exceptions in doc_viewer (pdf, media, model3d, font all expose find bar & openFind)!
      const formatChecks = {};
      for (const fmt of ['pdf', 'media', 'model3d', 'font']) {
        const tmpHost = document.createElement('div');
        document.body.appendChild(tmpHost);
        const inst = window.AnchorWheelDocViewer.mountDocumentViewer(tmpHost, {
          ok: true,
          format: fmt,
          badge: fmt.toUpperCase(),
          path: 'C:\\\\demo\\\\sample.' + fmt,
          title: 'sample.' + fmt,
          meta: { statsLabel: 'TEST_TOKEN_' + fmt },
          bodyHtml: '<p>BODY_' + fmt + '</p>',
          meshData: { vertices: [0,0,0,1,0,0,0,1,0], faces: [0,1,2], vertexCount: 3, faceCount: 1, bounds: { min:[0,0,0], max:[1,1,1] } },
          fontData: { familyName: 'Font_' + fmt, glyphCount: 100 },
        });
        const hasBtn = Boolean(tmpHost.querySelector('[data-aw-doc-act="find"]'));
        inst.openFind();
        const barVisible = Boolean(tmpHost.querySelector('.aw-doc-findbar') && !tmpHost.querySelector('.aw-doc-findbar').hidden);
        inst.destroy();
        tmpHost.remove();
        formatChecks[fmt] = { hasBtn, barVisible };
      }

      // 6. Verify fallback createOverlayFindController works on arbitrary overlay (e.g. encoding / image board)
      const encHost = document.createElement('div');
      encHost.innerHTML = '<pre>Fallback GBK Text Alpha</pre>';
      document.body.appendChild(encHost);
      const ovFind = window.AnchorWheelDocViewer.createOverlayFindController({
        document,
        getHostEl: () => encHost,
        getSearchRoot: () => encHost,
      });
      ovFind.open('Alpha');
      const ovHitText = encHost.querySelector('mark.aw-doc-hit[data-current="1"]')?.textContent || '';
      ovFind.destroy();
      encHost.remove();

      return {
        overlayMounted,
        foldInitiallyClosed,
        openedWhenChatFocused,
        openedWhenRightFocused,
        inputFocused,
        foldAutoOpened,
        hitCount,
        currentHitText,
        closedOnEsc,
        hitsAfterEsc,
        formatChecks,
        ovHitText,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.overlayMounted, true);
    assert.equal(res.foldInitiallyClosed, true);
    assert.equal(res.openedWhenChatFocused, false, 'Ctrl+F in left chat composer must NOT open AnchorWheel find bar');
    assert.equal(res.openedWhenRightFocused, true, 'Ctrl+F in right preview must open AnchorWheel find bar');
    assert.equal(res.inputFocused, true);
    assert.equal(res.foldAutoOpened, true, 'Searching text inside folded <details> must auto-expand it');
    assert.equal(res.hitCount, 1);
    assert.equal(res.currentHitText, 'SUB_25_主标题');
    assert.equal(res.closedOnEsc, true);
    assert.equal(res.hitsAfterEsc, 0);
    for (const fmt of ['pdf', 'media', 'model3d', 'font']) {
      assert.equal(res.formatChecks[fmt].hasBtn, true, `${fmt} must expose find button`);
      assert.equal(res.formatChecks[fmt].barVisible, true, `${fmt} must open find bar`);
    }
    assert.equal(res.ovHitText, 'Alpha');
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
