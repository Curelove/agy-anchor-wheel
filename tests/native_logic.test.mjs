import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

async function waitForPortFile(userDataDir, timeoutMs = 15000) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(portFile)) {
      let lines = [];
      try {
        lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      } catch {
        lines = [];
      }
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

test('Mode 1 native_enhancer: DOM container tracking, non-overwriting tab dispatch, middle-click wheel, and popover tab switching', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-native-test-'));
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

    // Mount Antigravity DOM + sidePanelV2 Redux mock inside page
    const editorJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/text_editor.js'), 'utf8');
    const setupResult = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '11111111-2222-3333-4444-555555555555';
      const mdUri = 'file:///c%3A/Users/demo/02_%E5%AE%A1%E6%A0%A1%E6%8A%A5%E5%91%8A.md';
      const doubleEncTargetUri = 'file:///c%3A/Users/demo/01_%25E5%2589%25A7%25E6%259C%25AC.md';

      window.__dispatchedActions = [];
      window.__nativeOverwriteCount = 0;

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + mdUri,
              tabs: [
                {
                  id: 'file__' + mdUri,
                  content: { type: 'fileView', fileView: { fileUri: mdUri, cascadeId: cid } },
                  isPreview: true,
                },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          window.__dispatchedActions.push(action);
          const pane = storeState.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanel/setSidePanelOpen') {
            if (!action.payload?.panelScope?.kind) {
              throw new TypeError("Cannot read properties of undefined (reading 'kind')");
            }
          } else if (action.type === 'sidePanelV2/promoteTab') {
            const tab = pane.tabs.find((t) => t.id === action.payload.tabId);
            if (tab) tab.isPreview = false;
          } else if (action.type === 'sidePanelV2/setContent') {
            const f = action.payload.content;
            const k = action.payload.tabId || ('file__' + f.fileView?.fileUri);
            if (!pane.tabs.some((t) => t.id === k)) {
              pane.tabs.push({ id: k, content: f });
            }
            if (!action.payload.background) pane.activeTabId = k;
          } else if (action.type === 'sidePanelV2/clearContent') {
            const { tabId, panelScope } = action.payload;
            const target = storeState.sidePanelV2.conversationPanes[panelScope.cascadeId];
            if (fixture.reject !== tabId) {
              target.tabs = target.tabs.filter(t => t.id !== tabId);
              if (target.activeTabId === tabId) target.activeTabId = target.tabs.at(-1).id;
            }
          } else if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload.tabId;
          }
          for (const fn of listeners) fn();
        },
      };

      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };
      window.__routerSearch = { project: 'demo-proj', tab: 'file__' + mdUri };
      const mockRouter = {
        navigate: (opts) => {
          if (typeof opts?.search === 'function') {
            window.__routerSearch = opts.search(window.__routerSearch);
          } else if (opts?.search && typeof opts.search === 'object') {
            window.__routerSearch = { ...opts.search };
          }
          return Promise.resolve();
        },
        buildLocation: () => ({}),
      };
      root.__reactContainer$test = {
        memoizedProps: { store: reduxStore, value: browserCtx, router: mockRouter },
        child: null,
        sibling: null,
      };

      // Mock chat prompt box on the left to test Tab input safety
      const chatBox = document.createElement('div');
      chatBox.setAttribute('data-testid', 'agent-input-box');
      const chatInput = document.createElement('input');
      chatInput.id = 'chat-input';
      chatInput.type = 'text';
      chatBox.appendChild(chatInput);
      root.appendChild(chatBox);

      // Mock Antigravity aux pane split DOM (wide enough > 80px for right pane check)
      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const left = document.createElement('div');
      const right = document.createElement('div');
      right.style.cssText = 'width:460px;height:700px;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:460px;height:700px;';

      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars shrink-0 flex items-center';
      const tabEl = document.createElement('div');
      tabEl.className = 'agy-aux-tab';
      tabEl.__reactFiber$test = { memoizedProps: { tab: storeState.sidePanelV2.conversationPanes[cid].tabs[0] } };
      tabBar.appendChild(tabEl);

      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      const crumb = document.createElement('div');
      crumb.setAttribute('data-uri', mdUri);
      crumb.textContent = '02_审校报告.md';
      const para = document.createElement('p');
      para.id = 'blank-para';
      para.textContent = '正文空白测试区域';
      const pill = document.createElement('button');
      pill.id = 'test-pill';
      pill.className = 'inline-pill';
      pill.setAttribute('data-uri', doubleEncTargetUri);
      pill.textContent = '01_剧本.md';
      pill.addEventListener('click', () => {
        window.__nativeOverwriteCount++;
      });

      contentWrap.append(crumb, para, pill);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.append(left, right);
      root.appendChild(aux);

      // Mock RPC backend in window
      const mockSession = {
        groups: [],
        activeGroupId: null,
        history: { entries: [], index: -1 },
        recentlyEvicted: [],
        lineage: { parentByKey: {} },
      };
      let mockSettings = {
        wheelTrigger: 'middle_or_badge',
        middleMode: 'bilateral_wheel',
        tabTriggerEnabled: true,
        tabMode: 'ae_tree',
        tabCustomHotkey: 'Tab',
        tabCloseOnSelect: false,
        childSourceScope: 'opened_and_outlinks',
        parentDirection: 'left',
        hoverPreviewEnabled: true,
        hoverPreviewDelayMs: 50,
        videoPreviewAnimated: true,
        wheelSectors: 8,
        autoAnchorSummaryMd: true,
        autoCheckUpdates: false,
      };
      const outlinks = [
        ...Array.from({ length: 5 }, (_, idx) => ({
          kind: 'markdown',
          label: 'shot_' + idx + '.png',
          rawTarget: './shot_' + idx + '.png',
          resolvedPath: 'C:\\\\Users\\\\demo\\\\shot_' + idx + '.png',
          exists: true,
          line: idx + 1,
          lineStart: idx + 1,
        })),
        ...Array.from({ length: 7 }, (_, idx) => ({
          kind: 'markdown',
          label: 'item_' + idx + '.md',
          rawTarget: './item_' + idx + '.md',
          resolvedPath: 'C:\\\\Users\\\\demo\\\\item_' + idx + '.md',
          exists: idx < 5,
          line: idx + 10,
          lineStart: idx + 10,
        })),
      ];
      const fixture = window.reportFixture = { enabled: false, session: mockSession, saves: [] };
      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        const replyDelay = req.action === 'getPreview' ? 35 : 0;
        setTimeout(() => {
          let res = { ok: true, session: mockSession };
          if (fixture.enabled && req.action === 'getNavContext') {
            const report = 'C:/Users/demo/report.md';
            const items = ['0.txt', 'pin.txt', 'unopened.txt'].map(title => ({
              title, path: 'C:/Users/demo/' + title, isOpenedTab: req.openTabs.some(t => t.path.endsWith(title)),
            }));
            const current = req.path.endsWith('report.md');
            res = { ok: true, activePath: req.path, current: { path: req.path, children: current ? items : [] },
              ancestors: current ? [] : [{ path: report, title: 'report.md', siblings: items }] };
          } else if (fixture.enabled && req.action === 'openForEdit') {
            res = { ok: true, path: req.path, text: '{}', syntaxKind: 'json' };
          } else if (fixture.enabled && req.action === 'saveEditedFile') {
            fixture.saves.push(req);
            fixture.finish = result => {
              fixture.finish = null;
              window.__agAnchorWheelResolve(req.id, result);
            };
            return;
          } else if (req.action === 'getBoot') {
            res = {
              ok: true,
              version: ${JSON.stringify(PLUGIN_VERSION)},
              repoUrl: 'https://github.com/Curelove/agy-anchor-wheel',
              releasesUrl: 'https://github.com/Curelove/agy-anchor-wheel/releases',
              compatibility: {
                testedAntigravityVersions: ['2.34.0'],
                testedRange: 'Antigravity 2.34.x',
                localAntigravity: { installedVersion: '2.34.0', compatLevel: 'verified' },
              },
              updateInfo: {
                ok: true,
                currentVersion: ${JSON.stringify(PLUGIN_VERSION)},
                latestVersion: ${JSON.stringify(PLUGIN_VERSION)},
                updateAvailable: false,
                releaseUrl: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v' + ${JSON.stringify(PLUGIN_VERSION)},
                publishedAt: '2026-11-24T03:00:00Z',
              },
              settings: mockSettings,
              session: mockSession,
            };
          } else if (req.action === 'checkUpdate') {
            res = {
              ok: true,
              currentVersion: ${JSON.stringify(PLUGIN_VERSION)},
              latestVersion: '0.7.0',
              updateAvailable: true,
              targetAntigravity: '2.34.x',
              releaseUrl: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v0.7.0',
              publishedAt: '2026-11-24T04:00:00Z',
              bodySnippet: 'Mock update available',
            };
          } else if (req.action === 'updateSettings') {
            mockSettings = { ...mockSettings, ...(req.settings || {}) };
            res = { ok: true, settings: mockSettings };
          } else if (req.action === 'getBacklinks') {
            res = { ok: true, path: req.path, title: '02_审校报告.md', backlinks: [], outlinks };
          } else if (req.action === 'getNavContext') {
            const p = String(req.path || '');
            const isShot = p.endsWith('.png');
            const children = isShot
              ? []
              : outlinks.filter((o) => o.exists).map((o, idx) => ({
                  path: o.resolvedPath,
                  key: o.resolvedPath.toLowerCase(),
                  title: o.label,
                  ext: o.label.split('.').pop(),
                  isOpenedTab: idx === 0,
                  categoryId: o.label.endsWith('.png') ? 'image' : 'doc',
                  categoryLabel: o.label.endsWith('.png') ? '图片' : '文档',
                }));
            const filtered = req.scope === 'opened_only' ? children.filter((c) => c.isOpenedTab) : children;
            res = {
              ok: true,
              activePath: p,
              childSourceScope: req.scope || mockSettings.childSourceScope,
              parentDirection: mockSettings.parentDirection,
              current: { path: p, key: p.toLowerCase(), title: p.split('\\\\').pop(), children: filtered },
              ancestors: [
                {
                  path: 'C:\\\\Users\\\\demo\\\\00_母页.md',
                  key: 'c:\\\\users\\\\demo\\\\00_母页.md',
                  title: '00_母页.md',
                  siblings: [{ path: 'C:\\\\Users\\\\demo\\\\sibling_a.md', title: 'sibling_a.md', isOpenedTab: true }],
                },
              ],
              parent: { path: 'C:\\\\Users\\\\demo\\\\00_母页.md', title: '00_母页.md' },
              categories: [
                { id: 'image', label: '图片', items: filtered.filter((x) => x.categoryId === 'image') },
                { id: 'video', label: '视频', items: [] },
                { id: 'doc', label: '文档', items: filtered.filter((x) => x.categoryId === 'doc') },
                { id: 'other', label: '其他', items: [] },
              ],
              totalCurrentChildren: filtered.length,
            };
          } else if (req.action === 'getPreview') {
            res = {
              ok: true,
              kind: 'text',
              path: req.path,
              title: String(req.path || '').split('\\\\').pop(),
              ext: 'md',
              snippetText: '# Preview Line 1\\nFast head snippet ready.',
              truncated: true,
            };
          } else if (req.action === 'sessionOp') {
            let targetEntry = null;
            if (req.op === 'pinAnchor') {
              const g = { id: 'grp-1', anchorPath: req.path, anchorTitle: req.title, children: [] };
              mockSession.groups = [g];
              mockSession.activeGroupId = g.id;
            } else if (req.op === 'adoptChild') {
              const g = mockSession.groups.find((x) => x.id === req.groupId);
              if (g && !g.children.some((c) => c.path === req.childPath)) {
                g.children.push({ path: req.childPath, title: req.childTitle, locked: false, lastAccessedAt: Date.now() });
              }
            } else if (req.op === 'history') {
              const ha = req.historyAction;
              if (ha === 'push' && req.entry?.path) {
                const h = mockSession.history;
                const cur = h.index >= 0 ? h.entries[h.index] : null;
                if (!cur || cur.path.toLowerCase() !== req.entry.path.toLowerCase()) {
                  h.entries = (h.index >= 0 ? h.entries.slice(0, h.index + 1) : []).concat([req.entry]);
                  h.index = h.entries.length - 1;
                }
              } else if (ha === 'back' || ha === 'forward') {
                const h = mockSession.history;
                const next = h.index + (ha === 'back' ? -1 : 1);
                if (next >= 0 && next < h.entries.length) {
                  h.index = next;
                  targetEntry = h.entries[next];
                }
              }
            }
            res = { ok: true, session: mockSession, evicted: [], targetEntry };
          }
          window.__agAnchorWheelResolve?.(req.id, res);
        }, replyDelay);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(editorJs)});
      eval(${JSON.stringify(nativeJs)});

      const deadline = Date.now() + 800;
      while (Date.now() < deadline) {
        const d = window.__agAnchorWheel?.getDebugState?.();
        if (d && d.outlinkCount > 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }
      return {
        debug: window.__agAnchorWheel.getDebugState(),
        storeState,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(setupResult.debug.version, PLUGIN_VERSION);
    assert.equal(setupResult.debug.hasContentContainer, true);
    assert.equal(setupResult.debug.contentContainerIndex, 2);
    assert.equal(setupResult.debug.outlinkCount, 12);

    // Test Popover: clicking 出链 12 defaults to outlinks tab, filter renders, switching tabs does NOT close!
    const popResult = await cdp.evalAsync(`(async () => {
      const linksBtn = document.querySelector('#aw-companion-strip [data-aw-role="links-btn"]');
      linksBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      const pop1 = document.querySelector('.aw-popover');
      const outActive1 = pop1?.querySelector('[data-aw-ltab="outlinks"]')?.getAttribute('data-active');
      const hasFilter = !pop1?.querySelector('.aw-popover-filter')?.hidden;
      const rowsBefore = pop1?.querySelectorAll('.aw-link-row')?.length || 0;

      // Switch to backlinks tab
      pop1?.querySelector('[data-aw-ltab="backlinks"]')?.click();
      await new Promise((r) => setTimeout(r, 20));
      const popStillOpenAfterSwitch = Boolean(document.querySelector('.aw-popover'));
      const backActive = document.querySelector('.aw-popover [data-aw-ltab="backlinks"]')?.getAttribute('data-active');

      // Switch back to outlinks tab
      document.querySelector('.aw-popover [data-aw-ltab="outlinks"]')?.click();
      await new Promise((r) => setTimeout(r, 20));
      const popStillOpen2 = Boolean(document.querySelector('.aw-popover'));
      const outActive2 = document.querySelector('.aw-popover [data-aw-ltab="outlinks"]')?.getAttribute('data-active');

      // Click outside to close popover cleanly
      document.body.click();
      await new Promise((r) => setTimeout(r, 20));
      const closedAfterOutside = !document.querySelector('.aw-popover');

      return { outActive1, hasFilter, rowsBefore, popStillOpenAfterSwitch, backActive, popStillOpen2, outActive2, closedAfterOutside };
    })()`);

    assert.equal(popResult.outActive1, '1');
    assert.equal(popResult.hasFilter, true);
    assert.equal(popResult.rowsBefore, 12);
    assert.equal(popResult.popStillOpenAfterSwitch, true);
    assert.equal(popResult.backActive, '1');
    assert.equal(popResult.popStillOpen2, true);
    assert.equal(popResult.outActive2, '1');
    assert.equal(popResult.closedAfterOutside, true);

    // Test Middle Mouse Hold -> Bilateral Wheel (zero unreachable bottom buttons!), cancel on outside release
    const wheelResult = await cdp.evalAsync(`(async () => {
      const para = document.getElementById('blank-para');
      const mdEv = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1, clientX: 260, clientY: 260 });
      para.dispatchEvent(mdEv);

      const pdEv = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 1, clientX: 260, clientY: 260 });
      para.dispatchEvent(pdEv);
      await new Promise((r) => setTimeout(r, 150));

      const biOpenHold = Boolean(document.querySelector('.aw-bi-stage'));
      const toolbarBtnsInHold = document.querySelectorAll('.aw-wheel-toolbar').length;

      // Move outside wheel to cancel and release middle button
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 12, clientY: 12 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 1, clientX: 12, clientY: 12 }));
      await new Promise((r) => setTimeout(r, 30));
      const closedOnOutsideRelease = !document.querySelector('.aw-bi-stage');

      // Stuck preview regression test: open hold wheel, hover category -> rail, glide across multiple items quickly,
      // then release outside BEFORE async getPreview finishes, verifying ZERO orphaned .aw-preview-card remain!
      para.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 1, clientX: 260, clientY: 260 }));
      await new Promise((r) => setTimeout(r, 150));
      document.querySelectorAll('.aw-bi-cat-arc:not([data-empty="1"])')[0]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      document.querySelector('.aw-bi-more-pill')?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));

      const railPills = Array.from(document.querySelectorAll('.aw-bi-rail-item'));
      let maxConcurrentPreviews = 0;
      railPills[0]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 110)); // first preview card mounted & resolved
      maxConcurrentPreviews = Math.max(maxConcurrentPreviews, document.querySelectorAll('.aw-preview-card').length);

      railPills[1]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 75)); // second preview loading
      maxConcurrentPreviews = Math.max(maxConcurrentPreviews, document.querySelectorAll('.aw-preview-card').length);

      railPills[2]?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60)); // third preview in-flight async fetch!
      maxConcurrentPreviews = Math.max(maxConcurrentPreviews, document.querySelectorAll('.aw-preview-card').length);

      // Release outside while in-flight
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 1, clientX: 10, clientY: 10 }));
      const stuckImmediate = document.querySelectorAll('.aw-preview-card').length;
      await new Promise((r) => setTimeout(r, 140)); // wait past async resolve + poll windows
      const stuckAfterAsync = document.querySelectorAll('.aw-preview-card').length;

      // Re-open hold wheel, hover over parent left arc, and release to open parent!
      para.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 1, clientX: 260, clientY: 260 }));
      await new Promise((r) => setTimeout(r, 150));
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 170, clientY: 260 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 1, clientX: 170, clientY: 260 }));
      await new Promise((r) => setTimeout(r, 90));

      const cid = '11111111-2222-3333-4444-555555555555';
      const pane = root.__reactContainer$test.memoizedProps.store.getState().sidePanelV2.conversationPanes[cid];
      const openedParent = pane.tabs.some((t) => String(t.content?.fileView?.fileUri || '').includes('%E6%AF%8D%E9%A1%B5'));
      // Switch back to report for remaining tests
      root.__reactContainer$test.memoizedProps.store.dispatch({
        type: 'sidePanelV2/setActiveTab',
        payload: { panelScope: { kind: 'cascadeId', cascadeId: cid }, treeId: { kind: 'cascadeId', cascadeId: cid }, tabId: pane.tabs[0].id },
      });
      await new Promise((r) => setTimeout(r, 120));

      return {
        mousedownPrevented: mdEv.defaultPrevented,
        biOpenHold,
        toolbarBtnsInHold,
        closedOnOutsideRelease,
        maxConcurrentPreviews,
        stuckImmediate,
        stuckAfterAsync,
        openedParent,
      };
    })()`);

    assert.equal(wheelResult.mousedownPrevented, true);
    assert.equal(wheelResult.biOpenHold, true);
    assert.equal(wheelResult.toolbarBtnsInHold, 0);
    assert.equal(wheelResult.closedOnOutsideRelease, true);
    assert.ok(wheelResult.maxConcurrentPreviews <= 1);
    assert.equal(wheelResult.stuckImmediate, 0);
    assert.equal(wheelResult.stuckAfterAsync, 0);
    assert.equal(wheelResult.openedParent, true);

    // Test Tab key override: ignored in chat input, intercepted in right pane to toggle AE Tree + stack expand + preview + persistent click
    const treeResult = await cdp.evalAsync(`(async () => {
      const chatInput = document.getElementById('chat-input');
      chatInput.focus();
      const inputTabEv = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      chatInput.dispatchEvent(inputTabEv);
      await new Promise((r) => setTimeout(r, 30));
      const openedInInput = Boolean(document.querySelector('.aw-tree-panel'));

      chatInput.blur();
      document.body.focus();
      const docTabEv = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      window.dispatchEvent(docTabEv);
      await new Promise((r) => setTimeout(r, 100));

      const treeOpen = Boolean(document.querySelector('.aw-tree-panel'));
      const parentRows = document.querySelectorAll('.aw-tree-node').length;
      const childrenBeforeExpand = document.querySelectorAll('.aw-tree-row[data-current="1"] .aw-tree-child').length;
      const stackBtn = document.querySelector('.aw-tree-stack-corner');
      stackBtn?.click();
      await new Promise((r) => setTimeout(r, 30));
      const childrenAfterExpand = document.querySelectorAll('.aw-tree-row[data-current="1"] .aw-tree-child').length;

      // Hover first child for > 50ms mock preview delay to verify preview card renders, then click scope toggle to trigger renderPanel
      const firstChild = document.querySelector('.aw-tree-row[data-current="1"] .aw-tree-child');
      firstChild?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
      const previewShown = Boolean(document.querySelector('.aw-preview-card'));

      // Toggle scope to 仅已开 (rebuilds panel -> preview card MUST be hidden immediately!)
      document.querySelector('[data-aw-tree-scope="opened_only"]')?.click();
      const previewAfterRebuild = document.querySelectorAll('.aw-preview-card').length;
      await new Promise((r) => setTimeout(r, 60));
      const countOpenedOnly = document.querySelectorAll('.aw-tree-row[data-current="1"] .aw-tree-child').length;
      document.querySelector('[data-aw-tree-scope="opened_and_outlinks"]')?.click();
      await new Promise((r) => setTimeout(r, 60));

      // Press Tab again to toggle AE Tree OFF
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 30));
      const treeClosedOnSecondTab = !document.querySelector('.aw-tree-panel');

      return {
        inputTabPrevented: inputTabEv.defaultPrevented,
        openedInInput,
        docTabPrevented: docTabEv.defaultPrevented,
        treeOpen,
        parentRows,
        childrenBeforeExpand,
        childrenAfterExpand,
        previewShown,
        previewAfterRebuild,
        countOpenedOnly,
        treeClosedOnSecondTab,
      };
    })()`);

    assert.equal(treeResult.inputTabPrevented, false);
    assert.equal(treeResult.openedInInput, false);
    assert.equal(treeResult.docTabPrevented, true);
    assert.equal(treeResult.treeOpen, true);
    assert.equal(treeResult.parentRows, 2);
    assert.equal(treeResult.childrenBeforeExpand, 3);
    assert.ok(treeResult.childrenAfterExpand > 3);
    assert.equal(treeResult.previewShown, true);
    assert.equal(treeResult.previewAfterRebuild, 0);
    assert.equal(treeResult.countOpenedOnly, 1);
    assert.equal(treeResult.treeClosedOnSecondTab, true);

    // Test Settings & Reactive Visual Guide Modal (strict single-active card, click switch, live parameter linkage, clipPath)
    const settingsResult = await cdp.evalAsync(`(async () => {
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const guideSvgs = document.querySelectorAll('.aw-settings-modal .aw-guide-svg').length;
      const clipPathCount = document.querySelectorAll('.aw-settings-modal clipPath').length;
      const activeBefore = document.querySelectorAll('.aw-guide-card[data-card-state="active"]').length;
      const dimmedBefore = document.querySelectorAll('.aw-guide-card[data-card-state="dimmed"]').length;
      const activeKeyBefore = document.querySelector('.aw-guide-card[data-card-state="active"]')?.getAttribute('data-aw-guide-card');

      // Live parameter linkage: change parentDirection to 'right' and wheelSectors later
      const pDirSel = document.getElementById('aw-sm-pdir');
      pDirSel.value = 'right';
      pDirSel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 20));
      const liveSvgRightText = document.querySelector('[data-aw-guide-card="bilateral_wheel"] .aw-guide-svg')?.textContent || '';

      // Click second guide card (ae_tree) directly -> switches focus channel & makes ae_tree ONLY active card!
      document.querySelector('[data-aw-guide-card="ae_tree"]')?.click();
      await new Promise((r) => setTimeout(r, 20));
      const activeAfterClick = document.querySelectorAll('.aw-guide-card[data-card-state="active"]').length;
      const activeKeyAfterClick = document.querySelector('.aw-guide-card[data-card-state="active"]')?.getAttribute('data-aw-guide-card');

      // Record hotkey Alt+Q via keycap recorder -> live SVG keycap updates immediately!
      const hkRecBtn = document.getElementById('aw-sm-hotkey-rec');
      hkRecBtn.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
      const treeSvgText = document.querySelector('[data-aw-guide-card="ae_tree"] .aw-guide-svg')?.textContent || '';

      // Restore defaults before saving
      pDirSel.value = 'left';
      pDirSel.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('aw-sm-hotkey-reset')?.click();

      document.querySelector('[data-aw-sm-tab="categories"]')?.click();
      await new Promise((r) => setTimeout(r, 30));
      const lockedOtherVisible = Boolean(document.querySelector('.aw-rule-locked'));

      // Verify adding & deleting categories updates the live SVG wheel beyond 4 default rules AND preserves scroll
      const getCatSvgText = () => document.querySelector('#aw-sm-cat-live-preview [data-aw-mini-col="bilateral"] .aw-guide-svg')?.textContent || '';
      const catSvgBeforeAdd = getCatSvgText();
      const bodyEl = document.querySelector('.aw-settings-body');
      if (bodyEl) bodyEl.scrollTop = 40;
      const addBtn = document.querySelector('#aw-sm-add-rule');
      addBtn?.click(); // 5 custom + 其他 = 6
      addBtn?.click(); // 6 custom + 其他 = 7
      addBtn?.click(); // 7 custom + 其他 = 8
      addBtn?.click(); // 8 custom + 其他 = 9
      await new Promise((r) => setTimeout(r, 30));
      const catSvgAfterAdd = getCatSvgText();
      const ruleRowCountAfterAdd = document.querySelectorAll('.aw-rule-row[data-aw-rule-idx]').length;

      // Edit first rule's label & extension -> live SVG reflects both immediately
      const firstLabel = document.querySelector('.aw-sm-rule-label');
      const firstExt = document.querySelector('.aw-sm-rule-exts');
      if (firstLabel) { firstLabel.value = '立绘'; firstLabel.dispatchEvent(new Event('input', { bubbles: true })); }
      if (firstExt) { firstExt.value = 'psd, png'; firstExt.dispatchEvent(new Event('input', { bubbles: true })); }
      await new Promise((r) => setTimeout(r, 20));
      const catSvgAfterEdit = getCatSvgText();

      // Delete added rules back down to 4 default rules cleanly
      for (let k = 0; k < 4; k++) {
        const dels = document.querySelectorAll('.aw-sm-del-rule');
        dels[dels.length - 1]?.click();
      }
      if (firstLabel) { firstLabel.value = '图片'; firstLabel.dispatchEvent(new Event('input', { bubbles: true })); }
      if (firstExt) { firstExt.value = 'png, jpg, webp, svg'; firstExt.dispatchEvent(new Event('input', { bubbles: true })); }
      await new Promise((r) => setTimeout(r, 20));
      const catSvgAfterDel = getCatSvgText();

      // Test Markdown inline code protection (& not double-escaped, * not broken by italic regex)
      const mdRendered = window.AnchorWheelMarkdown.renderMarkdown('See \`a&b*c*.py\` and *italic*');
      const mdSafeAmp = mdRendered.includes('data-aw-link="a&amp;b*c*.py"') && !mdRendered.includes('&amp;amp;');
      const mdSafeStar = !mdRendered.includes('<em>c</em>') && mdRendered.includes('<em>italic</em>');

      document.querySelector('[data-aw-sm-tab="storage"]')?.click();
      await new Promise((r) => setTimeout(r, 30));
      const hasCompatGrid = Boolean(document.querySelector('.aw-compat-grid'));
      document.querySelector('#aw-sm-check-update')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const updateBoxText = document.querySelector('#aw-sm-update-box')?.textContent || '';

      document.querySelector('#aw-sm-save')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const closedAfterSave = !document.querySelector('.aw-settings-modal');
      return {
        guideSvgs,
        clipPathCount,
        activeBefore,
        dimmedBefore,
        activeKeyBefore,
        liveHasRightDir: liveSvgRightText.includes('母页在右'),
        activeAfterClick,
        activeKeyAfterClick,
        treeSvgHasAltQ: treeSvgText.includes('Alt+Q'),
        lockedOtherVisible,
        catHas5Before: catSvgBeforeAdd.includes('共 5 分类扇区'),
        ruleRowCountAfterAdd,
        catHas9After: catSvgAfterAdd.includes('共 9 分类扇区'),
        catReflectsEdit: catSvgAfterEdit.includes('立绘') && catSvgAfterEdit.includes('.psd'),
        catHas5AfterDel: catSvgAfterDel.includes('共 5 分类扇区'),
        mdSafeAmp,
        mdSafeStar,
        hasCompatGrid,
        updateBoxFoundNew: updateBoxText.includes('0.7.0'),
        closedAfterSave,
      };
    })()`);
    assert.equal(settingsResult.guideSvgs, 3);
    assert.ok(settingsResult.clipPathCount >= 1);
    assert.equal(settingsResult.activeBefore, 1);
    assert.equal(settingsResult.dimmedBefore, 2);
    assert.equal(settingsResult.activeKeyBefore, 'bilateral_wheel');
    assert.equal(settingsResult.liveHasRightDir, true);
    assert.equal(settingsResult.activeAfterClick, 1);
    assert.equal(settingsResult.activeKeyAfterClick, 'ae_tree');
    assert.equal(settingsResult.treeSvgHasAltQ, true);
    assert.equal(settingsResult.lockedOtherVisible, true);
    assert.equal(settingsResult.catHas5Before, true);
    assert.equal(settingsResult.ruleRowCountAfterAdd, 8);
    assert.equal(settingsResult.catHas9After, true);
    assert.equal(settingsResult.catReflectsEdit, true);
    assert.equal(settingsResult.catHas5AfterDel, true);
    assert.equal(settingsResult.mdSafeAmp, true);
    assert.equal(settingsResult.mdSafeStar, true);
    assert.equal(settingsResult.hasCompatGrid, true);
    assert.equal(settingsResult.updateBoxFoundNew, true);
    assert.equal(settingsResult.closedAfterSave, true);

    // Test non-overwriting inline-pill click + double-encoded Chinese URI cleanup + breadcrumb isolation
    const linkResult = await cdp.evalAsync(`(async () => {
      // Ensure breadcrumb div[data-uri] is NOT intercepted
      const crumb = document.querySelector('[data-uri]');
      const crumbEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      crumb.dispatchEvent(crumbEv);

      // Click actual inline-pill with double-encoded Chinese URI
      const pill = document.getElementById('test-pill');
      const pillEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      pill.dispatchEvent(pillEv);
      await new Promise((r) => setTimeout(r, 80));

      const cid = '11111111-2222-3333-4444-555555555555';
      const pane = root.__reactContainer$test.memoizedProps.store.getState().sidePanelV2.conversationPanes[cid];
      const childTabIdAfterClick = pane.activeTabId;
      const routerTabAfterClick = window.__routerSearch?.tab;

      // Test History Back button returns to orig MD tab, and Forward returns to child tab!
      const trayBtns = document.querySelectorAll('#aw-companion-strip .aw-tray-btn');
      const backEnabled = !trayBtns[0].disabled;
      trayBtns[0].click();
      await new Promise((r) => setTimeout(r, 80));
      const activeAfterBack = pane.activeTabId;
      const fwdEnabled = !document.querySelectorAll('#aw-companion-strip .aw-tray-btn')[1].disabled;
      document.querySelectorAll('#aw-companion-strip .aw-tray-btn')[1].click();
      await new Promise((r) => setTimeout(r, 80));
      const activeAfterFwd = pane.activeTabId;

      return {
        crumbPrevented: crumbEv.defaultPrevented,
        pillPrevented: pillEv.defaultPrevented,
        nativeOverwriteCount: window.__nativeOverwriteCount,
        dispatchedTypes: window.__dispatchedActions.map((a) => a.type),
        tabCount: pane.tabs.length,
        tabUris: pane.tabs.map((t) => t.content?.fileView?.fileUri),
        activeTabId: childTabIdAfterClick,
        routerTab: routerTabAfterClick,
        backEnabled,
        activeAfterBack,
        fwdEnabled,
        activeAfterFwd,
      };
    })()`);

    assert.equal(linkResult.crumbPrevented, false);
    assert.equal(linkResult.pillPrevented, true);
    assert.equal(linkResult.nativeOverwriteCount, 0);
    assert.ok(linkResult.dispatchedTypes.includes('sidePanelV2/promoteTab'));
    assert.ok(linkResult.dispatchedTypes.includes('sidePanelV2/setContent'));
      assert.equal(linkResult.tabCount, 3);
      assert.ok(linkResult.tabUris.some((u) => String(u).includes('%E5%89%A7%E6%9C%AC.md')));
      assert.ok(!linkResult.tabUris.some((u) => String(u).includes('%25')));
    assert.equal(linkResult.routerTab, linkResult.activeTabId);
    assert.ok(!String(linkResult.routerTab || '').includes('%25'));
    assert.equal(linkResult.backEnabled, true);
    assert.ok(linkResult.activeAfterBack.includes('02_%E5%AE%A1%E6%A0%A1%E6%8A%A5%E5%91%8A.md'));
    assert.equal(linkResult.fwdEnabled, true);
    assert.equal(linkResult.activeAfterFwd, linkResult.activeTabId);

    await t.test('报告行只关闭 9 个直属标签，保护编辑器、复用和跨会话标签', async () => {
      const result = await cdp.evalAsync('(' + (async function reportScenario() {
        const { store, value } = document.getElementById('root').__reactContainer$test.memoizedProps;
        const scope = value.getTargetTreeId();
        const panes = store.getState().sidePanelV2.conversationPanes;
        const pane = panes[scope.cascadeId];
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const until = async (fn, name) => {
          for (let i = 0; i < 120; i++) {
            const found = fn();
            if (found) return found;
            await wait(20);
          }
          throw Error('Timeout: ' + name + ' / ' + document.querySelector('#aw-native-toast')?.textContent);
        };
        const uri = name => 'file:///c%3A/Users/demo/' + name;
        const add = name => pane.tabs.push({ id: name, content: { type: 'fileView', fileView: { fileUri: uri(name) } } });
        const activate = async tabId => {
          store.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { panelScope: scope, tabId } });
          await wait(180);
        };
        const tab = name => pane.tabs.find(t => t.content.fileView.fileUri.endsWith('/' + name));
        const open = async name => {
          const pill = document.querySelector('#test-pill');
          pill.dataset.uri = uri(name);
          pill.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
          await until(() => tab(name), name);
          await wait(25);
        };
        const q = sel => document.querySelector(sel);
        const button = () => [...document.querySelectorAll('.aw-tree-row')].find(
          row => row.querySelector('.aw-tree-node').title.endsWith('report.md')
        )?.querySelector('.aw-tree-close-children');
        const click = () => {
          const btn = button();
          btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
          btn.click();
          return q('#aw-native-toast').textContent;
        };
        const fixture = window.reportFixture;
        fixture.enabled = true;
        window.__agAnchorWheel.onBackendSync({ settings: { tabMode: 'ae_tree', autoAnchorSummaryMd: true, foldChildTabsInNativeBar: true } });
        add('report.md');
        add('unrelated.txt');
        add('pre.txt');
        await activate('report.md');
        for (let i = 0; i < 9; i++) await open(i + '.txt');
        await open('pin.txt');
        tab('pin.txt').isPinned = true;
        await open('pre.txt');
        await open('draft.json');
        const ids = pane.tabs.map(t => t.id);
        const folded = document.createElement('div');
        folded.className = 'agy-aux-tab';
        folded.__reactFiber$test = { memoizedProps: { tab: tab('0.txt') } };
        q('.agy-aux-tab').parentNode.appendChild(folded);
        await activate(tab('draft.json').id);
        await open('grand.txt');
        const hidden = folded.getAttribute('data-aw-hidden-tab');
        panes.other = structuredClone(pane);
        const other = JSON.stringify(panes.other);
        q('[data-aw-role="edit-btn"]').click();
        const ta = await until(() => q('#aw-ed-ta'), 'editor');
        const input = text => {
          ta.value = text;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
        };
        input('{"draft":');
        ta.focus();
        q('[data-aw-role="tree-btn"]').click();
        await until(button, 'report row');
        const draftId = tab('draft.json').id;
        const intact = () => ta.isConnected && ta === q('#aw-ed-ta') && document.activeElement === ta &&
          pane.activeTabId === draftId;
        const attempts = () => window.__dispatchedActions.filter(a => a.type === 'sidePanelV2/clearContent');
        const original = value.getTargetTreeId;
        value.getTargetTreeId = () => ({ kind: 'cascadeId', cascadeId: 'other' });
        click();
        const stale = attempts().length;
        value.getTargetTreeId = original;
        const history = JSON.stringify(fixture.session);
        const first = click();
        const removed = ids.filter(id => !pane.tabs.some(t => t.id === id));
        await wait(220);
        const paused = intact() && ta.value === '{"draft":' && fixture.saves.length === 0;
        const unchanged = JSON.stringify(fixture.session) === history;
        const repeat = click();
        const records = attempts().map(a => a.payload);
        const markers = [...document.querySelectorAll('.aw-tree-row:first-child .aw-tree-child')].map(el => el.dataset.opened || '0');
        const protectedStates = [];
        const check = async state => {
          await until(() => q('#aw-ed-status').dataset.state === state, state);
          const before = ta.value;
          const count = fixture.saves.length;
          click();
          protectedStates.push(intact() && before === ta.value && count === fixture.saves.length);
        };
        input('{"draft":1}');
        await check('dirty');
        await check('saving');
        await until(() => fixture.finish, 'save RPC');
        fixture.finish({ ok: false, conflict: true });
        await check('conflict');
        input('{"draft":2}');
        await check('saving');
        await until(() => fixture.finish, 'retry RPC');
        fixture.finish({ ok: false, error: 'test write failure' });
        await check('error');
        const saves = fixture.saves.slice();
        input('{"draft":3}');
        await until(() => q('#aw-ed-status').dataset.state === 'saving', 'retry');
        await until(() => fixture.finish, 'clean RPC');
        fixture.finish({ ok: true });
        await until(() => q('#aw-ed-status').dataset.state === 'saved', 'clean');
        fixture.reject = draftId;
        const refused = click();
        const kept = intact();
        fixture.reject = null;
        const clean = click();
        await wait(200);
        const active = pane.activeTabId;
        const router = window.__routerSearch.tab;
        await open('shared.txt');
        await open('unknown.txt');
        await open('locked.txt');
        await open('recycled.txt');
        tab('unknown.txt').editorState = 'unknown';
        tab('locked.txt').locked = true;
        const recycled = tab('recycled.txt');
        pane.tabs[pane.tabs.indexOf(recycled)] = structuredClone(recycled);
        add('other.md');
        await activate('other.md');
        await open('shared.txt');
        await until(button, 'ancestor after report switch');
        const prior = attempts().length;
        const shared = click();
        const sharedSafe = prior === attempts().length && pane.activeTabId === 'other.md';
        return { active, router, shared, sharedSafe, hidden, stale, first, removed, paused, unchanged, repeat, markers, records, protectedStates,
          saves, refused, kept, clean,
          otherSafe: other === JSON.stringify(panes.other), grand: Boolean(tab('grand.txt')) };
      }).toString() + ')()');
      assert.equal(result.hidden, '1');
      assert.equal(result.stale, 0);
      assert.equal(result.first, '已关闭 9 个，保留 3 个');
      assert.deepEqual(result.removed.map(id => id.split('/').pop()), Array.from({ length: 9 }, (_, i) => i + '.txt'));
      assert.equal(result.records.length, 9);
      assert.ok(result.records.every(p => p.recordClosed && result.removed.includes(p.tabId)));
      assert.equal(result.repeat, '已关闭 0 个，保留 3 个');
      assert.deepEqual(result.markers, ['0', '1', '0']);
      assert.ok(result.paused && result.unchanged && result.otherSafe && result.grand);
      assert.deepEqual(result.protectedStates, [true, true, true, true, true]);
      assert.equal(result.saves.length, 2);
      assert.ok(result.saves.every(s => !s.forceSave && !s.forceOverwrite));
      assert.equal(result.refused, '已关闭 0 个，保留 3 个');
      assert.ok(result.kept);
      assert.equal(result.clean, '已关闭 1 个，保留 2 个');
      assert.equal(result.active, 'report.md');
      assert.equal(result.router, result.active);
      assert.ok(result.sharedSafe);
      assert.equal(result.shared, '已关闭 0 个，保留 5 个');
      assert.deepEqual(cdp.errors, []);
    });

  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: directoryView in-place transition, YYc file-row non-overwriting click, hold-middle wheel on file row, and parent folder return', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-dir-native-test-'));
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

    const res = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '22222222-3333-4444-5555-666666666666';
      const dirUri = 'file:///c%3A/Users/demo/omni_raw';
      const dirPath = 'c:\\\\Users\\\\demo\\\\omni_raw';
      const file1Uri = 'file:///c%3A/Users/demo/omni_raw/01_shot.png';
      const file1Path = 'c:\\\\Users\\\\demo\\\\omni_raw\\\\01_shot.png';
      const file2Path = 'c:\\\\Users\\\\demo\\\\omni_raw\\\\02_shot.png';
      const file3Path = 'c:\\\\Users\\\\demo\\\\omni_raw\\\\03_notes.md';
      const subDirUri = 'file:///c%3A/Users/demo/omni_raw/nested_sub';

      window.__fileRowNativeClicks = 0;
      window.__subDirNativeClicks = 0;

      // Start as fileView with same tabId, then transition in-place to directoryView (exact real AGY flow!)
      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + dirUri,
              tabs: [
                {
                  id: 'file__' + dirUri,
                  content: { type: 'fileView', fileView: { fileUri: dirUri, cascadeId: cid } },
                  isPreview: true,
                },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          const pane = storeState.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/promoteTab') {
            const tab = pane.tabs.find((t) => t.id === action.payload.tabId);
            if (tab) tab.isPreview = false;
          } else if (action.type === 'sidePanelV2/setContent') {
            const c = action.payload.content;
            const k =
              action.payload.tabId ||
              (c.type === 'directoryView' ? 'directory__' + c.directoryView.directoryUri : 'file__' + c.fileView.fileUri);
            const existing = pane.tabs.find((t) => t.id === k);
            if (existing) existing.content = c;
            else pane.tabs.push({ id: k, content: c, isPreview: false });
            if (!action.payload.background) pane.activeTabId = k;
          } else if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload.tabId;
          }
          for (const fn of listeners) fn();
        },
      };
      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };
      const mockRouter = { navigate: () => Promise.resolve(), buildLocation: () => ({}) };
      root.__reactContainer$test = {
        memoizedProps: { store: reduxStore, value: browserCtx, router: mockRouter },
        child: null,
        sibling: null,
      };

      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const left = document.createElement('div');
      const right = document.createElement('div');
      right.style.cssText = 'width:480px;height:700px;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:480px;height:700px;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars shrink-0 flex items-center';
      const tabEl = document.createElement('div');
      tabEl.className = 'agy-aux-tab';
      tabBar.appendChild(tabEl);

      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'width:480px;height:620px;';

      // Realistic Antigravity YYc directory rows with React fiber keys & ancestor directoryUri prop
      const yycAncFiber = { memoizedProps: { directoryUri: dirUri, cascadeId: cid }, return: null };

      const fileRow = document.createElement('div');
      fileRow.id = 'dir-file-row';
      fileRow.style.cssText = 'height:32px;width:420px;';
      const fileLabel = document.createElement('div');
      fileLabel.textContent = '01_shot.png';
      fileRow.appendChild(fileLabel);
      fileRow.addEventListener('click', () => { window.__fileRowNativeClicks++; });
      const fileIconFiber = { memoizedProps: { uri: file1Uri, isDirectory: false }, child: null, sibling: null };
      fileRow.__reactFiber$test = {
        key: file1Uri,
        memoizedProps: { onClick: () => {}, onDoubleClick: () => {} },
        return: yycAncFiber,
        child: fileIconFiber,
      };

      const subRow = document.createElement('div');
      subRow.id = 'dir-sub-row';
      subRow.style.cssText = 'height:32px;width:420px;';
      const subLabel = document.createElement('div');
      subLabel.textContent = 'nested_sub';
      subRow.appendChild(subLabel);
      subRow.addEventListener('click', () => { window.__subDirNativeClicks++; });
      const subIconFiber = { memoizedProps: { uri: subDirUri, isDirectory: true }, child: null, sibling: null };
      subRow.__reactFiber$test = {
        key: subDirUri,
        memoizedProps: { onClick: () => {}, onDoubleClick: () => {} },
        return: yycAncFiber,
        child: subIconFiber,
      };

      contentWrap.append(fileRow, subRow);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.append(left, right);
      root.appendChild(aux);

      const mockSession = {
        groups: [],
        activeGroupId: null,
        history: { entries: [], index: -1 },
        recentlyEvicted: [],
        lineage: { parentByKey: {} },
      };
      const mockSettings = {
        middleMode: 'bilateral_wheel',
        tabTriggerEnabled: true,
        tabMode: 'ae_tree',
        tabCustomHotkey: 'Tab',
        tabCloseOnSelect: false,
        childSourceScope: 'opened_and_outlinks',
        parentDirection: 'left',
        hoverPreviewEnabled: true,
        hoverPreviewDelayMs: 40,
        autoCheckUpdates: false,
      };
      const dirChildren = [
        { path: file1Path, key: file1Path.toLowerCase(), title: '01_shot.png', ext: 'png', isDirectory: false, isOpenedTab: false, categoryId: 'image', categoryLabel: '图片' },
        { path: file2Path, key: file2Path.toLowerCase(), title: '02_shot.png', ext: 'png', isDirectory: false, isOpenedTab: false, categoryId: 'image', categoryLabel: '图片' },
        { path: file3Path, key: file3Path.toLowerCase(), title: '03_notes.md', ext: 'md', isDirectory: false, isOpenedTab: false, categoryId: 'doc', categoryLabel: '文档' },
      ];

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        setTimeout(() => {
          let res = { ok: true, session: mockSession };
          if (req.action === 'getBoot') {
            res = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, session: mockSession };
          } else if (req.action === 'getBacklinks') {
            res = { ok: true, path: req.path, title: 'omni_raw', backlinks: [], outlinks: [] };
          } else if (req.action === 'getNavContext') {
            const p = String(req.path || '');
            const isDir = Boolean(req.isDirectory) || p.toLowerCase() === dirPath.toLowerCase();
            if (isDir) {
              res = {
                ok: true,
                activePath: dirPath,
                childSourceScope: req.scope || 'opened_and_outlinks',
                parentDirection: 'left',
                current: {
                  path: dirPath,
                  key: dirPath.toLowerCase(),
                  title: 'omni_raw',
                  isDirectory: true,
                  dirMeta: { totalFiles: 3, skippedSubdirCount: 1, truncated: false, maxFiles: 200 },
                  children: dirChildren,
                },
                ancestors: [],
                parent: null,
                categories: [
                  { id: 'image', label: '图片', items: dirChildren.filter((x) => x.categoryId === 'image') },
                  { id: 'video', label: '视频', items: [] },
                  { id: 'doc', label: '文档', items: dirChildren.filter((x) => x.categoryId === 'doc') },
                  { id: 'other', label: '其他', items: [] },
                ],
                totalCurrentChildren: 3,
              };
            } else {
              const lin = mockSession.lineage.parentByKey[p.toLowerCase()];
              const parentObj = lin
                ? {
                    path: lin.parentPath,
                    key: lin.parentKey,
                    title: lin.parentTitle,
                    isDirectory: Boolean(lin.parentIsDirectory),
                    siblings: dirChildren.filter((x) => x.path.toLowerCase() !== p.toLowerCase()),
                  }
                : null;
              res = {
                ok: true,
                activePath: p,
                childSourceScope: req.scope || 'opened_and_outlinks',
                parentDirection: 'left',
                current: { path: p, key: p.toLowerCase(), title: p.split('\\\\').pop(), isDirectory: false, children: [] },
                ancestors: parentObj ? [parentObj] : [],
                parent: parentObj,
                categories: [
                  { id: 'image', label: '图片', items: [] },
                  { id: 'video', label: '视频', items: [] },
                  { id: 'doc', label: '文档', items: [] },
                  { id: 'other', label: '其他', items: [] },
                ],
                totalCurrentChildren: 0,
              };
            }
          } else if (req.action === 'getPreview') {
            res = { ok: true, kind: 'directory', path: req.path, title: 'omni_raw', itemCount: 3, subdirCount: 1, entries: [{ name: '01_shot.png', isDirectory: false }] };
          } else if (req.action === 'sessionOp') {
            if (req.op === 'recordLineage') {
              const cKey = String(req.childPath || '').toLowerCase();
              mockSession.lineage.parentByKey[cKey] = {
                parentPath: req.parentPath,
                parentKey: String(req.parentPath || '').toLowerCase(),
                parentTitle: req.parentTitle || 'omni_raw',
                parentIsDirectory: Boolean(req.parentIsDirectory),
                childPath: req.childPath,
                childKey: cKey,
                childTitle: req.childTitle || '',
                childIsDirectory: Boolean(req.childIsDirectory),
              };
            }
            res = { ok: true, session: mockSession, evicted: [] };
          }
          window.__agAnchorWheelResolve?.(req.id, res);
        }, 5);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(nativeJs)});
      await new Promise((r) => setTimeout(r, 140));

      // 1. Trigger Antigravity's in-place fileView -> directoryView conversion on the SAME tabId!
      reduxStore.dispatch({
        type: 'sidePanelV2/setContent',
        payload: {
          tabId: 'file__' + dirUri,
          content: { type: 'directoryView', directoryView: { directoryUri: dirUri, cascadeId: cid } },
        },
      });
      await new Promise((r) => setTimeout(r, 180));

      const dirDebug = window.__agAnchorWheel.getDebugState();
      const stripLinksText = document.querySelector('#aw-companion-strip [data-aw-role="links-btn"]')?.textContent || '';
      const hasPinBtnForDir = Array.from(document.querySelectorAll('#aw-companion-strip .aw-status-pill')).some((el) => el.textContent === '设为母页');

      // 2. Hold middle mouse button directly ON TOP OF a file row -> Bilateral Wheel opens with '当前文件夹' hub!
      fileLabel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 1, clientX: 240, clientY: 160 }));
      fileLabel.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 1, clientX: 240, clientY: 160 }));
      await new Promise((r) => setTimeout(r, 150));
      const biOpenOnFileRow = Boolean(document.querySelector('.aw-bi-stage'));
      const biHubTag = document.querySelector('.aw-wheel-hub-tag')?.textContent || '';
      const biNonEmptyCats = document.querySelectorAll('.aw-bi-cat-arc:not([data-empty="1"])').length;
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 1, clientX: 10, clientY: 10 }));
      await new Promise((r) => setTimeout(r, 40));

      // 3. Left-click subfolder row -> NOT blocked, native click runs!
      subLabel.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
      await new Promise((r) => setTimeout(r, 40));

      // 4. Left-click file row -> intercepted, preserves parent folder tab, opens new tab, records folder parent lineage!
      const fileClickEv = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
      fileLabel.dispatchEvent(fileClickEv);
      await new Promise((r) => setTimeout(r, 180));

      const pane = storeState.sidePanelV2.conversationPanes[cid];
      const folderTabAfterClick = pane.tabs.find((t) => t.content?.type === 'directoryView');
      const childTabAfterClick = pane.tabs.find((t) => t.id === pane.activeTabId);

      // 5. On child file, press Tab -> AE Tree shows '母文件夹' + sibling files!
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 120));
      const treeParentRole = document.querySelector('.aw-tree-row:not([data-current="1"]) .aw-tree-role')?.textContent || '';
      const treeSiblings = document.querySelectorAll('.aw-tree-row:not([data-current="1"]) .aw-tree-child').length;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));

      // 6. Close original folder tab so return MUST re-open directoryView cleanly via left wheel arc!
      pane.tabs = pane.tabs.filter((t) => t.content?.type !== 'directoryView');
      contentWrap.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 1, clientX: 260, clientY: 260 }));
      await new Promise((r) => setTimeout(r, 150));
      const parentMetaText = document.querySelector('.aw-wheel-node-meta')?.textContent || '';
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 170, clientY: 260 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 1, clientX: 170, clientY: 260 }));
      await new Promise((r) => setTimeout(r, 160));

      const reopenedActiveTab = pane.tabs.find((t) => t.id === pane.activeTabId);

      return {
        dirDebug,
        stripLinksText,
        hasPinBtnForDir,
        biOpenOnFileRow,
        biHubTag,
        biNonEmptyCats,
        subDirNativeClicks: window.__subDirNativeClicks,
        fileRowNativeClicks: window.__fileRowNativeClicks,
        fileClickPrevented: fileClickEv.defaultPrevented,
        folderPreservedAndPromoted: Boolean(folderTabAfterClick && folderTabAfterClick.isPreview === false),
        childOpenedAsFile: childTabAfterClick?.content?.type === 'fileView',
        treeParentRole,
        treeSiblings,
        parentMetaText,
        reopenedAsDirectoryView: reopenedActiveTab?.content?.type === 'directoryView',
        reopenedDirUri: reopenedActiveTab?.content?.directoryView?.directoryUri || '',
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.dirDebug.activeIsDirectory, true);
    assert.equal(res.dirDebug.dirChildCount, 3);
    assert.ok(res.stripLinksText.includes('3 文件'));
    assert.equal(res.hasPinBtnForDir, true);
    assert.equal(res.biOpenOnFileRow, true);
    assert.equal(res.biHubTag, '当前文件夹');
    assert.equal(res.biNonEmptyCats, 2);
    assert.equal(res.subDirNativeClicks, 1);
    assert.equal(res.fileRowNativeClicks, 0);
    assert.equal(res.fileClickPrevented, true);
    assert.equal(res.folderPreservedAndPromoted, true);
    assert.equal(res.childOpenedAsFile, true);
    assert.equal(res.treeParentRole, '母文件夹');
    assert.equal(res.treeSiblings, 2);
    assert.equal(res.parentMetaText, '母文件夹');
    assert.equal(res.reopenedAsDirectoryView, true);
    assert.ok(res.reopenedDirUri.endsWith('/omni_raw'));
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: auto-renders DOCX overlay over dead native preview, supports outline/find/paper/wheel, and optional CSV table toggle', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-native-doc-test-'));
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
        '--no-first-run',
        '--no-default-browser-check',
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

    const res = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '33333333-4444-5555-6666-777777777777';
      const docxUri = 'file:///c%3A/Users/demo/%E8%B0%83%E6%9F%A5%E9%97%AE%E5%8D%B7.docx';
      const csvUri = 'file:///c%3A/Users/demo/metrics.csv';
      const mdUri = 'file:///c%3A/Users/demo/readme.md';

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + docxUri,
              tabs: [
                { id: 'file__' + docxUri, content: { type: 'fileView', fileView: { fileUri: docxUri, cascadeId: cid } } },
                { id: 'file__' + csvUri, content: { type: 'fileView', fileView: { fileUri: csvUri, cascadeId: cid } } },
                { id: 'file__' + mdUri, content: { type: 'fileView', fileView: { fileUri: mdUri, cascadeId: cid } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          const pane = storeState.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload.tabId;
          }
          for (const fn of listeners) fn();
        },
      };
      const browserCtx = { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) };
      const mockRouter = { navigate: () => Promise.resolve(), buildLocation: () => ({}) };
      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx, router: mockRouter }, child: null, sibling: null };

      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const left = document.createElement('div');
      const right = document.createElement('div');
      right.style.cssText = 'width:520px;height:740px;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:520px;height:740px;display:flex;flex-direction:column;';

      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars';
      const tabEl = document.createElement('div');
      tabEl.className = 'agy-aux-tab';
      tabEl.__reactFiber$test = { memoizedProps: { tab: storeState.sidePanelV2.conversationPanes[cid].tabs[0] } };
      tabBar.appendChild(tabEl);

      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;height:660px;overflow:hidden;display:flex;flex-direction:column;';
      const deadPlaceholder = document.createElement('div');
      deadPlaceholder.id = 'native-dead-preview';
      deadPlaceholder.textContent = 'Preview is not available for this file type.';
      contentWrap.appendChild(deadPlaceholder);

      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.append(left, right);
      root.appendChild(aux);

      let inspectEncodingCalledForDocx = false;
      let externalOpenedPath = '';
      let mockSettings = {
        middleMode: 'bilateral_wheel',
        tabTriggerEnabled: true,
        tabMode: 'ae_tree',
        tabCustomHotkey: 'Tab',
        richDocPreviewEnabled: true,
        richDocPaperMode: false,
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], activeGroupId: null, history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          res = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, session: mockSession };
        } else if (req.action === 'inspectEncoding') {
          if (String(req.path || '').endsWith('.docx')) inspectEncodingCalledForDocx = true;
          res = { ok: true, encoding: 'utf-8', isNonUtf8: false, mojibakeHint: false };
        } else if (req.action === 'getBacklinks') {
          res = { ok: true, path: req.path, title: 'doc', backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          res = {
            ok: true,
            activePath: req.path,
            childSourceScope: 'opened_and_outlinks',
            parentDirection: 'left',
            current: { path: req.path, key: String(req.path).toLowerCase(), title: '调查问卷.docx', children: [] },
            ancestors: [{ path: 'C:\\\\Users\\\\demo\\\\readme.md', key: 'c:\\\\users\\\\demo\\\\readme.md', title: 'readme.md', siblings: [] }],
            parent: { path: 'C:\\\\Users\\\\demo\\\\readme.md', title: 'readme.md' },
            categories: [{ id: 'doc', label: '文档', items: [] }, { id: 'other', label: '其他', items: [] }],
            totalCurrentChildren: 0,
          };
        } else if (req.action === 'renderDocument') {
          if (String(req.path || '').endsWith('.csv')) {
            res = {
              ok: true,
              format: 'csv',
              formatLabel: 'CSV 数据表',
              badge: 'CSV',
              path: req.path,
              title: 'metrics.csv',
              autoRender: false,
              supportsPaperMode: false,
              meta: { statsLabel: '2 条记录 · 2 列' },
              outline: [],
              bodyHtml: '<div class="aw-sheet-wrap"><table class="aw-sheet-table"><tbody><tr data-aw-row="1"><td>1</td><td>指标A</td></tr></tbody></table></div>',
              plainText: '指标A',
              warnings: [],
            };
          } else {
            res = {
              ok: true,
              format: 'docx',
              formatLabel: 'Word 文档',
              badge: 'DOCX',
              path: req.path,
              title: '短视频调查问卷',
              autoRender: true,
              supportsPaperMode: true,
              meta: { statsLabel: '约 1,200 字 · 2 表格' },
              outline: [
                { id: 'aw-h-1', level: 1, title: '问卷说明' },
                { id: 'aw-h-2', level: 2, title: '基础信息' },
              ],
              bodyHtml: '<h1 id="aw-h-1" class="aw-doc-h aw-doc-h1">问卷说明</h1><p id="docx-p1" class="aw-doc-p">这是调查问卷的核心正文，包含关键词：碎片化观看。</p><h2 id="aw-h-2" class="aw-doc-h aw-doc-h2">基础信息</h2>',
              plainText: '问卷说明\\n这是调查问卷的核心正文，包含关键词：碎片化观看。',
              warnings: [],
            };
          }
        } else if (req.action === 'openExternal') {
          externalOpenedPath = req.path;
          res = { ok: true, path: req.path };
        } else if (req.action === 'updateSettings') {
          mockSettings = { ...mockSettings, ...(req.settings || {}) };
          res = { ok: true, settings: mockSettings };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      // Wait for auto-render of DOCX overlay
      const deadline = Date.now() + 900;
      while (Date.now() < deadline) {
        if (document.querySelector('#aw-native-doc-overlay .aw-doc-viewer')) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      const autoMounted = Boolean(document.querySelector('#aw-native-doc-overlay .aw-doc-viewer'));
      const deadHidden = deadPlaceholder.style.display === 'none';
      const dbgDocx = window.__agAnchorWheel.getDebugState();

      // 1. Toggle Outline drawer
      document.querySelector('[data-aw-doc-act="outline"]')?.click();
      const outlineVisible = !document.querySelector('.aw-doc-outline')?.hidden;
      const outlineItems = document.querySelectorAll('.aw-doc-outline-item').length;

      // 2. Open Find bar and search "碎片化"
      document.querySelector('[data-aw-doc-act="find"]')?.click();
      const findInput = document.querySelector('.aw-doc-find-input');
      findInput.value = '碎片化';
      findInput.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 160));
      const findHitsCount = document.querySelectorAll('mark.aw-doc-hit').length;

      // 3. Toggle Paper mode
      document.querySelector('[data-aw-doc-act="paper"]')?.click();
      const paperAttrAfterToggle = document.querySelector('.aw-doc-viewer')?.getAttribute('data-aw-paper');

      // 4. Click external open button
      document.querySelector('[data-aw-doc-act="external"]')?.click();
      await new Promise((r) => setTimeout(r, 40));

      // 5. Hold Middle Mouse inside DOCX reading paragraph -> Bilateral Wheel still works!
      const p1 = document.getElementById('docx-p1');
      p1.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 1, clientX: 260, clientY: 280 }));
      await new Promise((r) => setTimeout(r, 150));
      const wheelOpenedInsideDocx = Boolean(document.querySelector('.aw-bi-stage'));
      document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 10, clientY: 10 }));
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 1, clientX: 10, clientY: 10 }));
      await new Promise((r) => setTimeout(r, 40));

      // 6. Click 原生视图 -> restores native placeholder & shows DOCX 预览 pill on strip
      document.querySelector('[data-aw-doc-act="raw"]')?.click();
      await new Promise((r) => setTimeout(r, 30));
      const overlayRemovedOnRaw = !document.getElementById('aw-native-doc-overlay');
      const deadRestoredOnRaw = deadPlaceholder.style.display !== 'none';
      const reopenBtnText = document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.textContent || '';

      // 7. Click DOCX 预览 pill to reopen
      document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const reopenedOverlay = Boolean(document.querySelector('#aw-native-doc-overlay .aw-doc-viewer'));

      // 8. Switch to CSV tab -> does NOT auto-hijack native view, offers 表格预览 pill instead!
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + csvUri } });
      await new Promise((r) => setTimeout(r, 160));
      const csvAutoHijacked = Boolean(document.getElementById('aw-native-doc-overlay'));
      const csvPillText = document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.textContent || '';
      document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const csvOpenedOnClick = Boolean(document.querySelector('#aw-native-doc-overlay .aw-sheet-table'));

      // 9. Switch to MD tab -> clean full teardown
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + mdUri } });
      await new Promise((r) => setTimeout(r, 160));
      const cleanedOnMd = !document.getElementById('aw-native-doc-overlay') && deadPlaceholder.style.display !== 'none';

      return {
        autoMounted,
        deadHidden,
        inspectEncodingCalledForDocx,
        dbgDocx,
        outlineVisible,
        outlineItems,
        findHitsCount,
        paperAttrAfterToggle,
        externalOpenedPath,
        wheelOpenedInsideDocx,
        overlayRemovedOnRaw,
        deadRestoredOnRaw,
        reopenBtnText,
        reopenedOverlay,
        csvAutoHijacked,
        csvPillText,
        csvOpenedOnClick,
        cleanedOnMd,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.autoMounted, true);
    assert.equal(res.deadHidden, true);
    assert.equal(res.inspectEncodingCalledForDocx, false);
    assert.equal(res.dbgDocx.docOverlayVisible, true);
    assert.equal(res.dbgDocx.activeDocFormat, 'docx');
    assert.equal(res.outlineVisible, true);
    assert.equal(res.outlineItems, 2);
    assert.equal(res.findHitsCount, 1);
    assert.equal(res.paperAttrAfterToggle, '1');
    assert.ok(res.externalOpenedPath.endsWith('调查问卷.docx'));
    assert.equal(res.wheelOpenedInsideDocx, true);
    assert.equal(res.overlayRemovedOnRaw, true);
    assert.equal(res.deadRestoredOnRaw, true);
    assert.equal(res.reopenBtnText, 'DOCX 预览');
    assert.equal(res.reopenedOverlay, true);
    assert.equal(res.csvAutoHijacked, false);
    assert.equal(res.csvPillText, '表格预览');
    assert.equal(res.csvOpenedOnClick, true);
    assert.equal(res.cleanedOnMd, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: directoryView overflow menu injects explorer open item (ZH & EN, no dup), strip 1-click reveal, and tree/row/breadcrumb context menu', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-native-explorer-test-'));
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
        '--no-first-run',
        '--no-default-browser-check',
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

    const res = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '44444444-5555-6666-7777-888888888888';
      const parentUri = 'file:///c%3A/Users/demo/agy-anchor-wheel';
      const distUri = 'file:///c%3A/Users/demo/agy-anchor-wheel/dist';
      const zipUri = 'file:///c%3A/Users/demo/agy-anchor-wheel/dist/agy-anchor-wheel-v0.8.0.zip';
      const treeDirUri = 'file:///c%3A/Users/demo/agy-anchor-wheel/scripts';

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'directory__' + distUri,
              tabs: [
                {
                  id: 'directory__' + distUri,
                  content: { type: 'directoryView', directoryView: { directoryUri: distUri, cascadeId: cid } },
                  isPreview: false,
                },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          const pane = storeState.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/setContent') {
            const c = action.payload.content;
            const k = c.type === 'directoryView' ? 'directory__' + c.directoryView.directoryUri : 'file__' + c.fileView.fileUri;
            if (!pane.tabs.some((t) => t.id === k)) pane.tabs.push({ id: k, content: c, isPreview: false });
            if (!action.payload.background) pane.activeTabId = k;
          } else if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload.tabId;
          }
          for (const fn of listeners) fn();
        },
      };
      const browserCtx = { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) };
      const mockRouter = { navigate: () => Promise.resolve(), buildLocation: () => ({}) };
      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx, router: mockRouter }, child: null, sibling: null };

      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const left = document.createElement('div');
      const right = document.createElement('div');
      right.style.cssText = 'width:620px;height:740px;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:620px;height:740px;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars';
      const tabEl = document.createElement('div');
      tabEl.className = 'agy-aux-tab';
      tabBar.appendChild(tabEl);

      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'width:620px;height:660px;position:relative;';

      // Header bar with breadcrumbs + native more-actions-overflow button
      const headerBar = document.createElement('div');
      headerBar.className = 'flex items-center justify-between group/file-row';
      const bcParent = document.createElement('div');
      bcParent.id = 'bc-parent';
      bcParent.setAttribute('data-uri', parentUri);
      bcParent.textContent = 'agy-anchor-wheel';
      const bcDist = document.createElement('div');
      bcDist.id = 'bc-dist';
      bcDist.setAttribute('data-uri', distUri);
      bcDist.textContent = 'dist';
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.setAttribute('data-testid', 'more-actions-overflow');
      moreBtn.setAttribute('aria-haspopup', 'menu');
      moreBtn.setAttribute('aria-expanded', 'false');
      moreBtn.style.cssText = 'width:28px;height:28px;';
      headerBar.append(bcParent, bcDist, moreBtn);

      // Directory file row (YYc mock)
      const yycAncFiber = { memoizedProps: { directoryUri: distUri, cascadeId: cid }, return: null };
      const zipRow = document.createElement('div');
      zipRow.id = 'zip-row';
      zipRow.style.cssText = 'height:30px;width:400px;';
      zipRow.textContent = 'agy-anchor-wheel-v0.8.0.zip';
      zipRow.__reactFiber$test = {
        key: zipUri,
        memoizedProps: { onClick: () => {}, onDoubleClick: () => {} },
        return: yycAncFiber,
        child: { memoizedProps: { uri: zipUri, isDirectory: false }, child: null, sibling: null },
      };

      // Workspace sidebar file tree mock (tab-file-tree-sidebar)
      const treeSidebar = document.createElement('div');
      treeSidebar.setAttribute('data-testid', 'tab-file-tree-sidebar');
      const treeItem = document.createElement('div');
      treeItem.id = 'tree-scripts-dir';
      treeItem.setAttribute('role', 'treeitem');
      treeItem.textContent = 'scripts';
      treeItem.__reactFiber$test = {
        memoizedProps: {},
        return: {
          memoizedProps: {
            entry: { uri: treeDirUri, fileType: 2 },
          },
          return: null,
        },
      };
      treeSidebar.appendChild(treeItem);

      contentWrap.append(headerBar, zipRow, treeSidebar);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.append(left, right);
      root.appendChild(aux);

      const revealCalls = [];
      const mockSession = { groups: [], activeGroupId: null, history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };
      const mockSettings = { middleMode: 'bilateral_wheel', tabTriggerEnabled: true, autoCheckUpdates: false };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          res = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, session: mockSession };
        } else if (req.action === 'getBacklinks') {
          res = { ok: true, path: req.path, title: 'dist', backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          res = {
            ok: true,
            activePath: req.path,
            childSourceScope: 'opened_and_outlinks',
            parentDirection: 'left',
            current: { path: req.path, key: String(req.path).toLowerCase(), title: 'dist', isDirectory: true, children: [] },
            ancestors: [],
            parent: null,
            categories: [{ id: 'other', label: '其他', items: [] }],
            totalCurrentChildren: 0,
          };
        } else if (req.action === 'revealInExplorer') {
          revealCalls.push({ path: req.path, preferDirectory: Boolean(req.preferDirectory) });
          res = { ok: true, mode: req.preferDirectory ? 'open-dir' : 'open-dir', targetPath: req.path, isDirectory: true };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});
      await new Promise((r) => setTimeout(r, 150));

      // 1. Companion Strip 1-click button renders for directoryView and calls revealInExplorer
      const stripRevealBtn = document.querySelector('#aw-companion-strip [data-aw-role="reveal-btn"]');
      const stripRevealText = stripRevealBtn?.textContent || '';
      stripRevealBtn?.click();
      await new Promise((r) => setTimeout(r, 40));

      // 2. Open native overflow menu containing ONLY '复制路径' -> AnchorWheel injects Chinese Explorer item!
      const menuZh = document.createElement('div');
      menuZh.id = 'native-overflow-zh';
      menuZh.setAttribute('role', 'menu');
      const copyItemZh = document.createElement('div');
      copyItemZh.setAttribute('role', 'menuitem');
      copyItemZh.textContent = '复制路径';
      menuZh.appendChild(copyItemZh);
      let escDismissed = false;
      menuZh.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          escDismissed = true;
          moreBtn.setAttribute('aria-expanded', 'false');
          moreBtn.removeAttribute('aria-controls');
          menuZh.remove();
        }
      });
      moreBtn.setAttribute('aria-expanded', 'true');
      moreBtn.setAttribute('aria-controls', 'native-overflow-zh');
      document.body.appendChild(menuZh);
      moreBtn.click();
      await new Promise((r) => setTimeout(r, 80));

      const injectedZh = menuZh.querySelector('[data-aw-role="reveal-menu-item"]');
      const injectedZhText = injectedZh?.textContent || '';
      injectedZh?.click();
      await new Promise((r) => setTimeout(r, 50));

      // 3. Open native overflow menu in English ('Copy Path' only) -> adapts to English!
      const menuEn = document.createElement('div');
      menuEn.id = 'native-overflow-en';
      menuEn.setAttribute('role', 'menu');
      const copyItemEn = document.createElement('div');
      copyItemEn.setAttribute('role', 'menuitem');
      copyItemEn.textContent = 'Copy Path';
      menuEn.appendChild(copyItemEn);
      moreBtn.setAttribute('aria-expanded', 'true');
      moreBtn.setAttribute('aria-controls', 'native-overflow-en');
      document.body.appendChild(menuEn);
      moreBtn.click();
      await new Promise((r) => setTimeout(r, 80));
      const injectedEnText = menuEn.querySelector('[data-aw-role="reveal-menu-item"]')?.textContent || '';
      menuEn.remove();
      moreBtn.setAttribute('aria-expanded', 'false');
      moreBtn.removeAttribute('aria-controls');

      // 4. Open native overflow menu that ALREADY has 'Show in File Explorer' -> zero duplicates!
      const menuHasNative = document.createElement('div');
      menuHasNative.id = 'native-overflow-file';
      menuHasNative.setAttribute('role', 'menu');
      const copyItem3 = document.createElement('div');
      copyItem3.setAttribute('role', 'menuitem');
      copyItem3.textContent = 'Copy Path';
      const nativeExplorerItem = document.createElement('div');
      nativeExplorerItem.setAttribute('role', 'menuitem');
      nativeExplorerItem.textContent = 'Show in File Explorer';
      menuHasNative.append(copyItem3, nativeExplorerItem);
      moreBtn.setAttribute('aria-expanded', 'true');
      moreBtn.setAttribute('aria-controls', 'native-overflow-file');
      document.body.appendChild(menuHasNative);
      moreBtn.click();
      await new Promise((r) => setTimeout(r, 80));
      const dupCount = menuHasNative.querySelectorAll('[data-aw-role="reveal-menu-item"]').length;
      menuHasNative.remove();
      moreBtn.setAttribute('aria-expanded', 'false');

      // 5. Right-click workspace sidebar tree directory item -> context menu opens & reveals tree folder!
      treeItem.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 220 }));
      await new Promise((r) => setTimeout(r, 30));
      const treeMenuOpen = Boolean(document.querySelector('[data-aw-role="explorer-ctx-menu"]'));
      const treeHasParentAct = Boolean(document.querySelector('[data-aw-ctx-act="open-parent"]'));
      document.querySelector('[data-aw-ctx-act="reveal"]')?.click();
      await new Promise((r) => setTimeout(r, 40));

      // 6. Right-click file row in directoryView -> offers BOTH 'reveal' and 'open-parent'
      zipRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 260 }));
      await new Promise((r) => setTimeout(r, 30));
      const fileHasParentAct = Boolean(document.querySelector('[data-aw-ctx-act="open-parent"]'));
      document.querySelector('[data-aw-ctx-act="open-parent"]')?.click();
      await new Promise((r) => setTimeout(r, 40));

      // 7. Right-click parent breadcrumb -> opens context menu and Escape dismisses cleanly
      bcParent.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
      await new Promise((r) => setTimeout(r, 30));
      const bcMenuTitle = document.querySelector('.aw-ctx-header-name')?.textContent || '';
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
      const closedOnEsc = !document.querySelector('[data-aw-role="explorer-ctx-menu"]');

      return {
        stripRevealText,
        injectedZhText,
        escDismissed,
        injectedEnText,
        dupCount,
        treeMenuOpen,
        treeHasParentAct,
        fileHasParentAct,
        bcMenuTitle,
        closedOnEsc,
        revealCalls,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.stripRevealText, '打开目录');
    assert.match(res.injectedZhText, /在(?:文件资源管理器|访达|文件管理器)中打开/);
    assert.equal(res.escDismissed, true);
    assert.match(res.injectedEnText, /Open in (?:File Explorer|Finder|File Manager)/);
    assert.equal(res.dupCount, 0);
    assert.equal(res.treeMenuOpen, true);
    assert.equal(res.treeHasParentAct, false);
    assert.equal(res.fileHasParentAct, true);
    assert.equal(res.bcMenuTitle, 'agy-anchor-wheel');
    assert.equal(res.closedOnEsc, true);
    assert.equal(res.revealCalls.length, 4);
    assert.ok(res.revealCalls[0].path.endsWith('dist'));
    assert.ok(res.revealCalls[1].path.endsWith('dist'));
    assert.ok(res.revealCalls[2].path.endsWith('scripts'));
    assert.ok(res.revealCalls[3].path.endsWith('agy-anchor-wheel-v0.8.0.zip'));
    assert.equal(res.revealCalls[3].preferDirectory, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: Native-First Auto-Yield yields when host renders rich preview, preserves native breadcrumb header when unsupported, upgrades raw .ipynb, and toggles HiRes slides', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-native-yield-test-'));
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
        '--no-first-run',
        '--no-default-browser-check',
        '--no-sandbox',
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

    const res = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '77777777-8888-9999-aaaa-bbbbbbbbbbbb';
      const futurePptxUri = 'file:///c%3A/Users/demo/future_official.pptx';
      const unsupportedPptxUri = 'file:///c%3A/Users/demo/unsupported_today.pptx';
      const nbUri = 'file:///c%3A/Users/demo/train.ipynb';

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + futurePptxUri,
              tabs: [
                { id: 'file__' + futurePptxUri, content: { type: 'fileView', fileView: { fileUri: futurePptxUri, cascadeId: cid } } },
                { id: 'file__' + unsupportedPptxUri, content: { type: 'fileView', fileView: { fileUri: unsupportedPptxUri, cascadeId: cid } } },
                { id: 'file__' + nbUri, content: { type: 'fileView', fileView: { fileUri: nbUri, cascadeId: cid } } },
              ],
            },
          },
        },
      };

      const listeners = new Set();
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          const pane = storeState.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/setActiveTab') pane.activeTabId = action.payload.tabId;
          for (const fn of listeners) fn();
        },
      };
      const browserCtx = { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) };
      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx, router: {} }, child: null, sibling: null };

      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const left = document.createElement('div');
      const right = document.createElement('div');
      right.style.cssText = 'width:560px;height:760px;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:560px;height:760px;display:flex;flex-direction:column;';

      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars';
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;height:680px;overflow:hidden;display:flex;flex-direction:column;';

      // Native breadcrumb + overflow header bar (as in real Antigravity 2.34.x)
      const nativeHeader = document.createElement('div');
      nativeHeader.id = 'agy-native-file-header';
      nativeHeader.style.cssText = 'height:32px;display:flex;align-items:center;justify-content:space-between;';
      nativeHeader.innerHTML = '<span>demo / file</span><button type="button" data-testid="more-actions-overflow">⋮</button>';

      // Native body container (initially simulates future Antigravity rendering a real native slide viewer!)
      const nativeBody = document.createElement('div');
      nativeBody.id = 'agy-native-body';
      nativeBody.innerHTML = '<article data-testid="official-slide-viewer"><canvas width="480" height="270"></canvas><p>Official Native Slide Render</p></article>';

      contentWrap.append(nativeHeader, nativeBody);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.append(left, right);
      root.appendChild(aux);

      let renderDocVersion = 1;
      let hiresCalled = 0;
      const mockSettings = {
        richDocPreviewEnabled: true,
        richDocAutoStrategy: 'auto_yield',
        richDocPaperMode: false,
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], activeGroupId: null, history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          res = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, session: mockSession };
        } else if (req.action === 'getBacklinks') {
          res = { ok: true, path: req.path, title: 'doc', backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          res = { ok: true, activePath: req.path, current: { path: req.path, key: req.path, title: 'doc', children: [] }, ancestors: [], categories: [] };
        } else if (req.action === 'renderDocument') {
          if (String(req.path || '').endsWith('.ipynb')) {
            res = {
              ok: true,
              format: 'ipynb',
              formatLabel: 'Jupyter 笔记本',
              badge: 'IPYNB',
              path: req.path,
              title: 'train.ipynb',
              autoRender: true,
              preferWhenRawCode: true,
              meta: { statsLabel: '2 单元 · Python' },
              outline: [{ id: 'aw-h-1', level: 1, title: '训练日志' }],
              bodyHtml: '<div class="aw-nb-List"><section class="aw-nb-cell"><h1>训练日志</h1></section></div>',
              plainText: '训练日志',
            };
          } else {
            res = {
              ok: true,
              format: 'pptx',
              formatLabel: 'PPT 演示文稿',
              badge: 'PPTX',
              path: req.path,
              title: '路演汇报 v' + renderDocVersion,
              autoRender: true,
              supportsLocalHiRes: true,
              meta: { statsLabel: '1 页 · 16:9 · v' + renderDocVersion },
              outline: [{ id: 'aw-slide-1', level: 1, title: '1. 首页 v' + renderDocVersion }],
              bodyHtml: '<div class="aw-slides-deck"><section class="aw-slide-frame-wrap" id="aw-slide-1"><div class="aw-slide-stage" style="aspect-ratio:16/9"><div class="aw-ppt-el" style="left:8%;top:12%">矢量版本 v' + renderDocVersion + '</div></div></section></div>',
              plainText: '矢量版本 v' + renderDocVersion,
            };
          }
        } else if (req.action === 'renderSlidesHiRes') {
          hiresCalled++;
          res = {
            ok: true,
            mode: 'slides',
            engineLabel: 'Mock Office',
            slides: [{ index: 1, dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=' }],
          };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      await new Promise((r) => setTimeout(r, 220));

      // 1. Future Antigravity renders native rich slide viewer -> AnchorWheel yields automatically!
      const dbgFuture = window.__agAnchorWheel.getDebugState();
      const yieldedToOfficial = !dbgFuture.docOverlayVisible && nativeBody.style.display !== 'none';
      const quietPillExists = Boolean(document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]'));

      // 2. Switch to unsupported PPTX (current Antigravity binary-file-no-preview) -> auto-renders AND keeps nativeHeader visible!
      nativeBody.innerHTML = '<div data-testid="binary-file-no-preview">Preview is not available for this file type.</div>';
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + unsupportedPptxUri } });
      await new Promise((r) => setTimeout(r, 220));

      const dbgUnsupported = window.__agAnchorWheel.getDebugState();
      const nativeHeaderKeptVisible = nativeHeader.style.display !== 'none';
      const deadBodyHidden = nativeBody.style.display === 'none';
      const compactOmittedDupTitle = !document.querySelector('.aw-doc-quiet-title');
      const hasVisualSlideStage = Boolean(document.querySelector('.aw-slide-stage'));

      // 3. Click 本机精绘 (hires) -> switches to 1:1 rendered image slide, click again -> switches back to vector stage
      document.querySelector('[data-aw-doc-act="hires"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const hiresImgMounted = Boolean(document.querySelector('.aw-slide-stage-img img'));
      document.querySelector('[data-aw-doc-act="hires"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const backToVectorStage = Boolean(document.querySelector('.aw-slide-stage:not(.aw-slide-stage-img)'));

      // 4. Simulate live disk edit -> re-opening overlay fetches fresh v2 instead of stale client cache!
      renderDocVersion = 2;
      document.querySelector('[data-aw-doc-act="raw"]')?.click();
      await new Promise((r) => setTimeout(r, 30));
      document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const refreshedTextOnDiskEdit = (document.querySelector('.aw-slide-stage')?.textContent || '').includes('v2');

      // 5. Switch to .ipynb where host shows raw JSON <pre> -> auto-upgrades to Notebook view!
      nativeBody.innerHTML = '<pre class="raw-json">{ "cells": [] }</pre>';
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + nbUri } });
      await new Promise((r) => setTimeout(r, 220));
      const nbAutoUpgraded = Boolean(document.querySelector('.aw-nb-List'));

      return {
        hostStateFuture: dbgFuture.hostPreviewState,
        yieldedToOfficial,
        quietPillExists,
        hostStateUnsupported: dbgUnsupported.hostPreviewState,
        mountedOnUnsupported: dbgUnsupported.docOverlayVisible,
        nativeHeaderKeptVisible,
        deadBodyHidden,
        compactOmittedDupTitle,
        hasVisualSlideStage,
        hiresCalled,
        hiresImgMounted,
        backToVectorStage,
        refreshedTextOnDiskEdit,
        nbAutoUpgraded,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.hostStateFuture, 'native_rich');
    assert.equal(res.yieldedToOfficial, true);
    assert.equal(res.quietPillExists, true);
    assert.equal(res.hostStateUnsupported, 'unsupported');
    assert.equal(res.mountedOnUnsupported, true);
    assert.equal(res.nativeHeaderKeptVisible, true);
    assert.equal(res.deadBodyHidden, true);
    assert.equal(res.compactOmittedDupTitle, true);
    assert.equal(res.hasVisualSlideStage, true);
    assert.equal(res.hiresCalled, 1);
    assert.equal(res.hiresImgMounted, true);
    assert.equal(res.backToVectorStage, true);
    assert.equal(res.refreshedTextOnDiskEdit, true);
    assert.equal(res.nbAutoUpgraded, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: MOV/video player auto-takeover, right/side mouse wheel triggers, and update push + per-version ignore lifecycle', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-v010-test-'));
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
        '--no-first-run',
        '--no-default-browser-check',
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

    const res = await cdp.evalAsync(`(async () => {
      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
      const movUri = 'file:///c%3A/Users/demo/render_preview.mov';
      const mdUri = 'file:///c%3A/Users/demo/notes.md';

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + movUri,
              tabs: [
                { id: 'file__' + movUri, content: { type: 'fileView', fileView: { fileUri: movUri, cascadeId: cid } } },
                { id: 'file__' + mdUri, content: { type: 'fileView', fileView: { fileUri: mdUri, cascadeId: cid } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (act) => {
          if (act.type === 'sidePanelV2/setActiveTab') {
            storeState.sidePanelV2.conversationPanes[cid].activeTabId = act.payload.tabId;
          }
          for (const fn of listeners) fn();
        },
      };
      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };
      root.__reactContainer$test = { memoizedProps: { store: reduxStore, value: browserCtx }, child: null, sibling: null };

      const aux = document.createElement('div');
      aux.setAttribute('data-testid', 'aux-pane-split');
      const left = document.createElement('div');
      const right = document.createElement('div');
      right.style.cssText = 'width:560px;height:760px;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'width:560px;height:760px;display:flex;flex-direction:column;';

      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars';
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;height:680px;overflow:hidden;display:flex;flex-direction:column;';

      const nativeHeader = document.createElement('div');
      nativeHeader.style.cssText = 'height:32px;display:flex;align-items:center;justify-content:space-between;';
      nativeHeader.innerHTML = '<div data-uri="' + movUri + '" id="bc-mov">render_preview.mov</div><button type="button" data-testid="more-actions-overflow">⋮</button>';

      const nativeBody = document.createElement('div');
      nativeBody.id = 'agy-native-body';
      nativeBody.style.cssText = 'flex:1;min-height:400px;';
      nativeBody.innerHTML = '<div data-testid="binary-file-no-preview">Preview is not available for this file type.</div>';

      contentWrap.append(nativeHeader, nativeBody);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      aux.append(left, right);
      root.appendChild(aux);

      let prepareCalls = 0;
      let allowVideoReady = false;
      let ignoredCalls = [];
      let historyBackCalls = 0;
      let mockSettings = {
        middleMode: 'bilateral_wheel',
        wheelTriggerButton: 'middle',
        richDocPreviewEnabled: true,
        richDocAutoStrategy: 'auto_yield',
        autoCheckUpdates: false,
        ignoredUpdateVersion: '',
      };
      const mockSession = {
        groups: [],
        activeGroupId: null,
        history: { entries: [{ path: 'C:\\\\Users\\\\demo\\\\notes.md', title: 'notes.md' }, { path: 'C:\\\\Users\\\\demo\\\\render_preview.mov', title: 'render_preview.mov' }], index: 1 },
        recentlyEvicted: [],
        lineage: { parentByKey: {} },
      };
      let mockUpdate = {
        ok: true,
        currentVersion: '0.9.0',
        latestVersion: '9.1.0',
        tagName: 'v9.1.0',
        updateAvailable: true,
        ignoredVersion: '',
        isIgnored: false,
        shouldNotify: true,
        releaseUrl: 'https://github.com/Curelove/agy-anchor-wheel/releases/tag/v9.1.0',
        publishedAt: '2026-11-27T00:00:00Z',
        bodySnippet: '支持 MOV 多格式视频预览与右键/侧键轮盘触发',
      };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          res = { ok: true, version: '0.9.0', settings: mockSettings, session: mockSession, updateInfo: mockUpdate };
        } else if (req.action === 'getBacklinks') {
          res = { ok: true, path: req.path, title: 'file', backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          res = {
            ok: true,
            activePath: req.path,
            current: { path: req.path, key: req.path, title: 'file', children: [{ path: 'C:\\\\Users\\\\demo\\\\notes.md', title: 'notes.md', categoryId: 'doc', categoryLabel: '文档' }] },
            parent: { path: 'C:\\\\Users\\\\demo\\\\notes.md', title: 'notes.md' },
            ancestors: [{ path: 'C:\\\\Users\\\\demo\\\\notes.md', title: 'notes.md', siblings: [] }],
            categories: [{ id: 'doc', label: '文档', items: [{ path: 'C:\\\\Users\\\\demo\\\\notes.md', title: 'notes.md' }] }],
            totalCurrentChildren: 1,
          };
        } else if (req.action === 'prepareVideo') {
          prepareCalls++;
          const isReady = allowVideoReady;
          res = {
            ok: true,
            format: 'video',
            formatLabel: 'MOV 视频',
            badge: 'MOV',
            path: req.path,
            title: 'render_preview.mov',
            ext: 'mov',
            autoRender: true,
            ffmpegAvailable: true,
            strategy: 'remux',
            strategyReason: '无损极速封装 MOV → MP4',
            ready: isReady,
            preparing: !isReady,
            streamUrl: '',
            canInlineBlob: false,
            posterDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=',
            videoMeta: { width: 1920, height: 1080, duration: 12, durationText: '0:12', fps: 30, videoCodec: 'h264', audioCodec: 'aac' },
            meta: { statsLabel: '1920×1080 · 0:12 · H264' },
            warnings: [],
          };
        } else if (req.action === 'ignoreUpdateVersion') {
          ignoredCalls.push(req.version);
          mockSettings = { ...mockSettings, ignoredUpdateVersion: req.version };
          mockUpdate = {
            ...mockUpdate,
            ignoredVersion: req.version,
            isIgnored: Boolean(req.version && req.version === mockUpdate.latestVersion),
            shouldNotify: !Boolean(req.version && req.version === mockUpdate.latestVersion),
          };
          res = { ok: true, settings: mockSettings, updateInfo: mockUpdate };
        } else if (req.action === 'sessionOp' && req.op === 'history' && req.historyAction === 'back') {
          historyBackCalls++;
          res = { ok: true, session: mockSession, targetEntry: null };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: '0.9.0', settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      const waitForSelector = async (sel, timeoutMs = 2000) => {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
          const hit = document.querySelector(sel);
          if (hit) return hit;
          await new Promise((r) => setTimeout(r, 30));
        }
        return null;
      };

      // 1. Verify MOV preparing view -> polls -> video element + speed/loop controls mounted!
      const initiallyPreparing = Boolean(await waitForSelector('.aw-video-preparing', 2000));
      allowVideoReady = true;
      const videoElMounted = Boolean(await waitForSelector('video.aw-video-el', 2200));
      const speedBtn = document.querySelector('[data-aw-doc-act="vspeed"]');
      speedBtn?.click();
      const speedAfterClick = document.querySelector('.aw-vspeed-txt')?.textContent || '';

      // 2. Verify update push card + strip update pill appear on boot for v9.1.0
      const pushVisibleInitial = Boolean(document.getElementById('aw-native-update-push'));
      const stripPillInitial = Boolean(document.querySelector('#aw-companion-strip [data-aw-role="update-pill"]'));
      const gearDotInitial = document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.getAttribute('data-has-update') === '1';

      // Click 忽略此版本 on floating push card
      document.querySelector('#aw-native-update-push [data-aw-upd-act="ignore"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const pushHiddenAfterIgnore = !document.getElementById('aw-native-update-push');
      const stripPillHiddenAfterIgnore = !document.querySelector('#aw-companion-strip [data-aw-role="update-pill"]');
      const gearDotClearedAfterIgnore = !document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.hasAttribute('data-has-update');

      // Simulate next newer release v9.2.0 pushed by backend -> notification automatically re-appears!
      window.__agAnchorWheel.onBackendSync({
        updateInfo: {
          ...mockUpdate,
          latestVersion: '9.2.0',
          tagName: 'v9.2.0',
          isIgnored: false,
          shouldNotify: true,
        },
      });
      await new Promise((r) => setTimeout(r, 50));
      const pushReappearedForNextVer = document.getElementById('aw-native-update-push')?.getAttribute('data-aw-ver') === '9.2.0';
      const stripPillReappeared = (document.querySelector('#aw-companion-strip [data-aw-role="update-pill"]')?.textContent || '').includes('9.2.0');

      // Dismiss push card so it doesn't obscure pointer tests
      document.querySelector('#aw-native-update-push [data-aw-upd-act="later"]')?.click();

      // 3. Switch to Markdown tab and test configurable Right-Click hold wheel + contextmenu suppression
      nativeBody.innerHTML = '<div id="md-body" style="width:100%;height:300px;">Document body text</div>';
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + mdUri } });
      await new Promise((r) => setTimeout(r, 200));

      window.__agAnchorWheel.onBackendSync({ settings: { ...mockSettings, wheelTriggerButton: 'right' } });
      await new Promise((r) => setTimeout(r, 40));

      const mdEl = document.getElementById('md-body');
      mdEl.dispatchEvent(new PointerEvent('pointerdown', { button: 2, buttons: 2, clientX: 280, clientY: 320, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 175));
      const rightHoldOpenedWheel = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 2, buttons: 0, clientX: 280, clientY: 320, bubbles: true, cancelable: true }));
      const ctxEv = new MouseEvent('contextmenu', { button: 2, clientX: 280, clientY: 320, bubbles: true, cancelable: true });
      mdEl.dispatchEvent(ctxEv);
      const ctxSuppressedAfterRightHold = ctxEv.defaultPrevented;

      // 4. Switch to Side Button 1 ('side_back', button 3) -> hold opens wheel & release NEVER triggers history back!
      window.__agAnchorWheel.onBackendSync({ settings: { ...mockSettings, wheelTriggerButton: 'side_back' } });
      await new Promise((r) => setTimeout(r, 40));
      mdEl.dispatchEvent(new PointerEvent('pointerdown', { button: 3, buttons: 8, clientX: 280, clientY: 320, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 95));
      const sideHoldOpenedWheel = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 3, buttons: 0, clientX: 280, clientY: 320, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));

      // 5. Open Settings modal and check trigger button dropdown & live focus label
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const trigSelectVal = document.querySelector('#aw-sm-trigger-btn')?.value || '';
      const focusBtnTxt = document.querySelector('[data-aw-focus-ch="middle"]')?.textContent || '';

      return {
        initiallyPreparing,
        videoElMounted,
        speedAfterClick,
        pushVisibleInitial,
        stripPillInitial,
        gearDotInitial,
        ignoredCalls,
        pushHiddenAfterIgnore,
        stripPillHiddenAfterIgnore,
        gearDotClearedAfterIgnore,
        pushReappearedForNextVer,
        stripPillReappeared,
        rightHoldOpenedWheel,
        ctxSuppressedAfterRightHold,
        sideHoldOpenedWheel,
        historyBackCalls,
        trigSelectVal,
        focusBtnTxt,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.initiallyPreparing, true);
    assert.equal(res.videoElMounted, true);
    assert.equal(res.speedAfterClick, '1.25×');
    assert.equal(res.pushVisibleInitial, true);
    assert.equal(res.stripPillInitial, true);
    assert.equal(res.gearDotInitial, true);
    assert.deepEqual(res.ignoredCalls, ['9.1.0']);
    assert.equal(res.pushHiddenAfterIgnore, true);
    assert.equal(res.stripPillHiddenAfterIgnore, true);
    assert.equal(res.gearDotClearedAfterIgnore, true);
    assert.equal(res.pushReappearedForNextVer, true);
    assert.equal(res.stripPillReappeared, true);
    assert.equal(res.rightHoldOpenedWheel, true);
    assert.equal(res.ctxSuppressedAfterRightHold, true);
    assert.equal(res.sideHoldOpenedWheel, true);
    assert.equal(res.historyBackCalls, 0);
    assert.equal(res.trigSelectVal, 'side_back');
    assert.ok(res.focusBtnTxt.includes('后退侧键'));
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    } catch {}
  }
});


test('Mode 1 native_enhancer: companion ProRes MOV auto-takeover, chat preview-tab anti-overwrite, manual force persistence, and POSIX paths', async (t) => {
  const browserBin = findBrowserExe();
  if (!browserBin) {
    t.skip('No local Chromium/Edge binary available for headless browser test');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-v011-'));
  const profileDir = path.join(tmpRoot, 'profile');
  const sidecarRoot = path.join(ROOT, 'sidecars', 'anchor_wheel');
  let browserProc = null;
  let ws = null;

  try {
    browserProc = spawn(
      browserBin,
      [
        '--headless=new',
        '--disable-gpu',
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
    assert.ok(page);
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');

    const wheelCss = fs.readFileSync(path.join(sidecarRoot, 'shared', 'wheel_styles.css'), 'utf8');
    const navSharedJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'nav_shared.js'), 'utf8');
    const entityActionsJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'entity_actions.js'), 'utf8');
    const wheelJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'radial_wheel.js'), 'utf8');
    const bilateralJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'bilateral_wheel.js'), 'utf8');
    const aeTreeJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'ae_tree.js'), 'utf8');
    const settingsModalJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'settings_modal.js'), 'utf8');
    const mdJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'markdown_render.js'), 'utf8');
    const mediaStudioJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'media_studio.js'), 'utf8');
    const docViewerJs = fs.readFileSync(path.join(sidecarRoot, 'shared', 'doc_viewer.js'), 'utf8');
    const nativeJs = fs.readFileSync(path.join(sidecarRoot, 'native', 'native_enhancer.js'), 'utf8');

    const res = await cdp.evalAsync(`(async () => {
      document.body.innerHTML = \`
        <div id="root">
          <div data-testid="aux-pane-split" style="display:flex;width:1280px;height:780px">
            <div id="chat-col" style="width:520px">
              <a id="chat-link-2" href="file:///Users/alice/project/second.md">second.md</a>
              <a id="chat-link-3" href="file:///Users/alice/project/third.py">third.py</a>
            </div>
            <div style="flex:1;min-width:0">
              <div class="flex flex-col browser-hole-ancestor" style="height:100%;display:flex;flex-direction:column">
                <div id="native-tabbar" style="height:36px;display:flex"><div class="agy-aux-tab">Tab</div></div>
                <div id="native-content" style="flex:1;position:relative;display:flex;flex-direction:column">
                  <div class="group/file-row" style="height:34px;display:flex"><button data-testid="more-actions-overflow">...</button></div>
                  <div id="native-body" style="flex:1">
                    <div data-omni-aux-mounted="1" data-testid="ag-omni-aux-switcher">检视台视图 / 原始视图</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const movUri = 'file:///Users/alice/project/prores_alpha.mov';
      const mp4Uri = 'file:///Users/alice/project/direct_h264.mp4';
      const mdUri = 'file:///Users/alice/project/docs/readme.md';
      const secondUri = 'file:///Users/alice/project/second.md';
      const thirdUri = 'file:///Users/alice/project/third.py';

      const cid = '55555555-6666-7777-8888-999999999999';
      const listeners = new Set();
      const promotedIds = [];
      let state = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + movUri,
              tabs: [
                { id: 'file__' + movUri, isPreview: true, content: { type: 'fileView', fileView: { fileUri: movUri } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };

      const reduxStore = {
        getState: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          const pane = state.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/promoteTab') {
            const tab = pane.tabs.find((t) => t.id === action.payload?.tabId);
            if (tab && tab.isPreview) {
              tab.isPreview = false;
              promotedIds.push(tab.id);
            }
          } else if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload.tabId;
          } else if (action.type === 'sidePanelV2/setContent') {
            const uri = action.payload?.content?.fileView?.fileUri || '';
            const keepOpen = Boolean(action.payload?.keepOpen);
            const existing = pane.tabs.find((t) => t.content?.fileView?.fileUri === uri);
            if (existing) {
              pane.activeTabId = existing.id;
            } else {
              const previewIdx = !keepOpen ? pane.tabs.findIndex((t) => t.isPreview === true) : -1;
              const newTab = { id: 'file__' + uri, isPreview: !keepOpen, content: action.payload.content };
              if (previewIdx !== -1) {
                pane.tabs[previewIdx] = newTab;
              } else {
                pane.tabs.push(newTab);
              }
              pane.activeTabId = newTab.id;
            }
          }
          for (const fn of [...listeners]) fn();
        },
      };

      document.getElementById('chat-link-2').addEventListener('click', (e) => {
        e.preventDefault();
        reduxStore.dispatch({
          type: 'sidePanelV2/setContent',
          payload: { keepOpen: false, content: { type: 'fileView', fileView: { fileUri: secondUri } } },
        });
      });
      document.getElementById('chat-link-3').addEventListener('click', (e) => {
        e.preventDefault();
        reduxStore.dispatch({
          type: 'sidePanelV2/setContent',
          payload: { keepOpen: false, content: { type: 'fileView', fileView: { fileUri: thirdUri } } },
        });
      });

      const rootEl = document.getElementById('root');
      rootEl.__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: { memoizedProps: { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) }, child: null, sibling: null },
        sibling: null,
      };

      const mockSettings = {
        middleMode: 'bilateral_wheel',
        wheelTriggerButton: 'middle',
        tabMode: 'ae_tree',
        richDocPreviewEnabled: true,
        richDocAutoStrategy: 'auto_yield',
        preventPreviewTabOverwrite: true,
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true };
        if (req.action === 'getBoot') {
          res = { ok: true, version: '0.11.0', settings: mockSettings, session: mockSession };
        } else if (req.action === 'getBacklinks') {
          res = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          res = { ok: true, activePath: req.path, current: { path: req.path, title: 'item', isDirectory: false, children: [] }, ancestors: [], parent: null, categories: [] };
        } else if (req.action === 'probeVideo') {
          const isProres = String(req.path || '').endsWith('.mov');
          res = {
            ok: true,
            path: req.path,
            strategy: isProres ? 'transcode_cached' : 'direct',
            needsTranscode: isProres,
            hasAlpha: isProres,
            ffmpegAvailable: true,
          };
        } else if (req.action === 'prepareVideo') {
          res = {
            ok: true,
            format: 'video',
            formatLabel: 'MOV 视频',
            badge: 'MOV',
            path: req.path,
            title: req.path.split('/').pop(),
            autoRender: true,
            ffmpegAvailable: true,
            strategy: 'transcode_cached',
            strategyReason: '转码为侧边栏兼容 MP4',
            ready: true,
            preparing: false,
            streamUrl: 'data:video/mp4;base64,',
            videoMeta: { width: 960, height: 1080, duration: 15, durationText: '0:15', fps: 30, videoCodec: 'prores', hasAlpha: true },
            meta: { statsLabel: '960×1080 · PRORES' },
            warnings: [],
          };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      await new Promise((r) => setTimeout(r, 260));

      const stMov = window.__agAnchorWheel.getDebugState();
      const movPosixPath = stMov.activeFilePath;
      const movAutoTookOverCompanion = stMov.docOverlayVisible && stMov.activeDocFormat === 'video';
      const initialPreviewPromoted = promotedIds.includes('file__' + movUri);

      reduxStore.dispatch({
        type: 'sidePanelV2/setContent',
        payload: { keepOpen: true, content: { type: 'fileView', fileView: { fileUri: mp4Uri } } },
      });
      await new Promise((r) => setTimeout(r, 260));
      const mp4YieldedToCompanion = !window.__agAnchorWheel.getDebugState().docOverlayVisible;

      document.querySelector('#aw-companion-strip [data-aw-role="doc-preview-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const mp4OpenedManually = window.__agAnchorWheel.getDebugState().docOverlayVisible;
      window.__agAnchorWheel.onBackendSync({ settings: { ...mockSettings } });
      await new Promise((r) => setTimeout(r, 150));
      const mp4StayedOpenAfterSync = window.__agAnchorWheel.getDebugState().docOverlayVisible;

      const tabsBeforeChatClicks = state.sidePanelV2.conversationPanes[cid].tabs.length;
      document.getElementById('chat-link-2').click();
      await new Promise((r) => setTimeout(r, 120));
      const tabsAfterChatClick1 = state.sidePanelV2.conversationPanes[cid].tabs.length;
      document.getElementById('chat-link-3').click();
      await new Promise((r) => setTimeout(r, 120));
      const tabsAfterChatClick2 = state.sidePanelV2.conversationPanes[cid].tabs.length;

      reduxStore.dispatch({
        type: 'sidePanelV2/setContent',
        payload: { keepOpen: true, content: { type: 'fileView', fileView: { fileUri: mdUri } } },
      });
      document.getElementById('native-body').innerHTML = '<a id="rel-posix" href="../assets/banner.png">banner</a>';
      await new Promise((r) => setTimeout(r, 200));
      document.getElementById('rel-posix').click();
      await new Promise((r) => setTimeout(r, 150));
      const posixRelResolved = window.__agAnchorWheel.getDebugState().activeFilePath;

      return {
        movPosixPath,
        movAutoTookOverCompanion,
        initialPreviewPromoted,
        mp4YieldedToCompanion,
        mp4OpenedManually,
        mp4StayedOpenAfterSync,
        tabsBeforeChatClicks,
        tabsAfterChatClick1,
        tabsAfterChatClick2,
        posixRelResolved,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.movPosixPath, '/Users/alice/project/prores_alpha.mov');
    assert.equal(res.movAutoTookOverCompanion, true);
    assert.equal(res.initialPreviewPromoted, true);
    assert.equal(res.mp4YieldedToCompanion, true);
    assert.equal(res.mp4OpenedManually, true);
    assert.equal(res.mp4StayedOpenAfterSync, true);
    assert.equal(res.tabsBeforeChatClicks, 2);
    assert.equal(res.tabsAfterChatClick1, 3);
    assert.equal(res.tabsAfterChatClick2, 4);
    assert.equal(res.posixRelResolved, '/Users/alice/project/assets/banner.png');
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: Quicker anti-conflict modifier+mouse triggers, sensitivity presets, Escape-safe hotkey recorder, no hardcoded Alt+Q hijack, and hold-hotkey wheel release', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-anticonflict-test-'));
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
        '--no-first-run',
        '--no-default-browser-check',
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

    const res = await cdp.evalAsync(`(async () => {
      document.body.style.cssText = 'margin:0;padding:0;width:1100px;height:760px;';
      const cid = 'conv-anticonflict-01';
      const parentPath = 'C:/Users/demo/00_母页.md';
      const curPath = 'C:/Users/demo/01_正文.md';
      const childImg = 'C:/Users/demo/shot_a.png';
      const parentUri = 'file:///c%3A/Users/demo/00_%E6%AF%8D%E9%A1%B5.md';
      const curUri = 'file:///c%3A/Users/demo/01_%E6%AD%A3%E6%96%87.md';

      document.body.innerHTML = \`
        <div id="root">
          <div data-testid="aux-pane-split" style="display:flex;width:1100px;height:760px;">
            <div style="width:520px;height:760px;"></div>
            <div style="width:580px;height:760px;">
              <div class="flex flex-col browser-hole-ancestor" style="width:580px;height:760px;">
                <div class="agy-layout-vars shrink-0 flex items-center" style="height:36px;">
                  <div class="agy-aux-tab">01_正文.md</div>
                </div>
                <div class="flex-grow basis-0 overflow-hidden" style="height:700px;position:relative;">
                  <div id="crumb" data-uri="\${curUri}">01_正文.md</div>
                  <div id="blank-area" style="width:560px;height:500px;margin-top:20px;">
                    <p id="blank-p" style="padding:40px;">空白阅读区域</p>
                    <a id="doc-link" href="./shot_a.png">shot_a.png</a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const state = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + curUri,
              tabs: [
                { id: 'file__' + parentUri, isPreview: false, content: { type: 'fileView', fileView: { fileUri: parentUri, cascadeId: cid } } },
                { id: 'file__' + curUri, isPreview: false, content: { type: 'fileView', fileView: { fileUri: curUri, cascadeId: cid } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const listeners = new Set();
      const reduxStore = {
        getState: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          const pane = state.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/setContent') {
            const uri = action.payload?.content?.fileView?.fileUri || '';
            const id = action.payload.tabId || ('file__' + uri);
            if (!pane.tabs.some((t) => t.id === id)) pane.tabs.push({ id, content: action.payload.content });
            if (!action.payload.background) pane.activeTabId = id;
          } else if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload.tabId;
          }
          for (const fn of listeners) fn();
        },
      };
      document.getElementById('root').__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: { memoizedProps: { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) }, child: null, sibling: null },
        sibling: null,
      };

      let mockSettings = {
        middleMode: 'bilateral_wheel',
        wheelTriggerButton: 'right',
        wheelTriggerModifier: 'alt',
        wheelHoldSensitivity: 'balanced',
        tabTriggerEnabled: true,
        tabMode: 'ae_tree',
        tabCustomHotkey: 'Tab',
        tabTriggerAction: 'toggle',
        tabCloseOnSelect: false,
        parentDirection: 'left',
        hoverPreviewEnabled: false,
        autoCheckUpdates: false,
      };
      const mockSession = {
        groups: [{ id: 'g1', anchorPath: parentPath, anchorTitle: '00_母页.md', children: [{ path: curPath, title: '01_正文.md' }] }],
        activeGroupId: 'g1',
        history: { entries: [], index: -1 },
        recentlyEvicted: [],
        lineage: { parentByKey: { [curPath.toLowerCase()]: { parentPath, parentTitle: '00_母页.md', parentKey: parentPath.toLowerCase() } } },
      };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let resp = { ok: true };
        if (req.action === 'getBoot') {
          resp = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, session: mockSession };
        } else if (req.action === 'updateSettings') {
          mockSettings = { ...mockSettings, ...(req.settings || {}) };
          resp = { ok: true, settings: mockSettings };
        } else if (req.action === 'getBacklinks') {
          resp = { ok: true, path: req.path, backlinks: [], outlinks: [{ label: 'shot_a.png', resolvedPath: childImg, exists: true }] };
        } else if (req.action === 'getNavContext') {
          resp = {
            ok: true,
            activePath: req.path,
            parentDirection: mockSettings.parentDirection,
            childSourceScope: 'opened_and_outlinks',
            current: { path: req.path, title: '01_正文.md', isDirectory: false, children: [{ path: childImg, title: 'shot_a.png', isOpenedTab: false }] },
            parent: { path: parentPath, title: '00_母页.md', isDirectory: false },
            ancestors: [{ path: parentPath, title: '00_母页.md', isDirectory: false, siblings: [] }],
            categories: [{ id: 'image', label: '图片', items: [{ path: childImg, title: 'shot_a.png', isOpenedTab: false }] }],
            totalCurrentChildren: 1,
          };
        } else if (req.action === 'sessionOp') {
          resp = { ok: true, session: mockSession };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, resp), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      await new Promise((r) => setTimeout(r, 200));
      const blank = document.getElementById('blank-p');
      const rect = blank.getBoundingClientRect();
      const bx = Math.round(rect.left + 120);
      const by = Math.round(rect.top + 30);

      // 1. No hardcoded Alt+Q hijack when tabCustomHotkey is 'Tab'
      const altQEv = new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', altKey: true, bubbles: true, cancelable: true });
      window.dispatchEvent(altQEv);
      await new Promise((r) => setTimeout(r, 40));
      const altQNotHijacked = !altQEv.defaultPrevented && !window.__agAnchorWheel.getDebugState().wheelOpen;

      // 2. Modifier + Mouse (Alt + Right): bare Right drag MUST NOT open wheel, bare Middle MUST NOT preventDefault
      const bareMid = new MouseEvent('mousedown', { button: 1, clientX: bx, clientY: by, bubbles: true, cancelable: true });
      blank.dispatchEvent(bareMid);
      const bareMiddleUntouched = !bareMid.defaultPrevented;

      blank.dispatchEvent(new PointerEvent('pointerdown', { button: 2, buttons: 2, clientX: bx, clientY: by, bubbles: true, cancelable: true }));
      document.dispatchEvent(new PointerEvent('pointermove', { button: 2, buttons: 2, clientX: bx + 20, clientY: by, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 180));
      const bareRightDidNotOpen = !window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 2, buttons: 0, clientX: bx + 20, clientY: by, bubbles: true, cancelable: true }));

      // Alt + Right hold opens wheel and suppresses contextmenu on release
      blank.dispatchEvent(new PointerEvent('pointerdown', { button: 2, buttons: 2, altKey: true, clientX: bx, clientY: by, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 175));
      const altRightOpened = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 2, buttons: 0, altKey: true, clientX: bx, clientY: by, bubbles: true, cancelable: true }));
      const ctxAfterAltRight = new MouseEvent('contextmenu', { button: 2, clientX: bx, clientY: by, bubbles: true, cancelable: true });
      blank.dispatchEvent(ctxAfterAltRight);
      const altRightSuppressedCtx = ctxAfterAltRight.defaultPrevented;

      // 3. Sensitivity 'safe' prevents small 9px jitter on bare right-click, while 20px opens; Shift+Right passes contextmenu through on breadcrumb
      mockSettings = { ...mockSettings, wheelTriggerButton: 'right', wheelTriggerModifier: 'none', wheelHoldSensitivity: 'safe' };
      window.__agAnchorWheel.onBackendSync({ settings: mockSettings });
      await new Promise((r) => setTimeout(r, 50));

      blank.dispatchEvent(new PointerEvent('pointerdown', { button: 2, buttons: 2, clientX: bx, clientY: by, bubbles: true, cancelable: true }));
      document.dispatchEvent(new PointerEvent('pointermove', { button: 2, buttons: 2, clientX: bx + 9, clientY: by, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 60));
      const safeIgnoredJitter = !window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointermove', { button: 2, buttons: 2, clientX: bx + 20, clientY: by, bubbles: true, cancelable: true }));
      const safeOpenedOnDeliberateDrag = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 2, buttons: 0, clientX: bx + 20, clientY: by, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 320));

      // Shift + Right on breadcrumb escapes custom explorer menu to preserve host native menu
      const shiftCtx = new MouseEvent('contextmenu', { button: 2, shiftKey: true, clientX: bx, clientY: 50, bubbles: true, cancelable: true });
      document.getElementById('crumb').dispatchEvent(shiftCtx);
      const shiftRightEscapedNativeMenu = !shiftCtx.defaultPrevented;

      // 4. Modified Left (Alt + Left) for trackpads/no-middle-button mice
      mockSettings = { ...mockSettings, wheelTriggerButton: 'left', wheelTriggerModifier: 'alt', wheelHoldSensitivity: 'fast' };
      window.__agAnchorWheel.onBackendSync({ settings: mockSettings });
      await new Promise((r) => setTimeout(r, 50));
      blank.dispatchEvent(new PointerEvent('pointerdown', { button: 0, buttons: 1, altKey: true, clientX: bx, clientY: by, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 90));
      const altLeftOpened = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 0, buttons: 0, altKey: true, clientX: bx, clientY: by, bubbles: true, cancelable: true }));
      const clickAfterAltLeft = new MouseEvent('click', { button: 0, clientX: bx, clientY: by, bubbles: true, cancelable: true });
      blank.dispatchEvent(clickAfterAltLeft);
      const altLeftSuppressedClick = clickAfterAltLeft.defaultPrevented;

      // 5. Settings modal hotkey recorder (reject bare letter, Esc cancels recording WITHOUT closing modal, record Backquote + hold action)
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const recBtn = document.getElementById('aw-sm-hotkey-rec');
      recBtn.click();
      // Bare letter 'a' should be rejected and keep recording
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
      const stillRecordingAfterBareLetter = recBtn.getAttribute('data-recording') === '1';
      // Escape cancels recording while keeping settings modal open
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      const escKeptModalOpen = window.__agAnchorWheel.getDebugState().settingsOpen && recBtn.getAttribute('data-recording') === '0';
      // Record Backquote (even under Chinese IME where ev.key === '·')
      recBtn.click();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '·', code: 'Backquote', bubbles: true, cancelable: true }));
      const recordedLabel = recBtn.textContent;
      // Switch hotkey view to bilateral_wheel and action to hold, then save
      const tabModeSel = document.getElementById('aw-sm-tab-mode');
      tabModeSel.value = 'bilateral_wheel';
      tabModeSel.dispatchEvent(new Event('change'));
      document.querySelector('[data-aw-tab-action="hold"]').click();
      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 100));

      // 6. Hold-hotkey bilateral wheel: move cursor -> hold Backquote (repeat ignored) -> slide left to parent -> release Backquote -> navigates to parent!
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: bx + 80, clientY: by + 120, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '·', code: 'Backquote', bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '·', code: 'Backquote', repeat: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const holdHotkeyOpenedWheel = window.__agAnchorWheel.getDebugState().bilateralOpen;
      const stageRect = document.querySelector('.aw-bi-stage')?.getBoundingClientRect();
      const stageCenterX = stageRect ? stageRect.left + stageRect.width / 2 : bx + 80;
      const stageCenterY = stageRect ? stageRect.top + stageRect.height / 2 : by + 120;
      // Slide left onto parent arc (parentDirection === 'left')
      document.dispatchEvent(new PointerEvent('pointermove', { clientX: stageCenterX - 95, clientY: stageCenterY, bubbles: true }));
      // Release Backquote -> commits parent navigation and closes wheel!
      document.dispatchEvent(new KeyboardEvent('keyup', { key: '·', code: 'Backquote', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 120));
      const holdHotkeyCommittedParent =
        !window.__agAnchorWheel.getDebugState().bilateralOpen &&
        window.__agAnchorWheel.getDebugState().activeFilePath.endsWith('00_母页.md');

      // 7. Combo hold-hotkey (Alt+E): releasing Alt first still closes cleanly without getting stuck
      mockSettings = { ...mockSettings, tabCustomHotkey: 'Alt+E', tabTriggerAction: 'hold', tabMode: 'bilateral_wheel' };
      window.__agAnchorWheel.onBackendSync({ settings: mockSettings });
      await new Promise((r) => setTimeout(r, 40));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', code: 'KeyE', altKey: true, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const comboOpened = window.__agAnchorWheel.getDebugState().bilateralOpen;
      document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', code: 'AltLeft', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const comboClosedOnModRelease = !window.__agAnchorWheel.getDebugState().bilateralOpen;

      return {
        altQNotHijacked,
        bareMiddleUntouched,
        bareRightDidNotOpen,
        altRightOpened,
        altRightSuppressedCtx,
        safeIgnoredJitter,
        safeOpenedOnDeliberateDrag,
        shiftRightEscapedNativeMenu,
        altLeftOpened,
        altLeftSuppressedClick,
        stillRecordingAfterBareLetter,
        escKeptModalOpen,
        recordedLabel,
        holdHotkeyOpenedWheel,
        holdHotkeyCommittedParent,
        comboOpened,
        comboClosedOnModRelease,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.altQNotHijacked, true);
    assert.equal(res.bareMiddleUntouched, true);
    assert.equal(res.bareRightDidNotOpen, true);
    assert.equal(res.altRightOpened, true);
    assert.equal(res.altRightSuppressedCtx, true);
    assert.equal(res.safeIgnoredJitter, true);
    assert.equal(res.safeOpenedOnDeliberateDrag, true);
    assert.equal(res.shiftRightEscapedNativeMenu, true);
    assert.equal(res.altLeftOpened, true);
    assert.equal(res.altLeftSuppressedClick, true);
    assert.equal(res.stillRecordingAfterBareLetter, true);
    assert.equal(res.escKeptModalOpen, true);
    assert.equal(res.recordedLabel, '` ~');
    assert.equal(res.holdHotkeyOpenedWheel, true);
    assert.equal(res.holdHotkeyCommittedParent, true);
    assert.equal(res.comboOpened, true);
    assert.equal(res.comboClosedOnModRelease, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: opt-in main-chat 5-direction layout wheel (default off, input/control guards, left/right/overview control, and modifier reuse)', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-layoutwheel-test-'));
  const profileDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');
  const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'nav_shared.js'), 'utf8');
  const entityActionsJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'entity_actions.js'), 'utf8');
  const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'radial_wheel.js'), 'utf8');
  const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'bilateral_wheel.js'), 'utf8');
  const layoutWheelJs = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'layout_wheel.js'), 'utf8');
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
        '--no-first-run',
        '--no-default-browser-check',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--window-size=1280,820',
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

    const res = await cdp.evalAsync(`(async () => {
      document.body.style.cssText = 'margin:0;padding:0;width:1280px;height:820px;overflow:hidden;';
      const cid = '11111111-1111-4111-8111-111111111111';
      const cid2 = '22222222-2222-4222-8222-222222222222';
      const curUri = 'file:///c%3A/Users/demo/note.md';

      document.body.innerHTML = \`
        <div id="root" style="width:1280px;height:820px;position:relative;">
          <button id="top-left-sb-btn" data-testid="sidebar-toggle" style="position:fixed;left:310px;top:36px;width:28px;height:28px;">L</button>
          <button id="fallback-aux-btn" data-testid="toggle-aux-sidebar" style="position:fixed;left:400px;top:36px;width:28px;height:28px;">R</button>
          <button id="fallback-ov-btn" data-testid="toggle-overview-panel" style="position:fixed;left:440px;top:36px;width:28px;height:28px;">O</button>
          <div id="left-sidebar-col" style="position:fixed;left:0;top:72px;width:220px;height:740px;">
            <div data-testid="conversation-row-sidebar" style="height:36px;">对话行</div>
            <div id="left-sidebar-blank" style="height:240px;">左栏下方空白</div>
          </div>
          <div data-testid="aux-pane-split" style="display:flex;width:1280px;height:820px;">
            <div style="width:760px;height:820px;display:flex;flex-direction:column;">
              <div data-testid="conversation-view" data-cascade-id="\${cid}" style="width:760px;height:740px;margin-top:75px;position:relative;">
                <div id="chat-blank" style="width:740px;height:300px;padding:40px;overflow-y:scroll;box-sizing:border-box;">
                  <div style="height:900px;">
                    <span id="chat-selectable-text">主对话可划选文本</span>
                  </div>
                </div>
                <div id="chat-pane-2" data-cascade-id="\${cid2}" style="margin-left:260px;width:300px;height:60px;">分屏副会话</div>
                <div id="chat-xterm" class="xterm" style="width:160px;height:36px;">终端区域</div>
                <iframe id="chat-iframe" style="width:160px;height:36px;border:0;"></iframe>
                <div id="chat-resizer" role="separator" style="width:12px;height:36px;"></div>
                <button id="chat-action-btn" type="button" style="width:80px;height:28px;">消息按钮</button>
                <div data-testid="overview-panel" id="ov-panel" style="width:200px;height:40px;">概览浮层内容</div>
                <div data-testid="agent-input-box" id="chat-input-wrap" style="width:680px;height:80px;">
                  <textarea id="chat-textarea">输入测试</textarea>
                </div>
              </div>
            </div>
            <div style="width:520px;height:820px;">
              <div class="flex flex-col browser-hole-ancestor" style="width:520px;height:820px;">
                <div class="agy-layout-vars shrink-0 flex items-center" style="height:36px;">
                  <div class="agy-aux-tab">note.md</div>
                  <button id="right-decoy-sb-btn" data-testid="sidebar-toggle" style="width:28px;height:28px;">Decoy</button>
                </div>
                <div class="flex-grow basis-0 overflow-hidden" style="height:760px;position:relative;">
                  <div id="right-blank" data-uri="\${curUri}" style="width:500px;height:500px;">右侧文档正文</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const state = {
        sideBar: { isOpen: true },
        layout: { isSidePanelMaximized: false },
        sidePanel: {
          conversationPanes: {
            [cid]: { isPaneOpen: true, activeTabId: 'file__' + curUri, tabs: [] },
            [cid2]: { isPaneOpen: false, activeTabId: '', tabs: [] },
          },
        },
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + curUri,
              tabs: [{ id: 'file__' + curUri, isPreview: false, content: { type: 'fileView', fileView: { fileUri: curUri, cascadeId: cid } } }],
            },
            [cid2]: { activeTabId: '', tabs: [] },
          },
          overviewPanelOpen: { [cid]: false, [cid2]: false },
        },
      };
      let topLeftClicks = 0;
      let decoyClicks = 0;
      let fallbackAuxClicks = 0;
      let fallbackOvClicks = 0;
      let ignoreReduxActions = false;

      document.getElementById('top-left-sb-btn').addEventListener('click', () => {
        topLeftClicks++;
        state.sideBar.isOpen = !state.sideBar.isOpen;
      });
      document.getElementById('right-decoy-sb-btn').addEventListener('click', () => {
        decoyClicks++;
      });
      document.getElementById('fallback-aux-btn').addEventListener('click', () => {
        fallbackAuxClicks++;
        state.sidePanel.conversationPanes[cid].isPaneOpen = !state.sidePanel.conversationPanes[cid].isPaneOpen;
      });
      document.getElementById('fallback-ov-btn').addEventListener('click', () => {
        fallbackOvClicks++;
        state.sidePanelV2.overviewPanelOpen[cid] = !state.sidePanelV2.overviewPanelOpen[cid];
      });

      const listeners = new Set();
      const reduxStore = {
        getState: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (action) => {
          if (ignoreReduxActions) return;
          if (action.type === 'sidePanel/setSidePanelOpen') {
            const targetCid = action.payload?.treeId?.cascadeId || cid;
            if (state.sidePanel.conversationPanes[targetCid]) {
              state.sidePanel.conversationPanes[targetCid].isPaneOpen = Boolean(action.payload?.isOpen);
            }
          } else if (action.type === 'sidePanelV2/setOverviewPanelOpen') {
            state.sidePanelV2.overviewPanelOpen[action.payload.cascadeId] = Boolean(action.payload.open);
          } else if (action.type === 'layout/setSidePanelMaximized') {
            state.layout.isSidePanelMaximized = Boolean(action.payload);
          }
          for (const fn of listeners) fn();
        },
      };
      document.getElementById('root').__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: { memoizedProps: { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) }, child: null, sibling: null },
        sibling: null,
      };

      let mockSettings = {
        middleMode: 'bilateral_wheel',
        wheelTriggerButton: 'middle',
        wheelTriggerModifier: 'none',
        wheelHoldSensitivity: 'fast',
        mainChatLayoutWheelEnabled: false, // default OFF
        tabTriggerEnabled: true,
        tabMode: 'ae_tree',
        tabCustomHotkey: 'Tab',
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let resp = { ok: true };
        if (req.action === 'getBoot') resp = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, session: mockSession };
        else if (req.action === 'updateSettings') {
          mockSettings = { ...mockSettings, ...(req.settings || {}) };
          resp = { ok: true, settings: mockSettings };
        } else if (req.action === 'getBacklinks') resp = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        else if (req.action === 'getNavContext') {
          resp = { ok: true, activePath: req.path, current: { path: req.path, title: 'note.md', children: [] }, ancestors: [], parent: null, categories: [], totalCurrentChildren: 0 };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, resp), 0);
      };

      window.__agAnchorWheelBoot = { version: ${JSON.stringify(PLUGIN_VERSION)}, settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(layoutWheelJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      await new Promise((r) => setTimeout(r, 180));
      const chatBlank = document.getElementById('chat-blank');
      const cx = 360;
      const cy = 320;

      // 1. Default OFF: middle hold in main chat MUST NOT open layout wheel
      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 100));
      const offDidNotOpen = !window.__agAnchorWheel.getDebugState().layoutWheelOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 1, buttons: 0, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));

      // 2. Enable via Settings modal fold, verify direction legend appears AND trigger row stays un-dimmed when middleMode === 'off'
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      document.getElementById('aw-sm-adv-trigger').open = true;
      const mapHiddenBefore = Boolean(document.getElementById('aw-sm-main-layout-map')?.hidden);
      const chk = document.getElementById('aw-sm-main-layout-wheel');
      chk.checked = true;
      chk.dispatchEvent(new Event('change', { bubbles: true }));
      const mapVisibleAfter = !document.getElementById('aw-sm-main-layout-map')?.hidden;
      const midSel = document.getElementById('aw-sm-middle');
      midSel.value = 'off';
      midSel.dispatchEvent(new Event('change', { bubbles: true }));
      const triggerRowUndimmedWhenOnlyMainLayout = document.getElementById('aw-sm-row-trigger-btn')?.getAttribute('data-dim') === '0';
      midSel.value = 'bilateral_wheel';
      midSel.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 80));

      // 3. Guards: input box, chat button, overview panel, xterm, iframe, resizer, left-sidebar blank & scrollbar MUST NOT trigger layout wheel
      const tryBlocked = async (el, customPos = null) => {
        const r = el.getBoundingClientRect();
        const x = customPos ? customPos.x : Math.round(r.left + Math.min(12, Math.max(2, r.width / 2)));
        const y = customPos ? customPos.y : Math.round(r.top + Math.min(12, Math.max(2, r.height / 2)));
        el.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        await new Promise((res2) => setTimeout(res2, 95));
        const opened = window.__agAnchorWheel.getDebugState().layoutWheelOpen;
        document.dispatchEvent(new PointerEvent('pointerup', { button: 1, buttons: 0, clientX: x, clientY: y, bubbles: true, cancelable: true }));
        return opened;
      };
      const blockedInput = !(await tryBlocked(document.getElementById('chat-textarea')));
      const blockedBtn = !(await tryBlocked(document.getElementById('chat-action-btn')));
      const blockedOv = !(await tryBlocked(document.getElementById('ov-panel')));
      const blockedXterm = !(await tryBlocked(document.getElementById('chat-xterm')));
      const blockedIframe = !(await tryBlocked(document.getElementById('chat-iframe')));
      const blockedResizer = !(await tryBlocked(document.getElementById('chat-resizer')));
      const blockedLeftSidebarBlank = !(await tryBlocked(document.getElementById('left-sidebar-blank')));
      const cbRect = chatBlank.getBoundingClientRect();
      const sbWidth = cbRect.width - chatBlank.clientWidth;
      const blockedScrollbar = sbWidth >= 4
        ? !(await tryBlocked(chatBlank, { x: Math.round(cbRect.right - 2), y: Math.round(cbRect.top + 60) }))
        : true;

      const rightBlank = document.getElementById('right-blank');
      const rr = rightBlank.getBoundingClientRect();
      rightBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: rr.left + 120, clientY: rr.top + 120, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 95));
      const rightPaneOpenedDocNotLayout = window.__agAnchorWheel.getDebugState().bilateralOpen && !window.__agAnchorWheel.getDebugState().layoutWheelOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 1, buttons: 0, clientX: rr.left + 120, clientY: rr.top + 120, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));

      // Helper to perform a hold-drag-release gesture at a target polar angle (deg: 0=up, 90=right, 180=down, 270=left)
      async function swipeLayoutAngle(deg, dist = 95, btn = 1, extra = {}, targetEl = chatBlank, originX = cx, originY = cy) {
        const rad = ((deg - 90) * Math.PI) / 180;
        targetEl.dispatchEvent(new PointerEvent('pointerdown', { button: btn, buttons: btn === 2 ? 2 : 4, clientX: originX, clientY: originY, bubbles: true, cancelable: true, ...extra }));
        await new Promise((r) => setTimeout(r, 95));
        const opened = window.__agAnchorWheel.getDebugState().layoutWheelOpen;
        const tx = Math.round(originX + dist * Math.cos(rad));
        const ty = Math.round(originY + dist * Math.sin(rad));
        document.dispatchEvent(new PointerEvent('pointermove', { button: btn, buttons: btn === 2 ? 2 : 4, clientX: tx, clientY: ty, bubbles: true, ...extra }));
        document.dispatchEvent(new PointerEvent('pointerup', { button: btn, buttons: 0, clientX: tx, clientY: ty, bubbles: true, cancelable: true, ...extra }));
        await new Promise((r) => setTimeout(r, 40));
        return opened;
      }

      // 4a. Top-Left (330 deg): collapse left sidebar (wide left button at x=310, idempotent on 2nd swipe)
      const op1 = await swipeLayoutAngle(330);
      const leftAfterCollapse = state.sideBar.isOpen;
      await swipeLayoutAngle(330);
      const leftIdempotent = state.sideBar.isOpen === false && topLeftClicks === 1 && decoyClicks === 0;

      // 4a-bis. Verify CSS animation cascade does NOT override redundant node dimming!
      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 420)); // allow awStaggerBloom (240ms + delay) to settle
      const redundantNode = document.querySelector('.aw-layout-node[data-layout-action="collapse_left"]');
      const redundantOpacity = redundantNode ? parseFloat(getComputedStyle(redundantNode).opacity) : 1;
      const redundantNodeActuallyDimmed = redundantNode?.getAttribute('data-redundant') === '1' && redundantOpacity < 0.7;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 1, buttons: 0, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));

      // 4b. Top-Right (45 deg): expand left sidebar
      await swipeLayoutAngle(45);
      const leftAfterExpand = state.sideBar.isOpen;

      // 4c. Bottom-Left (210 deg): expand overview panel
      await swipeLayoutAngle(210);
      const overviewAfterExpand = state.sidePanelV2.overviewPanelOpen[cid];

      // 4d. Mid-Left (270 deg): expand right sidebar AND auto-close overview panel!
      state.sidePanel.conversationPanes[cid].isPaneOpen = false;
      await swipeLayoutAngle(270);
      const rightExpandedAndOverviewClosed = state.sidePanel.conversationPanes[cid].isPaneOpen === true && state.sidePanelV2.overviewPanelOpen[cid] === false;

      // 4e. Bottom-Right (135 deg): collapse right sidebar AND close overview if overview is open!
      state.sidePanelV2.overviewPanelOpen[cid] = true;
      await swipeLayoutAngle(135);
      const rightAndOverviewCollapsed = state.sidePanel.conversationPanes[cid].isPaneOpen === false && state.sidePanelV2.overviewPanelOpen[cid] === false;

      // 4f. Bottom-Left twice: open overview -> close overview directly
      await swipeLayoutAngle(210);
      const ovReopened = state.sidePanelV2.overviewPanelOpen[cid] === true;
      await swipeLayoutAngle(210);
      const ovToggledOff = state.sidePanelV2.overviewPanelOpen[cid] === false;

      // 4g. Edge-clamped spawn (x=30): stationary release MUST cancel; dragging left to wall (x=2) MUST execute expand_right
      state.sidePanel.conversationPanes[cid].isPaneOpen = false;
      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: 30, clientY: 220, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 95));
      document.dispatchEvent(new PointerEvent('pointerup', { button: 1, buttons: 0, clientX: 30, clientY: 220, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const clampedStationaryCanceled = state.sidePanel.conversationPanes[cid].isPaneOpen === false;

      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: 30, clientY: 220, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 95));
      document.dispatchEvent(new PointerEvent('pointermove', { button: 1, buttons: 4, clientX: 2, clientY: 220, bubbles: true }));
      document.dispatchEvent(new PointerEvent('pointerup', { button: 1, buttons: 0, clientX: 2, clientY: 220, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const clampedEdgeWallSelectedExpandRight = state.sidePanel.conversationPanes[cid].isPaneOpen === true;

      // 4h. Multi-convo split pane isolation: swiping inside pane 2 targets cid2 without touching cid1
      const pane2 = document.getElementById('chat-pane-2');
      const p2r = pane2.getBoundingClientRect();
      await swipeLayoutAngle(210, 95, 1, {}, pane2, Math.round(p2r.left + 80), Math.round(p2r.top + 30));
      const multiConvoPane2Isolated = state.sidePanelV2.overviewPanelOpen[cid2] === true && state.sidePanelV2.overviewPanelOpen[cid] === false;

      // 4i. Redux silent-ignore fallback: when Redux ignores action types without throwing, DOM toggle buttons MUST be clicked!
      state.sidePanel.conversationPanes[cid].isPaneOpen = false;
      state.sidePanelV2.overviewPanelOpen[cid] = false;
      ignoreReduxActions = true;
      await swipeLayoutAngle(270);
      await swipeLayoutAngle(210);
      ignoreReduxActions = false;
      const reduxSilentFallbackClickedDom = fallbackAuxClicks === 1 && fallbackOvClicks === 1 && state.sidePanel.conversationPanes[cid].isPaneOpen === true && state.sidePanelV2.overviewPanelOpen[cid] === true;

      // 4j. Pre-open hold cancellation via pointercancel & window.blur
      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
      document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 110));
      const pointerCancelAbortedHold = !window.__agAnchorWheel.getDebugState().layoutWheelOpen;

      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 1, buttons: 4, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 20));
      window.dispatchEvent(new Event('blur'));
      await new Promise((r) => setTimeout(r, 110));
      const blurAbortedHold = !window.__agAnchorWheel.getDebugState().layoutWheelOpen;

      // 4k. Bare right-click guards: active text selection passthrough & macOS immediate contextmenu cancellation
      mockSettings = { ...mockSettings, middleMode: 'off', wheelTriggerButton: 'right', wheelTriggerModifier: 'none' };
      window.__agAnchorWheel.onBackendSync({ settings: mockSettings });
      await new Promise((r) => setTimeout(r, 30));
      const selText = document.getElementById('chat-selectable-text');
      const range = document.createRange();
      range.selectNodeContents(selText);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 2, buttons: 2, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 110));
      const selectionRightClickPassedThrough = !window.__agAnchorWheel.getDebugState().layoutWheelOpen;
      document.dispatchEvent(new PointerEvent('pointerup', { button: 2, buttons: 0, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      sel.removeAllRanges();

      // macOS race: contextmenu fires immediately on mousedown before holdMs completes -> cancels holdTimer!
      chatBlank.dispatchEvent(new PointerEvent('pointerdown', { button: 2, buttons: 2, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      chatBlank.dispatchEvent(new MouseEvent('contextmenu', { button: 2, clientX: cx, clientY: cy, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 115));
      const macContextMenuCanceledHold = !window.__agAnchorWheel.getDebugState().layoutWheelOpen;

      // 4l. Works when right-pane middleMode is 'off', respecting Alt + Right modifier and suppressing contextmenu!
      state.sidePanel.conversationPanes[cid].isPaneOpen = false;
      mockSettings = { ...mockSettings, middleMode: 'off', wheelTriggerButton: 'right', wheelTriggerModifier: 'alt' };
      window.__agAnchorWheel.onBackendSync({ settings: mockSettings });
      await new Promise((r) => setTimeout(r, 40));
      const altRightLayoutOpened = await swipeLayoutAngle(270, 95, 2, { altKey: true });
      const ctxEv = new MouseEvent('contextmenu', { button: 2, clientX: cx, clientY: cy, bubbles: true, cancelable: true });
      chatBlank.dispatchEvent(ctxEv);
      const altRightLayoutSuppressedCtx = ctxEv.defaultPrevented && state.sidePanel.conversationPanes[cid].isPaneOpen === true;

      // 4m. Custom 5-direction slot editing in Settings modal: smart auto-swap, none/toggle_right execution, and Reset button
      mockSettings = { ...mockSettings, middleMode: 'bilateral_wheel', wheelTriggerButton: 'middle', wheelTriggerModifier: 'none' };
      window.__agAnchorWheel.onBackendSync({ settings: mockSettings });
      await new Promise((r) => setTimeout(r, 30));
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      document.getElementById('aw-sm-adv-trigger').open = true;
      const resetBtnBefore = Boolean(document.getElementById('aw-sm-layout-slots-reset')?.hidden);
      const selTL = document.querySelector('.aw-layout-slot-sel[data-aw-layout-slot="top_left"]');
      const selTR = document.querySelector('.aw-layout-slot-sel[data-aw-layout-slot="top_right"]');
      const selML = document.querySelector('.aw-layout-slot-sel[data-aw-layout-slot="mid_left"]');
      const selBR = document.querySelector('.aw-layout-slot-sel[data-aw-layout-slot="bottom_right"]');
      // Change top_left to expand_left -> top_right MUST auto-swap to collapse_left!
      selTL.value = 'expand_left';
      selTL.dispatchEvent(new Event('change', { bubbles: true }));
      const autoSwappedTopRight = selTR.value === 'collapse_left';
      const resetBtnVisibleAfterCustom = !document.getElementById('aw-sm-layout-slots-reset')?.hidden;
      // Assign mid_left -> toggle_right, bottom_right -> none
      selML.value = 'toggle_right';
      selML.dispatchEvent(new Event('change', { bubbles: true }));
      selBR.value = 'none';
      selBR.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 80));

      // Verify customized wheel directions actually execute the new actions!
      state.sideBar.isOpen = false;
      await swipeLayoutAngle(330); // top_left now expands left!
      const customTopLeftExpandedLeft = state.sideBar.isOpen === true;

      state.sidePanel.conversationPanes[cid].isPaneOpen = true;
      state.sidePanelV2.overviewPanelOpen[cid] = false;
      await swipeLayoutAngle(135); // bottom_right is 'none' -> must do nothing!
      const customNoneDidNothing = state.sidePanel.conversationPanes[cid].isPaneOpen === true;

      await swipeLayoutAngle(270); // mid_left is 'toggle_right' -> closes right
      const toggleRightClosed = state.sidePanel.conversationPanes[cid].isPaneOpen === false;
      await swipeLayoutAngle(270); // mid_left is 'toggle_right' -> reopens right
      const toggleRightReopened = state.sidePanel.conversationPanes[cid].isPaneOpen === true;

      // Reset to defaults via Settings modal reset button
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      document.getElementById('aw-sm-adv-trigger').open = true;
      document.getElementById('aw-sm-layout-slots-reset')?.click();
      const resetRestoredDefault =
        document.querySelector('.aw-layout-slot-sel[data-aw-layout-slot="top_left"]')?.value === 'collapse_left' &&
        document.querySelector('.aw-layout-slot-sel[data-aw-layout-slot="mid_left"]')?.value === 'expand_right' &&
        Boolean(document.getElementById('aw-sm-layout-slots-reset')?.hidden);
      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 60));

      return {
        offDidNotOpen,
        mapHiddenBefore,
        mapVisibleAfter,
        triggerRowUndimmedWhenOnlyMainLayout,
        blockedInput,
        blockedBtn,
        blockedOv,
        blockedXterm,
        blockedIframe,
        blockedResizer,
        blockedLeftSidebarBlank,
        blockedScrollbar,
        rightPaneOpenedDocNotLayout,
        op1,
        leftAfterCollapse,
        leftIdempotent,
        redundantNodeActuallyDimmed,
        leftAfterExpand,
        overviewAfterExpand,
        rightExpandedAndOverviewClosed,
        rightAndOverviewCollapsed,
        ovReopened,
        ovToggledOff,
        clampedStationaryCanceled,
        clampedEdgeWallSelectedExpandRight,
        multiConvoPane2Isolated,
        reduxSilentFallbackClickedDom,
        pointerCancelAbortedHold,
        blurAbortedHold,
        selectionRightClickPassedThrough,
        macContextMenuCanceledHold,
        altRightLayoutOpened,
        altRightLayoutSuppressedCtx,
        resetBtnBefore,
        autoSwappedTopRight,
        resetBtnVisibleAfterCustom,
        customTopLeftExpandedLeft,
        customNoneDidNothing,
        toggleRightClosed,
        toggleRightReopened,
        resetRestoredDefault,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.offDidNotOpen, true);
    assert.equal(res.mapHiddenBefore, true);
    assert.equal(res.mapVisibleAfter, true);
    assert.equal(res.triggerRowUndimmedWhenOnlyMainLayout, true);
    assert.equal(res.blockedInput, true);
    assert.equal(res.blockedBtn, true);
    assert.equal(res.blockedOv, true);
    assert.equal(res.blockedXterm, true);
    assert.equal(res.blockedIframe, true);
    assert.equal(res.blockedResizer, true);
    assert.equal(res.blockedLeftSidebarBlank, true);
    assert.equal(res.blockedScrollbar, true);
    assert.equal(res.rightPaneOpenedDocNotLayout, true);
    assert.equal(res.op1, true);
    assert.equal(res.leftAfterCollapse, false);
    assert.equal(res.leftIdempotent, true);
    assert.equal(res.redundantNodeActuallyDimmed, true);
    assert.equal(res.leftAfterExpand, true);
    assert.equal(res.overviewAfterExpand, true);
    assert.equal(res.rightExpandedAndOverviewClosed, true);
    assert.equal(res.rightAndOverviewCollapsed, true);
    assert.equal(res.ovReopened, true);
    assert.equal(res.ovToggledOff, true);
    assert.equal(res.clampedStationaryCanceled, true);
    assert.equal(res.clampedEdgeWallSelectedExpandRight, true);
    assert.equal(res.multiConvoPane2Isolated, true);
    assert.equal(res.reduxSilentFallbackClickedDom, true);
    assert.equal(res.pointerCancelAbortedHold, true);
    assert.equal(res.blurAbortedHold, true);
    assert.equal(res.selectionRightClickPassedThrough, true);
    assert.equal(res.macContextMenuCanceledHold, true);
    assert.equal(res.altRightLayoutOpened, true);
    assert.equal(res.altRightLayoutSuppressedCtx, true);
    assert.equal(res.resetBtnBefore, true);
    assert.equal(res.autoSwappedTopRight, true);
    assert.equal(res.resetBtnVisibleAfterCustom, true);
    assert.equal(res.customTopLeftExpandedLeft, true);
    assert.equal(res.customNoneDidNothing, true);
    assert.equal(res.toggleRightClosed, true);
    assert.equal(res.toggleRightReopened, true);
    assert.equal(res.resetRestoredDefault, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: Media Studio decoupled strategy, zero-double-audio iframe mutex, Audio Waveform Deck, and Video Director Monitor', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-media-studio-mode1-'));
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
        '--no-first-run',
        '--no-default-browser-check',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        `--user-data-dir=${profileDir}`,
        '--remote-debugging-port=0',
        '--window-size=1280,820',
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    const port = await waitForPortFile(profileDir);
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const pageTarget = pages.find((p) => p.type === 'page') || pages[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');

    const res = await cdp.evalAsync(`(async () => {
      document.body.innerHTML = \`
        <div id="root">
          <div data-testid="aux-pane-split" style="display:flex;width:1280px;height:800px">
            <div id="chat-col" style="width:480px;padding:12px">
              <div data-testid="agent-input-box">
                <div id="composer-ce" contenteditable="true" style="min-height:40px;border:1px solid #444"></div>
              </div>
            </div>
            <div style="flex:1;min-width:0">
              <div class="flex flex-col browser-hole-ancestor" style="height:100%;display:flex;flex-direction:column">
                <div id="native-tabbar" style="height:36px;display:flex"><div class="agy-aux-tab">Tab</div></div>
                <div id="native-content" style="flex:1;position:relative;display:flex;flex-direction:column">
                  <div class="group/file-row" style="height:34px;display:flex"><button data-testid="more-actions-overflow">...</button></div>
                  <div id="native-body" style="flex:1;position:relative">
                    <div data-omni-aux-mounted="1" data-testid="ag-omni-aux-switcher">检视台视图</div>
                    <iframe id="companion-ifr" data-testid="ag-omni-aux-iframe" src="data:text/html,<p>CompanionAudio</p>"></iframe>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      \`;

      const wavUri = 'file:///C:/proj/audio/voice_take.wav';
      const docxUri = 'file:///C:/proj/docs/brief.docx';
      const vidAudioUri = 'file:///C:/proj/video/scene01.mov';
      const vidSilentUri = 'file:///C:/proj/video/silent_loop.mp4';
      const cid = '88888888-2222-3333-4444-555555555555';
      const listeners = new Set();
      let state = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + wavUri,
              tabs: [
                { id: 'file__' + wavUri, content: { type: 'fileView', fileView: { fileUri: wavUri } } },
                { id: 'file__' + docxUri, content: { type: 'fileView', fileView: { fileUri: docxUri } } },
                { id: 'file__' + vidAudioUri, content: { type: 'fileView', fileView: { fileUri: vidAudioUri } } },
                { id: 'file__' + vidSilentUri, content: { type: 'fileView', fileView: { fileUri: vidSilentUri } } },
              ],
            },
          },
        },
        workspace: { roots: ['C:/proj'] },
      };
      const reduxStore = {
        getState: () => state,
        subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        dispatch: (act) => {
          if (act.type === 'sidePanelV2/setActiveTab') {
            state.sidePanelV2.conversationPanes[cid].activeTabId = act.payload.tabId;
            for (const fn of listeners) fn();
          }
        },
      };
      const rootEl = document.getElementById('root');
      rootEl.__reactFiber$mock = {
        memoizedProps: { store: reduxStore },
        child: { memoizedProps: { openUrlInBrowserPane: () => {}, getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }) }, child: null, sibling: null },
        sibling: null,
      };

      // Decoupled: non-media docs stay auto_yield (yield to companion_mounted), while media is always_plugin!
      const mockSettings = {
        middleMode: 'bilateral_wheel',
        wheelTriggerButton: 'left',
        wheelTriggerModifier: 'alt',
        tabMode: 'ae_tree',
        richDocPreviewEnabled: true,
        richDocAutoStrategy: 'auto_yield',
        mediaPreviewEnabled: true,
        mediaPreviewStrategy: 'always_plugin',
        autoCheckUpdates: false,
      };
      const mockSession = { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };
      const samplePeaks = Array.from({ length: 240 }, (_, i) => Number((0.15 + 0.7 * Math.abs(Math.sin(i * 0.14))).toFixed(3)));
      let captureCalls = 0;

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let res = { ok: true };
        if (req.action === 'getBoot') {
          res = { ok: true, version: '0.15.0', settings: mockSettings, session: mockSession };
        } else if (req.action === 'getBacklinks') {
          res = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          res = { ok: true, activePath: req.path, current: { path: req.path, title: 'item', isDirectory: false, children: [] }, ancestors: [], parent: null, categories: [] };
        } else if (req.action === 'prepareMedia') {
          res = {
            ok: true,
            format: 'audio',
            formatLabel: 'WAV 音频',
            badge: 'WAV',
            ext: 'wav',
            path: req.path,
            title: 'voice_take.wav',
            autoRender: true,
            ffmpegAvailable: true,
            strategy: 'direct',
            ready: true,
            preparing: false,
            streamUrl: '',
            audioMeta: { duration: 18.4, durationText: '0:18', sampleRate: 48000, sampleRateText: '48.0 kHz', channels: 2, channelLabel: '立体声', bitsPerSample: 16, sizeText: '3.4 MB' },
            waveform: { ok: true, duration: 18.4, sampleRate: 48000, channels: 2, bitsPerSample: 16, peakDb: -1.4, peaks: samplePeaks, peaksL: samplePeaks, peaksR: samplePeaks.map((v) => v * 0.8), clipBuckets: [], silenceRanges: [{ start: 6.2, end: 7.4 }] },
            meta: { statsLabel: '0:18 · 48.0 kHz · 立体声' },
            warnings: [],
          };
        } else if (req.action === 'prepareVideo') {
          const isSilent = String(req.path || '').includes('silent_loop');
          res = {
            ok: true,
            format: 'video',
            formatLabel: isSilent ? 'MP4 视频' : 'MOV 视频',
            badge: isSilent ? 'MP4' : 'MOV',
            ext: isSilent ? 'mp4' : 'mov',
            path: req.path,
            title: isSilent ? 'silent_loop.mp4' : 'scene01.mov',
            autoRender: true,
            ffmpegAvailable: true,
            strategy: 'direct',
            ready: true,
            preparing: false,
            streamUrl: '',
            videoMeta: { width: 1920, height: 1080, duration: 14.0, durationText: '0:14', fps: 24, videoCodec: 'h264', audioCodec: isSilent ? '' : 'aac', hasAudio: !isSilent, hasAlpha: false },
            meta: { statsLabel: '1920×1080 · 24 fps' },
            warnings: [],
          };
        } else if (req.action === 'getMediaWaveform') {
          const isSilent = String(req.path || '').includes('silent_loop');
          res = isSilent
            ? { ok: true, empty: true, hasAudio: false, peaks: [] }
            : { ok: true, duration: 14.0, peaks: samplePeaks, peaksL: samplePeaks, peaksR: samplePeaks, silenceRanges: [], clipBuckets: [] };
        } else if (req.action === 'getVideoSprite') {
          res = { ok: false };
        } else if (req.action === 'captureVideoFrame') {
          captureCalls++;
          res = {
            ok: true,
            capturePath: 'C:/Users/demo/AppData/frame_captures/scene01_00-00-00.png',
            fileName: 'scene01_00-00-00.png',
            dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
          };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, res), 0);
      };

      window.__agAnchorWheelBoot = { version: '0.15.0', settings: mockSettings, wheelCss: ${JSON.stringify(wheelCss)} };
      eval(${JSON.stringify(navSharedJs)});
      eval(${JSON.stringify(entityActionsJs)});
      eval(${JSON.stringify(wheelJs)});
      eval(${JSON.stringify(bilateralJs)});
      eval(${JSON.stringify(aeTreeJs)});
      eval(${JSON.stringify(settingsModalJs)});
      eval(${JSON.stringify(mdJs)});
      eval(${JSON.stringify(mediaStudioJs)});
      eval(${JSON.stringify(docViewerJs)});
      eval(${JSON.stringify(nativeJs)});

      await new Promise((r) => setTimeout(r, 260));

      // 1. Audio took over companion_mounted because mediaPreviewStrategy='always_plugin'
      const audioMounted = Boolean(document.querySelector('.aw-audio-stage .aw-media-wave-canvas'));
      const ifr = document.getElementById('companion-ifr');
      const iframePausedToBlank = ifr?.getAttribute('src') === 'about:blank' && Boolean(ifr?.getAttribute('data-aw-paused-src'));

      // 2. Left-drag (with Alt modifier matching wheel trigger) on waveform canvas must NOT open Anchor Wheel
      const waveCanvas = document.querySelector('.aw-media-wave-canvas');
      const rect = waveCanvas.getBoundingClientRect();
      waveCanvas.dispatchEvent(new PointerEvent('pointerdown', { button: 0, buttons: 1, altKey: true, clientX: rect.left + 20, clientY: rect.top + 30, bubbles: true, cancelable: true }));
      waveCanvas.dispatchEvent(new PointerEvent('pointermove', { button: 0, buttons: 1, altKey: true, clientX: rect.left + 120, clientY: rect.top + 30, bubbles: true, cancelable: true }));
      waveCanvas.dispatchEvent(new PointerEvent('pointerup', { button: 0, buttons: 0, altKey: true, clientX: rect.left + 120, clientY: rect.top + 30, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 150));
      const wheelDidNotHijackWaveDrag = !window.__agAnchorWheel.getDebugState().bilateralOpen;
      const abChipVisible = Boolean(document.querySelector('.aw-wave-ab-chip:not([hidden])'));

      // 3. Volume 200% popover + Marker + Quote to AI into chat composer
      document.querySelector('[data-aw-media-act="vol"]')?.click();
      await new Promise((r) => setTimeout(r, 30));
      const volPopoverHas200 = Boolean(document.querySelector('.aw-media-vol-pop [data-aw-vol-preset="200"]'));
      document.querySelector('[data-aw-media-act="marker"]')?.click();
      document.querySelector('[data-aw-media-act="quote-ai"]')?.click();
      await new Promise((r) => setTimeout(r, 40));
      const composerAfterAudioQuote = document.getElementById('composer-ce')?.textContent || '';

      // 4. Switch to 原生视图 -> iframe src is cleanly restored!
      document.querySelector('[data-aw-doc-act="raw"]')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const iframeRestoredAfterRaw = (ifr?.getAttribute('src') || '').includes('CompanionAudio') && !ifr?.hasAttribute('data-aw-paused-src');

      // 5. Switch to .docx -> richDocAutoStrategy='auto_yield' still YIELDS to companion_mounted!
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + docxUri } });
      await new Promise((r) => setTimeout(r, 220));
      const docxStillYieldedToCompanion = !window.__agAnchorWheel.getDebugState().docOverlayVisible;

      // 6. Switch to Video WITH audio -> bottom synced waveform drawer expanded by default + Capture Frame to AI
      document.getElementById('composer-ce').textContent = '';
      try { localStorage.removeItem('aw_video_wave_pref_v1'); } catch {}
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + vidAudioUri } });
      await new Promise((r) => setTimeout(r, 240));
      const vidAudioDrawerExpanded = Boolean(document.querySelector('.aw-video-wave-drawer:not([hidden])'));
      document.querySelector('[data-aw-vid-act="capture-ai"]')?.click();
      await new Promise((r) => setTimeout(r, 90));
      const composerAfterFrameQuote = document.getElementById('composer-ce')?.textContent || '';

      // 7. Switch to SILENT Video -> bottom synced waveform drawer collapsed by default!
      reduxStore.dispatch({ type: 'sidePanelV2/setActiveTab', payload: { tabId: 'file__' + vidSilentUri } });
      await new Promise((r) => setTimeout(r, 240));
      const vidSilentDrawerCollapsed = Boolean(document.querySelector('.aw-video-wave-drawer[hidden]'));

      return {
        audioMounted,
        iframePausedToBlank,
        wheelDidNotHijackWaveDrag,
        abChipVisible,
        volPopoverHas200,
        composerAfterAudioQuote,
        iframeRestoredAfterRaw,
        docxStillYieldedToCompanion,
        vidAudioDrawerExpanded,
        captureCalls,
        composerAfterFrameQuote,
        vidSilentDrawerCollapsed,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.equal(res.audioMounted, true);
    assert.equal(res.iframePausedToBlank, true);
    assert.equal(res.wheelDidNotHijackWaveDrag, true);
    assert.equal(res.abChipVisible, true);
    assert.equal(res.volPopoverHas200, true);
    assert.ok(
      /audio[\\/]voice_take\.wav/.test(res.composerAfterAudioQuote) &&
        res.composerAfterAudioQuote.includes(' - ') &&
        !res.composerAfterAudioQuote.includes('（@'),
      `Expected clean audio A-B quote without duplicate (@path) in composer, got: ${res.composerAfterAudioQuote}`
    );
    assert.equal(res.iframeRestoredAfterRaw, true);
    assert.equal(res.docxStillYieldedToCompanion, true);
    assert.equal(res.vidAudioDrawerExpanded, true);
    assert.equal(res.captureCalls, 1);
    assert.ok(
      res.composerAfterFrameQuote.includes('video/scene01.mov') && res.composerAfterFrameQuote.includes('当前画面 @'),
      `Expected frame capture quote in composer, got: ${res.composerAfterFrameQuote}`
    );
    assert.equal(res.vidSilentDrawerCollapsed, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {}
  }
});

test('Mode 1 native_enhancer: Tab Context Menu, Close All Tabs, Anchor & Unsaved Editor Protection, Native Fallback Injection & Optional Hotkey', async (t) => {
  const { DEFAULT_SETTINGS, sanitizeSettings } = await import('../sidecars/anchor_wheel/backend/state_store.mjs');
  assert.equal(DEFAULT_SETTINGS.closeAllTabsHotkey, '');
  assert.equal(sanitizeSettings({ closeAllTabsHotkey: 'alt+shift+w' }).closeAllTabsHotkey, 'Alt+Shift+W');
  assert.equal(
    sanitizeSettings({ closeAllTabsHotkey: '' }, { ...DEFAULT_SETTINGS, closeAllTabsHotkey: 'Alt+Shift+W' }).closeAllTabsHotkey,
    ''
  );
  assert.equal(sanitizeSettings({ closeAllTabsHotkey: 'w' }).closeAllTabsHotkey, '');

  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No local Chromium/Edge binary available for headless browser test');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-tab-closeall-'));
  const profileDir = path.join(tmpRoot, 'profile');
  fs.mkdirSync(profileDir, { recursive: true });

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
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'Expected page target');

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });

    const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/wheel_styles.css'), 'utf8');
    const navSharedJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/nav_shared.js'), 'utf8');
    const entityActionsJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/entity_actions.js'), 'utf8');
    const wheelJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/radial_wheel.js'), 'utf8');
    const bilateralJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/bilateral_wheel.js'), 'utf8');
    const aeTreeJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/ae_tree.js'), 'utf8');
    const settingsModalJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/settings_modal.js'), 'utf8');
    const mdJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/markdown_render.js'), 'utf8');
    const editorJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/text_editor.js'), 'utf8');
    const nativeJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/native/native_enhancer.js'), 'utf8');

    const res = await cdp.evalAsync(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const cid = 'conv-closeall';
      const mkUri = (name) => 'file:///C:/Users/demo/' + name;
      const mkTab = (name, extra = {}) => ({
        id: 'tab-' + name,
        content: { type: 'fileView', fileView: { fileUri: mkUri(name), cascadeId: cid } },
        isPreview: false,
        ...extra,
      });

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'tab-report.md',
              tabs: [
                mkTab('report.md'),
                mkTab('a.txt'),
                mkTab('b.txt'),
                mkTab('c.txt'),
                mkTab('draft.json'),
              ],
            },
          },
        },
      };

      const listeners = [];
      let tabBarEl = null;
      let refuseClearLastActive = false;
      let nativeCloseBtnClicks = 0;
      let routerTabSearch = 'tab-report.md';
      let panelOpenDispatchedFalse = false;
      const syncTabBarDom = () => {
        if (!tabBarEl) return;
        tabBarEl.innerHTML = '';
        const pane = storeState.sidePanelV2.conversationPanes[cid];
        for (const t of pane.tabs) {
          const el = document.createElement('div');
          el.className = 'agy-aux-tab';
          el.style.cssText = 'padding:4px 10px;cursor:pointer;display:inline-flex;align-items:center;gap:4px;';
          const lbl = document.createElement('span');
          lbl.textContent = t.id.replace(/^tab-/, '');
          const closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.setAttribute('aria-label', 'Close ' + lbl.textContent);
          closeBtn.textContent = '×';
          closeBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            nativeCloseBtnClicks++;
            pane.tabs = pane.tabs.filter((x) => x.id !== t.id);
            if (pane.activeTabId === t.id) {
              pane.activeTabId = pane.tabs.length ? pane.tabs[pane.tabs.length - 1].id : '';
            }
            syncTabBarDom();
            for (const fn of listeners.slice()) fn();
          });
          el.append(lbl, closeBtn);
          el.__reactFiber$test = { memoizedProps: { tab: t } };
          tabBarEl.appendChild(el);
        }
      };

      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => {
          listeners.push(fn);
          return () => {
            const idx = listeners.indexOf(fn);
            if (idx >= 0) listeners.splice(idx, 1);
          };
        },
        dispatch: (action) => {
          const pane = storeState.sidePanelV2.conversationPanes[cid];
          if (action.type === 'sidePanelV2/clearContent') {
            const tid = action.payload?.tabId;
            if (refuseClearLastActive && pane.tabs.length === 1 && pane.activeTabId === tid) {
              return;
            }
            pane.tabs = pane.tabs.filter((t) => t.id !== tid);
            if (pane.activeTabId === tid) {
              pane.activeTabId = pane.tabs.length ? pane.tabs[pane.tabs.length - 1].id : '';
            }
            syncTabBarDom();
          } else if (action.type === 'sidePanelV2/setActiveTab') {
            pane.activeTabId = action.payload?.tabId || '';
          } else if (action.type === 'sidePanel/setSidePanelOpen' && action.payload?.isOpen === false) {
            panelOpenDispatchedFalse = true;
          }
          for (const fn of listeners.slice()) fn();
        },
      };

      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };

      document.body.innerHTML = '';
      document.body.style.cssText = 'margin:0;width:1280px;height:820px;overflow:hidden;';
      const root = document.createElement('div');
      root.id = 'root';
      root.innerHTML = \`
        <div data-testid="aux-pane-split" style="display:flex;width:1280px;height:820px;">
          <div style="width:520px;height:820px;padding:12px;">
            <div data-testid="agent-input-box"><textarea id="chat-input" style="width:420px;height:48px;"></textarea></div>
          </div>
          <div style="flex:1;min-width:0;">
            <div id="right-col" class="flex flex-col browser-hole-ancestor" style="width:760px;height:820px;display:flex;flex-direction:column;">
              <div id="native-tabbar" class="agy-layout-vars shrink-0 flex items-center" style="height:36px;display:flex;align-items:center;gap:6px;"></div>
              <div id="native-content" class="flex-grow basis-0 overflow-hidden" style="flex:1;position:relative;display:flex;flex-direction:column;">
                <div id="native-body" style="flex:1;">doc body</div>
              </div>
            </div>
          </div>
        </div>
      \`;
      document.body.appendChild(root);
      tabBarEl = document.getElementById('native-tabbar');
      syncTabBarDom();

      root.__reactContainer$test = {
        memoizedProps: {
          store: reduxStore,
          value: browserCtx,
          router: {
            navigate: ({ search } = {}) => {
              if (typeof search === 'function') {
                const next = search({ tab: routerTabSearch });
                routerTabSearch = next?.tab || '';
              }
              return Promise.resolve();
            },
            buildLocation: () => ({}),
          },
        },
        child: null,
        sibling: null,
      };

      let savedSettings = {
        middleMode: 'bilateral_wheel',
        tabMode: 'ae_tree',
        tabCustomHotkey: 'Tab',
        closeAllTabsHotkey: '',
        foldChildTabsInNativeBar: false,
        autoCheckUpdates: false,
      };
      const mockSession = {
        groups: [{ id: 'g-report', anchorPath: 'C:/Users/demo/report.md', anchorTitle: 'report.md', children: [] }],
        history: { entries: [], index: -1 },
        recentlyEvicted: [],
        lineage: { parentByKey: {} },
      };

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let reply = { ok: true, session: mockSession };
        if (req.action === 'getBoot') {
          reply = { ok: true, version: ${JSON.stringify(PLUGIN_VERSION)}, settings: savedSettings, session: mockSession };
        } else if (req.action === 'getBacklinks') {
          reply = { ok: true, path: req.path, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          reply = {
            ok: true,
            activePath: req.path,
            current: { path: req.path, title: req.path.split('/').pop(), isDirectory: false, children: [] },
            ancestors: [],
            parent: null,
            categories: [],
          };
        } else if (req.action === 'openForEdit') {
          reply = { ok: true, path: req.path, text: '{"title":"demo"}', syntaxKind: 'json' };
        } else if (req.action === 'saveEditedFile') {
          reply = { ok: true, path: req.path };
        } else if (req.action === 'updateSettings') {
          savedSettings = { ...savedSettings, ...(req.settings || {}) };
          reply = { ok: true, settings: savedSettings };
          window.__agAnchorWheel.onBackendSync({ settings: savedSettings });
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
      eval(${JSON.stringify(editorJs)});
      eval(${JSON.stringify(nativeJs)});
      await wait(240);

      const pane = storeState.sidePanelV2.conversationPanes[cid];
      const rightClickTab = (idx, extra = {}) => {
        const el = tabBarEl.querySelectorAll('.agy-aux-tab')[idx];
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: r.left + 10,
          clientY: r.top + 10,
          ...extra,
        }));
      };

      // 1. Right-click 2nd tab (a.txt) -> custom .aw-ctx-menu with full parity + Close All + Keep Anchors
      rightClickTab(1);
      await wait(40);
      const tabMenu = document.querySelector('.aw-ctx-menu[data-aw-role="tab-ctx-menu"]');
      const tabMenuCheck = {
        opened: Boolean(tabMenu),
        badge: tabMenu?.querySelector('.aw-ctx-header-badge')?.textContent || '',
        hasCloseOne: Boolean(tabMenu?.querySelector('[data-aw-tab-act="close-one"]')),
        hasCloseOthers: Boolean(tabMenu?.querySelector('[data-aw-tab-act="close-others"]')),
        hasCloseLeft: Boolean(tabMenu?.querySelector('[data-aw-tab-act="close-left"]')),
        hasCloseRight: Boolean(tabMenu?.querySelector('[data-aw-tab-act="close-right"]')),
        hasCloseAll: Boolean(tabMenu?.querySelector('[data-aw-tab-act="close-all"][data-aw-tone="danger"]')),
        hasKeepAnchors: Boolean(tabMenu?.querySelector('[data-aw-tab-act="keep-anchors"][data-aw-tone="accent"]')),
      };

      // Boundary checks: leftmost tab disables close-left; rightmost disables close-right
      rightClickTab(0);
      await wait(30);
      const leftDisabledAtFirst = Boolean(document.querySelector('[data-aw-role="tab-ctx-menu"] [data-aw-tab-act="close-left"]')?.disabled);
      rightClickTab(4);
      await wait(30);
      const rightDisabledAtLast = Boolean(document.querySelector('[data-aw-role="tab-ctx-menu"] [data-aw-tab-act="close-right"]')?.disabled);

      // Click Close Right from index 2 (b.txt) -> closes c.txt & draft.json
      rightClickTab(2);
      await wait(30);
      document.querySelector('[data-aw-role="tab-ctx-menu"] [data-aw-tab-act="close-right"]')?.click();
      await wait(60);
      const afterCloseRight = pane.tabs.map((t) => t.id);

      // 2. Companion Strip cleanup button -> Keep Anchors closes non-anchor tabs (a.txt, b.txt) while preserving report.md
      const stripCleanBtn = document.querySelector('#aw-companion-strip [data-aw-role="tab-cleanup-btn"]');
      const hasStripCleanBtn = Boolean(stripCleanBtn);
      stripCleanBtn?.click();
      await wait(40);
      const cleanupMenuOpened = Boolean(document.querySelector('.aw-ctx-menu[data-aw-role="tab-cleanup-menu"]'));
      document.querySelector('[data-aw-role="tab-cleanup-menu"] [data-aw-tab-act="keep-anchors"]')?.click();
      await wait(80);
      const afterKeepAnchors = pane.tabs.map((t) => t.id);
      const keepAnchorsToast = document.getElementById('aw-native-toast')?.textContent || '';

      // 3. Unsaved editor protection via AE Tree header cleanup button
      pane.tabs.push(mkTab('x.txt'), mkTab('y.txt'), mkTab('draft.json'));
      pane.activeTabId = 'tab-draft.json';
      syncTabBarDom();
      for (const fn of listeners.slice()) fn();
      await wait(240);
      document.querySelector('#aw-companion-strip [data-aw-role="edit-btn"]')?.click();
      for (let i = 0; i < 60 && !document.getElementById('aw-ed-ta'); i++) await wait(25);
      const ta = document.getElementById('aw-ed-ta');
      ta.value = '{"unsaved":';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      ta.focus();
      await wait(60);

      document.querySelector('#aw-companion-strip [data-aw-role="tree-btn"]')?.click();
      await wait(120);
      const treeCleanBtn = document.querySelector('.aw-tree-panel [data-aw-tree-cleanup="1"]');
      const hasTreeCleanBtn = Boolean(treeCleanBtn);
      treeCleanBtn?.click();
      await wait(40);
      const hasUnsavedHint = Boolean(document.querySelector('[data-aw-role="tab-cleanup-menu"] [data-aw-tab-act="unsaved-guard-hint"]'));
      document.querySelector('[data-aw-role="tab-cleanup-menu"] [data-aw-tab-act="close-all"]')?.click();
      await wait(120);
      const afterDirtyCloseAll = {
        remainingIds: pane.tabs.map((t) => t.id),
        editorIntact: Boolean(ta.isConnected && ta.value === '{"unsaved":' && document.activeElement === ta),
        toast: document.getElementById('aw-native-toast')?.textContent || '',
      };

      // Fix JSON to valid so auto-save completes cleanly, exit editor, then Close All Tabs closes everything
      // even when Redux clearContent refuses to close the last active tab and tabs carry lastModified metadata!
      ta.value = '{"title":"saved"}';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 80 && document.getElementById('aw-ed-status')?.dataset?.state !== 'saved'; i++) await wait(25);
      document.getElementById('aw-ed-exit')?.click();
      await wait(80);
      pane.tabs.push(mkTab('extra1.txt', { lastModified: 1734000000 }), mkTab('extra2.txt', { modifiedAt: '2026-12-13' }));
      pane.activeTabId = 'tab-extra2.txt';
      routerTabSearch = 'tab-extra2.txt';
      refuseClearLastActive = true;
      panelOpenDispatchedFalse = false;
      syncTabBarDom();
      for (const fn of listeners.slice()) fn();
      await wait(120);
      rightClickTab(2);
      await wait(30);
      document.querySelector('[data-aw-role="tab-ctx-menu"] [data-aw-tab-act="close-all"]')?.click();
      await wait(100);
      refuseClearLastActive = false;
      const afterCleanCloseAll = {
        remainingCount: pane.tabs.length,
        routerCleared: routerTabSearch === '',
        usedNativeCloseBtn: nativeCloseBtnClicks > 0,
        panelClosed: panelOpenDispatchedFalse,
        toast: document.getElementById('aw-native-toast')?.textContent || '',
      };

      // 4. Shift + Right-click escape hatch + Native Tab Menu Fallback Injection (no duplication)
      pane.tabs.push(mkTab('n1.txt'), mkTab('n2.txt'));
      pane.activeTabId = 'tab-n1.txt';
      syncTabBarDom();
      for (const fn of listeners.slice()) fn();
      await wait(180);

      rightClickTab(0, { shiftKey: true });
      await wait(30);
      const shiftSkippedCustomMenu = !document.querySelector('.aw-ctx-menu[data-aw-role="tab-ctx-menu"]');

      const hostMenu = document.createElement('div');
      hostMenu.setAttribute('role', 'menu');
      hostMenu.style.cssText = 'position:fixed;top:40px;left:600px;width:200px;background:#fff;padding:4px;';
      hostMenu.innerHTML = \`
        <button role="menuitem">Close Tab</button>
        <button role="menuitem">Close Other Tabs</button>
        <button role="menuitem">Close Tabs to the Left</button>
        <button role="menuitem">Close Tabs to the Right</button>
      \`;
      document.body.appendChild(hostMenu);
      await wait(120);
      const injectedNativeItem = hostMenu.querySelector('[data-aw-role="close-all-tabs-menu-item"]');
      const injectedLabel = injectedNativeItem?.querySelector('.aw-host-menuitem-label')?.textContent || '';
      injectedNativeItem?.click();
      await wait(80);
      const closedByNativeInjected = pane.tabs.length === 0;
      hostMenu.remove();

      // Also verify plain <div> portal menu (no role="menu" / role="menuitem") gets English Close All Tabs injected
      const hostDivMenu = document.createElement('div');
      hostDivMenu.style.cssText = 'position:fixed;top:40px;left:600px;width:210px;background:#fff;padding:4px;';
      hostDivMenu.innerHTML = \`
        <div>Close Tab</div>
        <div>Close Other Tabs</div>
        <div>Close Tabs to the Left</div>
        <div>Close Tabs to the Right</div>
      \`;
      document.body.appendChild(hostDivMenu);
      await wait(120);
      const divInjectedLabel = hostDivMenu.querySelector('[data-aw-role="close-all-tabs-menu-item"] .aw-host-menuitem-label')?.textContent || '';
      hostDivMenu.remove();

      // Verify zero duplicate if host natively adds Close All Tabs
      const hostMenuWithNative = document.createElement('div');
      hostMenuWithNative.setAttribute('role', 'menu');
      hostMenuWithNative.style.cssText = 'position:fixed;top:40px;left:600px;width:200px;background:#fff;padding:4px;';
      hostMenuWithNative.innerHTML = \`
        <button role="menuitem">Close Tab</button>
        <button role="menuitem">Close Other Tabs</button>
        <button role="menuitem">Close All Tabs</button>
      \`;
      document.body.appendChild(hostMenuWithNative);
      await wait(120);
      const noDupWhenHostHasIt = !hostMenuWithNative.querySelector('[data-aw-role="close-all-tabs-menu-item"]');
      hostMenuWithNative.remove();

      // 5. Optional hotkey binding in Settings Modal (storage tab) + editable input guard + global trigger
      pane.tabs.push(mkTab('h1.txt'), mkTab('h2.txt'), mkTab('h3.txt'));
      pane.activeTabId = 'tab-h1.txt';
      syncTabBarDom();
      for (const fn of listeners.slice()) fn();
      await wait(180);

      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]')?.click();
      await wait(60);
      document.querySelector('[data-aw-sm-tab="storage"]')?.click();
      await wait(60);
      document.getElementById('aw-sm-closeall-rec')?.click();
      await wait(30);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', code: 'KeyW', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await wait(40);
      const recordedBtnText = document.getElementById('aw-sm-closeall-rec')?.textContent || '';
      document.getElementById('aw-sm-save')?.click();
      await wait(80);

      // Inside chat input -> must NOT trigger
      const chatInput = document.getElementById('chat-input');
      chatInput.focus();
      chatInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', code: 'KeyW', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await wait(50);
      const tabsAfterInputGuard = pane.tabs.length;

      // Outside editable input -> triggers Close All Tabs!
      chatInput.blur();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'W', code: 'KeyW', altKey: true, shiftKey: true, bubbles: true, cancelable: true }));
      await wait(80);
      const tabsAfterHotkey = pane.tabs.length;

      // 6. Narrow strip ⋯ menu includes Close All Tabs with zero strip clipping
      pane.tabs.push(mkTab('narrow1.txt'), mkTab('narrow2.txt'));
      pane.activeTabId = 'tab-narrow1.txt';
      syncTabBarDom();
      const rightCol = document.getElementById('right-col');
      rightCol.style.width = '340px';
      for (const fn of listeners.slice()) fn();
      await wait(180);
      const strip = document.getElementById('aw-companion-strip');
      const narrowNoClip = strip.scrollWidth <= strip.clientWidth + 1;
      document.querySelector('#aw-companion-strip [data-aw-role="strip-more-btn"]')?.click();
      await wait(40);
      const narrowHasCloseAll = Boolean(document.querySelector('[data-aw-role="strip-more-menu"] [data-aw-more-act="close-all-tabs"]'));
      window.AnchorWheelEntityActions.closeMenu();

      return {
        tabMenuCheck,
        leftDisabledAtFirst,
        rightDisabledAtLast,
        afterCloseRight,
        hasStripCleanBtn,
        cleanupMenuOpened,
        afterKeepAnchors,
        keepAnchorsToast,
        hasTreeCleanBtn,
        hasUnsavedHint,
        afterDirtyCloseAll,
        afterCleanCloseAll,
        shiftSkippedCustomMenu,
        injectedLabel,
        divInjectedLabel,
        closedByNativeInjected,
        noDupWhenHostHasIt,
        recordedBtnText,
        savedHotkey: savedSettings.closeAllTabsHotkey,
        tabsAfterInputGuard,
        tabsAfterHotkey,
        narrowNoClip,
        narrowHasCloseAll,
      };
    })()`);

    assert.deepEqual(cdp.errors, []);
    assert.deepEqual(res.tabMenuCheck, {
      opened: true,
      badge: '2 / 5',
      hasCloseOne: true,
      hasCloseOthers: true,
      hasCloseLeft: true,
      hasCloseRight: true,
      hasCloseAll: true,
      hasKeepAnchors: true,
    });
    assert.equal(res.leftDisabledAtFirst, true);
    assert.equal(res.rightDisabledAtLast, true);
    assert.deepEqual(res.afterCloseRight, ['tab-report.md', 'tab-a.txt', 'tab-b.txt']);
    assert.equal(res.hasStripCleanBtn, true);
    assert.equal(res.cleanupMenuOpened, true);
    assert.deepEqual(res.afterKeepAnchors, ['tab-report.md']);
    assert.ok(res.keepAnchorsToast.includes('已保留母页') && res.keepAnchorsToast.includes('2'));
    assert.equal(res.hasTreeCleanBtn, true);
    assert.equal(res.hasUnsavedHint, true);
    assert.deepEqual(res.afterDirtyCloseAll.remainingIds, ['tab-draft.json']);
    assert.equal(res.afterDirtyCloseAll.editorIntact, true);
    assert.ok(res.afterDirtyCloseAll.toast.includes('保留 1 个'));
    assert.equal(res.afterCleanCloseAll.remainingCount, 0);
    assert.equal(res.afterCleanCloseAll.routerCleared, true);
    assert.equal(res.afterCleanCloseAll.usedNativeCloseBtn, true);
    assert.equal(res.afterCleanCloseAll.panelClosed, true);
    assert.ok(res.afterCleanCloseAll.toast.includes('已关闭全部'));
    assert.equal(res.shiftSkippedCustomMenu, true);
    assert.equal(res.injectedLabel, 'Close All Tabs');
    assert.equal(res.divInjectedLabel, 'Close All Tabs');
    assert.equal(res.closedByNativeInjected, true);
    assert.equal(res.noDupWhenHostHasIt, true);
    assert.equal(res.savedHotkey, 'Alt+Shift+W');
    assert.ok(res.recordedBtnText.includes('W'));
    assert.equal(res.tabsAfterInputGuard, 3);
    assert.equal(res.tabsAfterHotkey, 0);
    assert.equal(res.narrowNoClip, true);
    assert.equal(res.narrowHasCloseAll, true);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {}
  }
});
