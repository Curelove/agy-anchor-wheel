// AnchorWheel Native Mode 1 Enhancer (injected via Zero-ASAR CDP)
// Zero React DOM mutation: mounts independent `[data-aw-owned="1"]` Companion Strip & Portals,
// provides dual-channel navigation (Hold Middle -> Bilateral Wheel; Tab -> Persistent AE Tree),
// built-in GitHub Release update checker + AGY compatibility diagnostics,
// and harmonizes completely with `obsidian-prism` (`data-omni-ignore="1"` / `data-prism-ignore="1"`).
(function () {
  'use strict';
  const W = window;
  const D = document;
  if (!W || !D) return;

  try {
    W.__agAnchorWheel?.destroy?.();
  } catch {}

  const BOOT = W.__agAnchorWheelBoot || { settings: {}, wheelCss: '' };
  const _rpcBindingName = String(BOOT.bindingName || '').trim();
  const _rpcResolveName = String(BOOT.resolveName || '__agAnchorWheelResolve').trim();
  const _rpcNonce = String(BOOT.rpcNonce || '');
  const _nativeJsonStringify = JSON.stringify;
  const _nativeRpcFn =
    _rpcBindingName && typeof W[_rpcBindingName] === 'function' ? W[_rpcBindingName] : null;
  if (_rpcBindingName) {
    try { delete W[_rpcBindingName]; } catch {}
    try { delete W.__agAnchorWheelBoot; } catch {}
  }
  const S = W.AnchorWheelNavShared;
  const STYLE_ID = 'aw-native-styles';
  const STRIP_ID = 'aw-companion-strip';
  const PORTAL_ID = 'aw-native-portal';
  const OVERLAY_ID = 'aw-native-encoding-overlay';
  const DOC_OVERLAY_ID = 'aw-native-doc-overlay';
  const EDITOR_OVERLAY_ID = 'aw-native-editor-overlay';
  const IMAGE_BOARD_OVERLAY_ID = 'aw-native-board-overlay';
  const UPDATE_PUSH_ID = 'aw-native-update-push';
  const CONFLICT_NOTICE_ID = 'aw-native-conflict-notice';
  const GUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  let destroyed = false;
  let rpcSeq = 0;
  const pendingRpc = new Map();
  let settings = BOOT.settings || {};
  let session = null;
  let lastConversationId = '';
  let localHistory = { entries: [], index: -1 };
  let activeFilePath = '';
  let activeIsDirectory = false;
  let activeFileLinks = { backlinks: [], outlinks: [] };
  let activeEncodingInfo = null;
  let cachedNavContext = null;
  let navScopeOverride = '';
  let activeTabTriggerMode = false;
  let encodingOverlayVisible = false;
  let docOverlayVisible = false;
  let docOverlayTargetKey = '';
  let editorOverlayVisible = false;
  let editorInstance = null;
  let editorRenderSeq = 0;
  let imageBoardOverlayVisible = false;
  let imageBoardOverlayTargetKey = '';
  let imageBoardInstance = null;
  let imageBoardChatDragCleanup = null;
  let imageBoardRenderSeq = 0;
  let imageBoardProbeSeq = 0;
  let activeImageBoardInfo = null;
  let mediaBaseUrlCache = String(BOOT.mediaBaseUrl || '').replace(/\/+$/, '');
  let mediaTokenCache = String(BOOT.mediaToken || '');
  let docOverlayDismissedKey = '';
  let docOverlayManualForceKey = '';
  const stickyMdPreviewKeys = new Set();
  const docScrollMemory = new Map();
  const mdSnapshotCache = new Map();
  let docScrollListenerCleanup = null;
  let pendingSkipScrollRestoreKey = '';
  let docRenderSeq = 0;
  let docViewerInstance = null;
  let lastRenderedDocKey = '';
  let lastRenderedDocData = null;
  let activeVideoCompatKey = '';
  let activeVideoCompat = null;
  let lastHostPreviewState = 'unknown';
  let promotingPreviewTabs = false;
  let previewPromoteQueued = false;
  let docProbeTimer = null;
  let docProbeCount = 0;
  let activePopoverName = '';
  let dragPayload = null;
  let activeChatDragMeta = null;
  let domObserver = null;
  let obsThrottle = null;
  let stripResizeObserver = null;
  let stripResizeObservedEl = null;
  let stripResizeRaf = 0;
  let lastStripTier = 'full';
  let syncTimer = null;
  let bgUpdateTimer = null;
  let suppressAuxTimer = null;
  let suppressCtxTimer = null;
  let suppressClickTimer = null;
  let menuEnhanceRaf = 0;
  let menuEnhanceTimers = [];
  let lastObservedTabKey = '';
  let wheelInstance = null;
  let bilateralInstance = null;
  let layoutWheelInstance = null;
  let aeTreeInstance = null;
  let settingsModalInstance = null;
  let fileFinderModalInstance = null;
  let storeUnsubscribe = null;
  let suppressNextAuxClick = false;
  let suppressNextContextMenu = false;
  let suppressNextClick = false;
  let lastPointerPos = null;
  let bootMeta = {
    version: BOOT.version || '',
    repoUrl: BOOT.repoUrl || 'https://github.com/Curelove/agy-anchor-wheel',
    releasesUrl: BOOT.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases',
    compatibility: BOOT.compatibility || null,
  };
  let latestUpdateInfo = null;
  let latestFfmpegStatus = BOOT.ffmpegStatus || null;
  let latestBackendConflictReport = BOOT.conflictReport || null;
  let bgUpdateAttempted = false;
  let bgConflictAttempted = false;
  let bgConflictTimer = null;
  let sessionDismissedUpdateVer = '';
  const liveRuntimeInterceptions = new Map();
  const notifiedConflictIdsThisSession = new Set();
  let pendingRightClickProbe = null;
  let rightClickProbeTimer = null;
  let lastFocusInRightPane = false;
  let overlayFindCtrl = null;

  function applyThemeAttr(el, { isPanelHost = false } = {}) {
    if (!el || !el.setAttribute) return;
    const t = settings?.theme || 'auto';
    if (t && t !== 'auto') el.setAttribute('data-aw-theme', t);
    else el.removeAttribute('data-aw-theme');

    if (isPanelHost && t && t !== 'auto' && settings?.explicitThemePanelScope === 'full_panel') {
      el.setAttribute('data-aw-panel-scope', 'full_panel');
    } else {
      el.removeAttribute('data-aw-panel-scope');
    }

    if (settings?.uiClickMotionEnabled === true) {
      el.setAttribute('data-aw-click-motion', '1');
    } else {
      el.removeAttribute('data-aw-click-motion');
    }

    if (isPanelHost && settings?.sidebarPreviewLimitWidth === true) {
      el.setAttribute('data-aw-limit-width', '1');
    } else {
      el.removeAttribute('data-aw-limit-width');
    }
  }

  function applyThemeToNativeNodes() {
    applyThemeAttr(D.getElementById(STRIP_ID));
    applyThemeAttr(D.getElementById(PORTAL_ID));
    applyThemeAttr(D.getElementById(OVERLAY_ID), { isPanelHost: true });
    applyThemeAttr(D.getElementById(DOC_OVERLAY_ID), { isPanelHost: true });
    applyThemeAttr(D.getElementById(EDITOR_OVERLAY_ID), { isPanelHost: true });
    applyThemeAttr(D.getElementById(IMAGE_BOARD_OVERLAY_ID), { isPanelHost: true });
    applyThemeAttr(D.getElementById(UPDATE_PUSH_ID));
    applyThemeAttr(D.getElementById(CONFLICT_NOTICE_ID));
    fileFinderModalInstance?.setTheme?.(settings?.theme || 'auto');
    fileFinderModalInstance?.setClickMotion?.(Boolean(settings?.uiClickMotionEnabled));
  }

  function isVideoFullscreenActive() {
    return Boolean(D.fullscreenElement || D.querySelector('.aw-video-stage[data-aw-fullscreen]'));
  }

  function resolveFsSideSetting(s) {
    const side = s?.videoFullscreenStripSide;
    if (side === 'bottom' || side === 'top' || side === 'left' || side === 'right') return side;
    if (s?.videoFullscreenControlMode === 'side_strip') return 'right';
    return 'bottom';
  }

  function markOwned(el) {
    return S ? S.markNode(el) : el;
  }

  function normKey(p) {
    const slash = String(p || '').replace(/\\/g, '/');
    const trimmed = slash.length > 1 ? slash.replace(/\/+$/, '') : slash;
    return trimmed.toLowerCase();
  }

  function exactSlashKey(p) {
    const slash = String(p || '').replace(/\\/g, '/');
    return slash.length > 1 ? slash.replace(/\/+$/, '') : slash;
  }

  function isSameFilePath(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    const ka = exactSlashKey(a);
    const kb = exactSlashKey(b);
    if (ka === kb) return true;
    // Windows drive paths or macOS /Users/ paths are case-insensitive
    if (/^[A-Za-z]:\//.test(ka) || /^\/Users\//i.test(ka)) {
      return ka.toLowerCase() === kb.toLowerCase();
    }
    return false;
  }

  function lookupParentLineage(parentByKey, filePath) {
    if (!parentByKey || !filePath) return null;
    const exact = exactSlashKey(filePath);
    if (parentByKey[exact]) return parentByKey[exact];
    const low = exact.toLowerCase();
    if (parentByKey[low]) return parentByKey[low];
    for (const [k, v] of Object.entries(parentByKey)) {
      if (String(k || '').toLowerCase() === low) return v;
    }
    return null;
  }

  function baseName(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/);
    return parts[parts.length - 1] || clean;
  }

  function parentDirPath(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const idx = Math.max(clean.lastIndexOf('\\'), clean.lastIndexOf('/'));
    if (idx < 0) return '';
    if (idx === 0) return clean.startsWith('/') ? '/' : '';
    return clean.slice(0, idx);
  }

  function safeDecodeUri(str) {
    let out = String(str || '');
    const hadDouble = /%25[0-9A-Fa-f]{2}/.test(out);
    try { out = decodeURIComponent(out); } catch {}
    if (hadDouble || /(?:%[C-Fc-f][0-9A-Fa-f](?:%[89ABab][0-9A-Fa-f]){1,3})/.test(out)) {
      try { out = decodeURIComponent(out); } catch {}
    }
    return out;
  }

  function uriToPath(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    const nulIdx = s.lastIndexOf('\u0000');
    if (nulIdx !== -1) s = s.slice(nulIdx + 1).trim();
    if (!s) return '';
    s = s.replace(/#L\d+(?::\d+)?(?:-(?:L?\d+)(?::\d+)?)?$/i, '');
    if (/^antigravity-ide:\/\/file/i.test(s)) s = 'file://' + s.replace(/^antigravity-ide:\/\/file/i, '');
    if (/^vscode-file:\/\/vscode-app/i.test(s)) s = 'file://' + s.replace(/^vscode-file:\/\/vscode-app/i, '');
    if (/^file:\/\//i.test(s)) {
      s = pStripScheme(s);
    } else if (/%[0-9A-Fa-f]{2}/.test(s)) {
      s = safeDecodeUri(s);
    }
    return s;
  }

  function pStripScheme(rawFileUrl) {
    let s = rawFileUrl.replace(/^file:\/\//i, '');
    if (/^localhost\//i.test(s)) s = s.slice('localhost'.length);
    s = safeDecodeUri(s);
    if (/^\/[A-Za-z]:[\\/]/.test(s)) {
      s = s.slice(1);
    }
    if (/^[A-Za-z]:[\\/]/.test(s) || /^\\\\/.test(s)) {
      return s.replace(/\//g, '\\');
    }
    return s;
  }

  function pathToHostFileUri(absPath) {
    const raw = String(absPath || '').trim().replace(/\\/g, '/');
    if (!raw) return '';
    if (/^file:\/\//i.test(raw)) return raw;
    if (raw === '/') return 'file:///';
    const s = raw.replace(/\/+$/, '');
    const winMatch = /^([A-Za-z]):\/?(.*)$/.exec(s);
    if (winMatch) {
      const drive = winMatch[1].toLowerCase();
      const rest = winMatch[2]
        ? winMatch[2].split('/').filter((seg) => seg.length > 0).map((seg) => encodeURIComponent(seg)).join('/')
        : '';
      return `file:///${drive}%3A/${rest}`;
    }
    const posixEncoded = s.split('/').map((seg) => encodeURIComponent(seg)).join('/');
    return `file://${posixEncoded.startsWith('/') ? posixEncoded : `/${posixEncoded}`}`;
  }

  // ── RPC Bridge ──────────────────────────────────────────────────────────
  W[_rpcResolveName] = (id, res) => {
    const rec = pendingRpc.get(id);
    if (!rec) return;
    clearTimeout(rec.timer);
    pendingRpc.delete(id);
    rec.resolve(res);
  };

  function callRpc(action, params = {}, timeoutMs = 5000) {
    const caller =
      _nativeRpcFn || (typeof W.__agAnchorWheelCall === 'function' ? W.__agAnchorWheelCall : null);
    if (destroyed || typeof caller !== 'function') {
      return Promise.resolve({ ok: false, offline: true });
    }
    const id = ++rpcSeq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        resolve({ ok: false, timeout: true });
      }, timeoutMs);
      pendingRpc.set(id, { resolve, timer });
      try {
        const payload = _rpcNonce
          ? { ...params, id, action, nonce: _rpcNonce, conversationId: resolveConversationId() }
          : { ...params, id, action, conversationId: resolveConversationId() };
        caller(_nativeJsonStringify(payload));
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        resolve({ ok: false, error: String(err?.message || err) });
      }
    });
  }

  // ── Host React Fiber, Redux & TanStack Router Discovery ─────────────────
  let cachedHostBridge = null;
  let cachedHostBridgeAt = 0;

  function discoverHostBridge({ force = false } = {}) {
    const now = Date.now();
    if (
      !force &&
      cachedHostBridge &&
      cachedHostBridge.reduxStore &&
      cachedHostBridge.browserCtx &&
      now - cachedHostBridgeAt < 5000
    ) {
      return cachedHostBridge;
    }
    let browserCtx = null;
    let reduxStore = null;
    let router = null;
    try {
      const candidates = [D.getElementById('root'), D.body].filter(Boolean);
      const q = [];
      for (const node of candidates) {
        for (const k of Object.keys(node)) {
          if ((k.startsWith('__reactContainer') || k.startsWith('__reactFiber')) && node[k]) {
            q.push(node[k]);
          }
        }
      }
      const seen = new Set();
      let head = 0;
      let steps = 0;
      while (head < q.length && steps++ < 5000 && (!browserCtx || !reduxStore || !router)) {
        const n = q[head++];
        if (!n || seen.has(n)) continue;
        seen.add(n);
        const mp = n.memoizedProps;
        if (mp && typeof mp === 'object') {
          if (!reduxStore && mp.store && typeof mp.store.getState === 'function' && typeof mp.store.dispatch === 'function') {
            reduxStore = mp.store;
          }
          const cv = typeof mp.openUrlInBrowserPane === 'function'
            ? mp
            : mp.value && typeof mp.value.openUrlInBrowserPane === 'function'
            ? mp.value
            : null;
          if (!browserCtx && cv) browserCtx = cv;
          const rt = mp.router || mp.value?.router || mp.value;
          if (!router && rt && typeof rt === 'object' && typeof rt.navigate === 'function' && typeof rt.buildLocation === 'function') {
            router = rt;
          }
        }
        if (n.child) q.push(n.child);
        if (n.sibling) q.push(n.sibling);
      }
    } catch {}
    const res = { browserCtx, reduxStore, router };
    if (reduxStore || browserCtx) {
      cachedHostBridge = res;
      cachedHostBridgeAt = now;
    }
    return res;
  }

  function setHostRouterTab(router, tabId) {
    if (!router || typeof router.navigate !== 'function') return false;
    try {
      void router.navigate({
        search: (prev) => {
          const next = { ...(prev || {}) };
          if (tabId) next.tab = tabId;
          else delete next.tab;
          return next;
        },
        replace: true,
        unsafeRelative: 'path',
      });
      return true;
    } catch {
      return false;
    }
  }

  function resolveHostTreeId(reduxStore, browserCtx) {
    if (browserCtx && typeof browserCtx.getTargetTreeId === 'function') {
      try {
        const t = browserCtx.getTargetTreeId();
        if (t && typeof t.kind === 'string') return t;
      } catch {}
    }
    const m = String(W.location?.pathname || '').match(/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (m?.[1]) return { kind: 'cascadeId', cascadeId: m[1] };
    try {
      const qs = new URLSearchParams(W.location?.search || '');
      const proj = qs.get('project');
      if (proj) return { kind: 'newConversation', projectId: proj };
    } catch {}
    return { kind: 'home' };
  }

  function resolveConversationId() {
    const m = String(W.location?.pathname || '').match(/\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    if (m?.[1]) return m[1];
    const domCid = D.querySelector('[data-cascade-id]')?.getAttribute('data-cascade-id') || '';
    if (GUID_RE.test(domCid)) return domCid;
    return 'default';
  }

  function discoverWorkspaceRoots(reduxStore) {
    const roots = [];
    const pushRoot = (raw) => {
      const p = uriToPath(raw);
      if (p && !p.includes('\u0000') && /^(?:[A-Za-z]:[\\/]|\/)/.test(p) && !roots.includes(p)) {
        roots.push(p);
      }
    };
    try {
      const st = reduxStore?.getState?.();
      const sel = st?.settingsScreen?.selectedWorkspaceUri;
      if (sel) pushRoot(sel);
      const byWs = st?.vcsWorkspaceState?.byWorkspaceUri;
      if (byWs && typeof byWs === 'object') {
        for (const u of Object.keys(byWs)) pushRoot(u);
      }
    } catch {}
    if (roots.length > 1 && activeFilePath) {
      const curKey = normKey(activeFilePath);
      roots.sort((a, b) => {
        const ka = normKey(a);
        const kb = normKey(b);
        const matchA = curKey === ka || curKey.startsWith(`${ka}/`);
        const matchB = curKey === kb || curKey.startsWith(`${kb}/`);
        if (matchA !== matchB) return matchA ? -1 : 1;
        if (matchA && matchB) return kb.length - ka.length;
        return 0;
      });
    }
    return roots;
  }

  function getPaneSlice(reduxStore, browserCtx) {
    const st = reduxStore?.getState?.();
    if (!st) return { st: null, hasV2: false, treeId: null, pane: null };
    const treeId = resolveHostTreeId(reduxStore, browserCtx);
    const hasV2 = Boolean(st.sidePanelV2);
    const slice = hasV2 ? st.sidePanelV2 : st.sidePanel;
    let pane = null;
    if (slice && treeId) {
      if (treeId.kind === 'cascadeId') pane = slice.conversationPanes?.[treeId.cascadeId] || null;
      else if (treeId.kind === 'newConversation') pane = slice.newConversationPanes?.[treeId.projectId] || null;
      else if (treeId.kind === 'customView') pane = slice.customViewPanes?.[treeId.viewId] || null;
      else pane = slice.homePane || null;
    }
    return { st, hasV2, treeId, pane };
  }

  function extractUriFromTab(tab) {
    if (!tab || !tab.content) return '';
    return (
      tab.content.fileView?.fileUri ||
      tab.content.artifactView?.artifact?.sourceUri ||
      tab.content.directoryView?.directoryUri ||
      ''
    );
  }

  function collectNativeOpenTabs(pane) {
    const tabs = Array.isArray(pane?.tabs) ? pane.tabs : [];
    const out = [];
    for (const t of tabs) {
      const uri = extractUriFromTab(t);
      const p = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
      if (p) out.push({ path: p, title: baseName(p), isDirectory: t.content?.type === 'directoryView' });
    }
    return out;
  }

  function getActiveNativeTabInfo(pane) {
    if (!pane || !Array.isArray(pane.tabs)) return { path: '', isDirectory: false, tab: null };
    const tab = pane.tabs.find((t) => t.id === pane.activeTabId) || null;
    const uri = extractUriFromTab(tab);
    const cleanPath = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
    const isDirectory = Boolean(tab?.content?.type === 'directoryView' || (uri && /[\\/]$/.test(uri)));
    return { path: cleanPath, isDirectory, tab };
  }

  function inferKnownDirectoryFlag(targetPath, explicitFlag = false) {
    if (explicitFlag) return true;
    const k = normKey(targetPath);
    if (!k) return false;
    if (cachedNavContext?.parent && normKey(cachedNavContext.parent.path) === k && cachedNavContext.parent.isDirectory) {
      return true;
    }
    if (Array.isArray(cachedNavContext?.ancestors)) {
      const hitAnc = cachedNavContext.ancestors.find((a) => normKey(a.path) === k);
      if (hitAnc?.isDirectory) return true;
    }
    for (const g of session?.groups || []) {
      if (normKey(g.anchorPath) === k && g.anchorIsDirectory) return true;
    }
    const linRec = lookupParentLineage(session?.lineage?.parentByKey, activeFilePath);
    if (linRec && normKey(linRec.parentKey || linRec.parentPath) === k && linRec.parentIsDirectory) return true;
    return false;
  }

  function getRightPaneColumn() {
    const aux = D.querySelector('[data-testid="aux-pane-split"], [data-testid="side-panel-split"]');
    if (aux && aux.lastElementChild) {
      const hit =
        (aux.lastElementChild.matches?.('.flex.flex-col.browser-hole-ancestor, [data-testid="side-panel-column"]') ? aux.lastElementChild : null) ||
        aux.lastElementChild.querySelector('.flex.flex-col.browser-hole-ancestor') ||
        aux.lastElementChild.querySelector('[data-testid="side-panel-column"]') ||
        (aux.lastElementChild.querySelector('.agy-aux-tab')?.closest?.('.flex.flex-col') || null);
      if (hit) return hit;
    }
    const anyTab = D.querySelector('.agy-aux-tab');
    return anyTab ? anyTab.closest('.flex.flex-col.browser-hole-ancestor') || anyTab.closest('.flex.flex-col') : null;
  }

  function getNativeTabBar(col) {
    if (!col) return null;
    return Array.from(col.children).find((el) => el.getAttribute('data-aw-owned') !== '1') || null;
  }

  function getContentContainer(col) {
    if (!col) return null;
    const nativeKids = Array.from(col.children).filter((el) => el.getAttribute('data-aw-owned') !== '1');
    return nativeKids[1] || col.querySelector(':scope > [data-aw-empty-host]') || null;
  }

  function findScrollContainer(col) {
    const contentWrap = getContentContainer(col);
    if (!contentWrap) return null;
    const awScroll = contentWrap.querySelector('[data-aw-scroll-host="1"]');
    if (awScroll) return awScroll;
    for (const el of contentWrap.querySelectorAll('div')) {
      if (el.scrollHeight > el.clientHeight + 20) {
        const cls = String(el.className || '');
        if (cls.includes('overflow-y-auto') || cls.includes('overflow-auto')) return el;
      }
    }
    return null;
  }

  function promotePreviewTabsInPane(explicitStore = null, explicitBrowserCtx = null) {
    if (destroyed || promotingPreviewTabs) return 0;
    if (settings.preventPreviewTabOverwrite === false) return 0;
    const bridge = explicitStore ? { reduxStore: explicitStore, browserCtx: explicitBrowserCtx } : discoverHostBridge();
    const { hasV2, treeId, pane } = getPaneSlice(bridge.reduxStore, bridge.browserCtx);
    if (!hasV2 || !bridge.reduxStore || !treeId || !Array.isArray(pane?.tabs)) return 0;
    const previewTabs = pane.tabs.filter((t) => t && t.isPreview === true && t.id);
    if (!previewTabs.length) return 0;
    promotingPreviewTabs = true;
    let promoted = 0;
    try {
      for (const tab of previewTabs) {
        bridge.reduxStore.dispatch({
          type: 'sidePanelV2/promoteTab',
          payload: { panelScope: treeId, tabId: tab.id },
        });
        promoted++;
      }
    } catch {} finally {
      promotingPreviewTabs = false;
    }
    return promoted;
  }

  // A navigation group may contain several generations. Only a witnessed V2
  // open can confer ownership. Keep references to detect recycled IDs/URIs.
  const reportPanes = new Map();

  function readReportPane() {
    const { reduxStore, browserCtx, router } = discoverHostBridge();
    const { hasV2, treeId, pane } = getPaneSlice(reduxStore, browserCtx);
    const id = treeId?.cascadeId;
    const cid = resolveConversationId();
    if (!hasV2 || treeId?.kind !== 'cascadeId' || !id || (cid !== 'default' && id !== cid) ||
        !Array.isArray(pane?.tabs) || !pane.activeTabId) return null;
    if (pane.tabs.some(t => !t?.id)) return null;
    const tabs = new Map(pane.tabs.map(t => [t.id, t]));
    if (tabs.size !== pane.tabs.length || !tabs.get(pane.activeTabId)) return null;
    let scope = reportPanes.get(id);
    if (scope?.reduxStore !== reduxStore) {
      scope = { reduxStore, reports: new Map() };
      reportPanes.set(id, scope);
    }
    for (const [key, report] of scope.reports) {
      if (!sameNativeTab(tabs.get(key), report)) {
        scope.reports.delete(key);
        continue;
      }
      for (const [childId, child] of report.children) {
        if (!sameNativeTab(tabs.get(childId), child)) report.children.delete(childId);
      }
    }
    return { scope, treeId, pane, tabs, router };
  }

  function sameNativeTab(tab, ref) {
    return Boolean(tab && tab.id === ref.id && tab.content === ref.content && extractUriFromTab(tab) === ref.uri);
  }

  function reportForPath(live, path) {
    if (!live || !path) return null;
    const matches = [...live.tabs.values()].filter(t => isSameFilePath(uriToPath(extractUriFromTab(t)), path));
    const tab = matches[0];
    if (matches.length !== 1 || !['fileView', 'artifactView'].includes(tab.content?.type ?? tab.content?.case)) return null;
    const cascade = tab.content.fileView?.cascadeId ?? tab.content.artifactView?.cascadeId;
    if (cascade && cascade !== live.treeId.cascadeId) return null;
    return live.scope.reports.get(tab.id) || {
      scope: live.scope, id: tab.id, content: tab.content, uri: extractUriFromTab(tab), path, children: new Map(),
    };
  }

  function rememberReportOpen(report, tab, created) {
    const live = readReportPane();
    if (!tab?.id || !live || live.tabs.get(tab.id) !== tab) return;
    // Once shared, a tab never becomes exclusive again in this lifetime.
    for (const owner of live.scope.reports.values()) {
      const child = owner.children.get(tab.id);
      if (child && owner.id !== report?.id) child.exclusive = false;
    }
    if (!report || live.scope !== report.scope || !sameNativeTab(live.tabs.get(report.id), report) ||
        report.id === tab.id) return;
    const owner = live.scope.reports.get(report.id) || report;
    live.scope.reports.set(report.id, owner);
    if (!owner.children.has(tab.id)) {
      owner.children.set(tab.id, { id: tab.id, uri: extractUriFromTab(tab), content: tab.content, exclusive: created });
    }
  }

  function safeReportChild(live, child) {
    const tab = live.tabs.get(child.id);
    if (!child.exclusive || !sameNativeTab(tab, child) || tab.content.type !== 'fileView' ||
        !child.uri.startsWith('file:') || tab.isPreview || !session) return false;
    const view = tab.content.fileView;
    // Only the known file preview contract created by setContent is eligible.
    if (view?.cascadeId !== live.treeId.cascadeId || !Array.isArray(session.groups)) return false;
    for (const obj of [tab, tab.content, view]) {
      if (('canClose' in obj && obj.canClose !== true) || ('closable' in obj && obj.closable !== true)) return false;
      for (const key of Object.keys(obj)) {
        if (!/edit|dirty|unsaved|saving|conflict|modified|saveState|saveError|pinned|locked|^(pin|lock)$/i.test(key)) continue;
        if (obj[key] === false || (key === 'editState' && obj[key] === 'clean') ||
            (key === 'saveState' && ['clean', 'saved'].includes(obj[key]))) continue;
        return false;
      }
    }
    for (const key of ['pinnedTabIds', 'lockedTabIds', 'dirtyTabIds']) {
      if (key in live.pane && (!Array.isArray(live.pane[key]) || live.pane[key].includes(tab.id))) return false;
    }
    const path = uriToPath(child.uri);
    if (session.groups?.some(g => isSameFilePath(g.anchorPath, path) ||
        g.children?.some(c => (c.locked || c.pinned) && isSameFilePath(c.path, path)))) return false;
    if (editorOverlayVisible || editorInstance) {
      if (live.pane.activeTabId === tab.id || isSameFilePath(path, activeFilePath)) {
        return live.pane.activeTabId === tab.id && isSameFilePath(path, activeFilePath) &&
          editorInstance?.canCloseSafely?.(activeFilePath) === true;
      }
    }
    return true;
  }

  function closeReportChildren(report) {
    const read = () => {
      const live = readReportPane();
      return live?.scope === report.scope && sameNativeTab(live.tabs.get(report.id), report) ? live : null;
    };
    const start = read();
    if (!start) return showToast('面板或报告已变化，请重新打开层级树');
    const active = start.pane.activeTabId;
    if ((editorOverlayVisible || editorInstance) &&
        !isSameFilePath(getActiveNativeTabInfo(start.pane).path, activeFilePath)) {
      return showToast('编辑器与当前标签不一致，已跳过关闭');
    }
    const children = [...(start.scope.reports.get(report.id)?.children.values() || [])];
    children.sort((a, b) => Number(a.id === active) - Number(b.id === active));
    const attempted = new Set();
    for (const child of children) {
      const live = read();
      if (!live || live.pane.activeTabId !== active) break;
      if (!safeReportChild(live, child)) continue;
      attempted.add(child.id);
      try {
        live.scope.reduxStore.dispatch({
          type: 'sidePanelV2/clearContent',
          payload: { panelScope: live.treeId, tabId: child.id, recordClosed: true },
        });
      } catch { /* A rejected action is not proof of removal. */ }
      const after = read();
      if (!after) break;
      if (after.tabs.has(child.id)) continue;
      if (child.id === active) {
        try {
          after.scope.reduxStore.dispatch({
            type: 'sidePanelV2/setActiveTab',
            payload: { panelScope: after.treeId, treeId: after.treeId, tabId: report.id },
          });
        } catch {}
        if (read()?.pane.activeTabId === report.id) {
          setHostRouterTab(after.router, report.id);
          // Returning after cleanup is not a new navigation/history entry.
          teardownActiveFileOverlaysForSwitch();
          activeFilePath = report.path;
          activeIsDirectory = false;
          void refreshState();
        }
      }
    }
    const final = read();
    if (!final) return showToast('面板或报告已变化，已停止关闭');
    const closed = children.filter(child => attempted.has(child.id) && !final.tabs.has(child.id)).length;
    showToast('已关闭 ' + closed + ' 个，保留 ' + (children.length - closed) + ' 个');
    applyNonDestructiveTabFolding();
    void refreshPersistentNavigatorIfOpen();
  }

  function openPathInNativeTab(targetPath, { sourceReport = null, background = false, lineStart = null, isDirectory = false } = {}) {
    const { browserCtx, reduxStore, router } = discoverHostBridge();
    const { hasV2, treeId, pane } = getPaneSlice(reduxStore, browserCtx);
    if (!reduxStore || !treeId) return false;

    const cleanTargetPath = String(targetPath || '').replace(/[\\/]+$/, '');
    const targetKey = normKey(cleanTargetPath);
    const existingTab = Array.isArray(pane?.tabs)
      ? pane.tabs.find((t) => {
          const uri = extractUriFromTab(t);
          return uri && normKey(uriToPath(uri)) === targetKey;
        })
      : null;

    reduxStore.dispatch({
      type: 'sidePanel/setSidePanelOpen',
      payload: { panelScope: treeId, treeId, isOpen: true },
    });

    if (hasV2 && treeId.kind === 'cascadeId') {
      const st = reduxStore.getState();
      if (st.sidePanelV2?.overviewPanelOpen?.[treeId.cascadeId]) {
        reduxStore.dispatch({
          type: 'sidePanelV2/setOverviewPanelOpen',
          payload: { cascadeId: treeId.cascadeId, open: false },
        });
      }
    }

    if (existingTab) {
      rememberReportOpen(sourceReport, existingTab, false);
      if (hasV2 && existingTab.isPreview) {
        reduxStore.dispatch({
          type: 'sidePanelV2/promoteTab',
          payload: { panelScope: treeId, tabId: existingTab.id },
        });
      }
      if (!background) {
        setHostRouterTab(router, existingTab.id);
        reduxStore.dispatch({
          type: hasV2 ? 'sidePanelV2/setActiveTab' : 'sidePanel/setActiveTab',
          payload: { panelScope: treeId, treeId, tabId: existingTab.id },
        });
      }
      return true;
    }

    if (hasV2 && pane?.activeTabId) {
      const activeTabObj = Array.isArray(pane.tabs) ? pane.tabs.find((t) => t.id === pane.activeTabId) : null;
      if (!activeTabObj || activeTabObj.isPreview) {
        reduxStore.dispatch({
          type: 'sidePanelV2/promoteTab',
          payload: { panelScope: treeId, tabId: pane.activeTabId },
        });
      }
    }

    const resolvedIsDir = inferKnownDirectoryFlag(cleanTargetPath, isDirectory);
    const fileUri = pathToHostFileUri(cleanTargetPath);
    const content = resolvedIsDir
      ? { type: 'directoryView', directoryView: { directoryUri: fileUri, ...(treeId.kind === 'cascadeId' ? { cascadeId: treeId.cascadeId } : {}) } }
      : { type: 'fileView', fileView: { fileUri, ...(treeId.kind === 'cascadeId' ? { cascadeId: treeId.cascadeId } : {}), ...(lineStart ? { line: lineStart } : {}) } };

    const setPayload = {
      panelScope: treeId,
      treeId,
      keepOpen: true,
      background: Boolean(background),
      content,
    };
    if (!hasV2) setPayload.tabId = `${resolvedIsDir ? 'directory' : 'file'}__${fileUri}`;

    const before = sourceReport && readReportPane();
    reduxStore.dispatch({
      type: hasV2 ? 'sidePanelV2/setContent' : 'sidePanel/setContent',
      payload: setPayload,
    });

    const paneAfter = getPaneSlice(reduxStore, browserCtx).pane;
    const matchedNewTab = paneAfter?.tabs?.find((t) => {
      const u = extractUriFromTab(t);
      return u && normKey(uriToPath(u)) === targetKey;
    });
    if (before && matchedNewTab && !resolvedIsDir) {
      const created = before.scope === sourceReport.scope && !before.tabs.has(matchedNewTab.id) &&
        paneAfter.tabs.length === before.tabs.size + 1 &&
        paneAfter.tabs.every(t => t === matchedNewTab || before.tabs.has(t.id)) &&
        matchedNewTab.content?.fileView?.fileUri === fileUri;
      rememberReportOpen(sourceReport, matchedNewTab, created);
    }
    const newTabId = matchedNewTab?.id || (!background ? paneAfter?.activeTabId : '') || setPayload.tabId || '';

    if (!background && newTabId) {
      setHostRouterTab(router, newTabId);
      if (!hasV2) {
        reduxStore.dispatch({
          type: 'sidePanel/setActiveTab',
          payload: { panelScope: treeId, treeId, tabId: newTabId },
        });
      }
    }
    return true;
  }

  function readTabMetaFromElement(tabEl) {
    try {
      const fk = Object.keys(tabEl).find((k) => k.startsWith('__reactFiber'));
      let cur = fk ? tabEl[fk] : null;
      for (let i = 0; i < 10 && cur; i++, cur = cur.return) {
        const tab = cur.memoizedProps?.tab;
        if (tab && typeof tab === 'object' && tab.id) return tab;
      }
    } catch {}
    return null;
  }

  function inspectHostTabProtection(pane, tab, { respectPinned = true } = {}) {
    if (!pane || !tab) return { protected: false, reason: '' };
    const uri = extractUriFromTab(tab);
    const tabPath = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
    if (editorOverlayVisible || editorInstance) {
      const isEditorTab =
        pane.activeTabId === tab.id || (Boolean(tabPath) && Boolean(activeFilePath) && isSameFilePath(tabPath, activeFilePath));
      if (isEditorTab) {
        const safe =
          pane.activeTabId === tab.id &&
          Boolean(tabPath) &&
          isSameFilePath(tabPath, activeFilePath) &&
          editorInstance?.canCloseSafely?.(activeFilePath) === true;
        if (!safe) return { protected: true, reason: 'aw_editor_dirty' };
      }
    }
    const objs = [tab, tab.content, tab.content?.fileView, tab.content?.artifactView].filter(Boolean);
    for (const obj of objs) {
      if (('canClose' in obj && obj.canClose !== true) || ('closable' in obj && obj.closable !== true)) {
        return { protected: true, reason: 'host_locked' };
      }
      for (const key of Object.keys(obj)) {
        if (/^(?:is|has)?(?:dirty|unsaved|saving|conflict|modified)$|^(?:saveState|saveError|editState)$/i.test(key)) {
          const v = obj[key];
          if (v === false || v === null || v === undefined || v === '') continue;
          if (key === 'editState' && v === 'clean') continue;
          if (key === 'saveState' && (v === 'clean' || v === 'saved')) continue;
          return { protected: true, reason: 'host_dirty' };
        }
        if (respectPinned && /^(?:is)?(?:pinned|locked|pin|lock)$/i.test(key)) {
          const v = obj[key];
          if (v && v !== 'none') return { protected: true, reason: 'host_locked' };
        }
      }
    }
    if (Array.isArray(pane.dirtyTabIds) && pane.dirtyTabIds.includes(tab.id)) {
      return { protected: true, reason: 'host_dirty' };
    }
    if (respectPinned) {
      for (const key of ['pinnedTabIds', 'lockedTabIds']) {
        if (Array.isArray(pane[key]) && pane[key].includes(tab.id)) {
          return { protected: true, reason: 'host_locked' };
        }
      }
    }
    return { protected: false, reason: '' };
  }

  function getAnchorProtectedPathSet() {
    const out = new Set();
    for (const g of session?.groups || []) {
      if (g?.anchorPath) out.add(normKey(g.anchorPath));
    }
    return out;
  }

  function getTabCleanupSummary(paneOverride = null) {
    const pane = paneOverride || (() => {
      const { browserCtx, reduxStore } = discoverHostBridge();
      return getPaneSlice(reduxStore, browserCtx).pane;
    })();
    const tabs = Array.isArray(pane?.tabs) ? pane.tabs : [];
    const anchorKeys = getAnchorProtectedPathSet();
    let anchorOpenCount = 0;
    let nonAnchorCount = 0;
    for (const t of tabs) {
      const uri = extractUriFromTab(t);
      const p = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
      if (p && anchorKeys.has(normKey(p))) anchorOpenCount++;
      else nonAnchorCount++;
    }
    const hasUnsavedEditor = Boolean(
      (editorOverlayVisible || editorInstance) &&
      activeFilePath &&
      editorInstance?.canCloseSafely?.(activeFilePath) !== true
    );
    return {
      totalTabs: tabs.length,
      anchorOpenCount,
      nonAnchorCount,
      hasUnsavedEditor,
    };
  }

  function findNativeTabElement(tabId, tabPath = '') {
    const tabBar = getNativeTabBar(getRightPaneColumn());
    if (!tabBar) return null;
    const normTarget = tabPath ? normKey(tabPath) : '';
    for (const tabEl of tabBar.querySelectorAll('.agy-aux-tab')) {
      const meta = readTabMetaFromElement(tabEl);
      if (tabId && (meta?.id === tabId || tabEl.getAttribute('data-tab-id') === tabId || tabEl.getAttribute('data-id') === tabId)) {
        return tabEl;
      }
      if (normTarget) {
        const u = extractUriFromTab(meta);
        if (u && normKey(uriToPath(u)) === normTarget) return tabEl;
      }
    }
    return null;
  }

  function clickNativeTabCloseButton(tabEl) {
    if (!tabEl) return false;
    const btn =
      tabEl.querySelector('button[aria-label^="Close "], button[aria-label*="关闭"], button[title^="Close"], button[title*="关闭"]') ||
      tabEl.querySelector('button');
    if (!btn || btn.disabled) return false;
    try {
      btn.click();
      return true;
    } catch {
      return false;
    }
  }

  function closeNativeTabsBatch(mode, { anchorTabId = '', respectPinned = true } = {}) {
    const { browserCtx, reduxStore, router } = discoverHostBridge();
    const { hasV2, treeId, pane } = getPaneSlice(reduxStore, browserCtx);
    if (!reduxStore || !treeId || !Array.isArray(pane?.tabs) || !pane.tabs.length) {
      showToast('当前没有可关闭的标签页');
      return { ok: false, closed: 0, protectedCount: 0 };
    }
    const tabs = pane.tabs.slice();
    const resolvedAnchorId = anchorTabId || pane.activeTabId || tabs[0]?.id || '';
    const targetIdx = tabs.findIndex((t) => t.id === resolvedAnchorId);
    let candidates = [];
    if (mode === 'one') {
      if (targetIdx >= 0) candidates = [tabs[targetIdx]];
    } else if (mode === 'others') {
      candidates = targetIdx >= 0 ? tabs.filter((t) => t.id !== tabs[targetIdx].id) : [];
    } else if (mode === 'left') {
      candidates = targetIdx > 0 ? tabs.slice(0, targetIdx) : [];
    } else if (mode === 'right') {
      candidates = targetIdx >= 0 && targetIdx < tabs.length - 1 ? tabs.slice(targetIdx + 1) : [];
    } else if (mode === 'keep_anchors') {
      const anchorKeys = getAnchorProtectedPathSet();
      candidates = tabs.filter((t) => {
        const uri = extractUriFromTab(t);
        const p = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
        return !(p && anchorKeys.has(normKey(p)));
      });
    } else if (mode === 'all') {
      candidates = tabs;
    }

    if (!candidates.length) {
      if (mode === 'keep_anchors') showToast('已保留母页，暂无其他可关闭标签');
      else showToast('没有可关闭的标签页');
      return { ok: true, closed: 0, protectedCount: 0 };
    }

    const activeIdBefore = pane.activeTabId;
    const closable = [];
    const protectedList = [];
    const enforcePin = mode !== 'one' && respectPinned;
    for (const t of candidates) {
      const guard = inspectHostTabProtection(pane, t, { respectPinned: enforcePin });
      if (guard.protected) protectedList.push({ tab: t, reason: guard.reason });
      else closable.push(t);
    }

    // Close background tabs first and the currently active tab last to avoid redundant active-tab thrashing
    closable.sort((a, b) => Number(a.id === activeIdBefore) - Number(b.id === activeIdBefore));
    const closableIds = new Set(closable.map((t) => t.id));
    const survivingTabs = tabs.filter((t) => !closableIds.has(t.id));
    const nextActiveAfterClose = survivingTabs.length ? survivingTabs[survivingTabs.length - 1].id : '';
    const activeWasClosable = closableIds.has(activeIdBefore);

    const dispatchCloseTab = (tabId) => {
      try {
        if (hasV2) {
          reduxStore.dispatch({
            type: 'sidePanelV2/clearContent',
            payload: { panelScope: treeId, tabId, recordClosed: true },
          });
        } else {
          reduxStore.dispatch({
            type: 'sidePanel/clearContent',
            payload: { treeId, tabId, recordClosed: true },
          });
        }
      } catch {}
    };

    const isTabStillOpen = (tabId) => {
      const cur = getPaneSlice(reduxStore, browserCtx).pane;
      return Boolean(Array.isArray(cur?.tabs) && cur.tabs.some((x) => x.id === tabId));
    };

    for (const t of closable) {
      const uri = extractUriFromTab(t);
      const tPath = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
      if (t.id === activeIdBefore) {
        // Clear/redirect host URL ?tab= first so Antigravity router cannot resurrect the closed active tab
        setHostRouterTab(router, nextActiveAfterClose);
        // Prefer Antigravity's own tab close button for the active/last tab so host closes tab + empty panel cleanly
        const activeTabEl = findNativeTabElement(t.id, tPath);
        clickNativeTabCloseButton(activeTabEl);
        if (isTabStillOpen(t.id)) {
          dispatchCloseTab(t.id);
        }
      } else {
        dispatchCloseTab(t.id);
        if (isTabStillOpen(t.id)) {
          clickNativeTabCloseButton(findNativeTabElement(t.id, tPath));
        }
      }
    }

    const afterPane = getPaneSlice(reduxStore, browserCtx).pane;
    const remainingTabs = Array.isArray(afterPane?.tabs) ? afterPane.tabs : [];
    const remainingIds = new Set(remainingTabs.map((t) => t.id));
    const closedCount = closable.filter((t) => !remainingIds.has(t.id)).length;
    const keptProtected = protectedList.length + (closable.length - closedCount);

    if (remainingTabs.length === 0) {
      setHostRouterTab(router, '');
      if (readReduxRightOpen(reduxStore, treeId) !== false) {
        try {
          reduxStore.dispatch({
            type: 'sidePanel/setSidePanelOpen',
            payload: { panelScope: treeId, treeId, isOpen: false },
          });
        } catch {}
      }
      teardownActiveFileOverlaysForSwitch();
      closeAllNavigators();
      closePopover();
      activeFilePath = '';
      activeIsDirectory = false;
      scheduleSync();
    } else if (activeWasClosable && !remainingIds.has(activeIdBefore)) {
      setHostRouterTab(router, afterPane?.activeTabId || nextActiveAfterClose || '');
      teardownActiveFileOverlaysForSwitch();
      scheduleSync();
      void refreshPersistentNavigatorIfOpen();
    } else {
      applyNonDestructiveTabFolding();
      renderStrip();
      void refreshPersistentNavigatorIfOpen();
    }

    const hasDirtyProtected = protectedList.some(
      (x) => x.reason === 'aw_editor_dirty' || x.reason === 'host_dirty'
    );
    const protLabel = hasDirtyProtected ? '未保存或受保护' : '受保护';
    if (mode === 'all') {
      if (closedCount > 0 && keptProtected === 0) showToast(`已关闭全部 ${closedCount} 个标签页`);
      else if (closedCount > 0) showToast(`已关闭 ${closedCount} 个标签页，保留 ${keptProtected} 个${protLabel}标签`);
      else if (keptProtected > 0) showToast(`已保护 ${keptProtected} 个${hasDirtyProtected ? '未保存编辑' : '受保护'}标签，未执行关闭`);
    } else if (mode === 'keep_anchors') {
      if (closedCount > 0 && keptProtected === 0) showToast(`已保留母页，关闭其余 ${closedCount} 个标签页`);
      else if (closedCount > 0) showToast(`已保留母页及 ${keptProtected} 个受保护标签，关闭 ${closedCount} 个标签页`);
      else showToast(`已保留母页${keptProtected > 0 ? `及 ${keptProtected} 个受保护标签` : ''}，暂无其他可关闭标签`);
    } else if (mode === 'one') {
      if (closedCount === 0 && keptProtected > 0) {
        showToast(hasDirtyProtected ? '当前标签存在未保存改动，已跳过关闭' : '当前标签受保护，已跳过关闭');
      }
    } else {
      if (closedCount > 0 && keptProtected === 0) showToast(`已关闭 ${closedCount} 个标签页`);
      else if (closedCount > 0) showToast(`已关闭 ${closedCount} 个标签页，保留 ${keptProtected} 个${protLabel}标签`);
      else if (keptProtected > 0) showToast(`已保护 ${keptProtected} 个${hasDirtyProtected ? '未保存编辑' : '受保护'}标签，未执行关闭`);
    }

    return { ok: true, closed: closedCount, protectedCount: keptProtected, remaining: remainingTabs.length };
  }

  function closeNativeTabsByKeys(keysToClose) {
    if (!keysToClose || !keysToClose.length) return;
    const set = new Set(keysToClose.map(normKey));
    const { browserCtx, reduxStore } = discoverHostBridge();
    const { hasV2, treeId, pane } = getPaneSlice(reduxStore, browserCtx);
    if (hasV2 && reduxStore && treeId && Array.isArray(pane?.tabs)) {
      for (const t of pane.tabs) {
        const uri = extractUriFromTab(t);
        if (uri && set.has(normKey(uriToPath(uri)))) {
          reduxStore.dispatch({
            type: 'sidePanelV2/clearContent',
            payload: { panelScope: treeId, tabId: t.id, recordClosed: true },
          });
        }
      }
      return;
    }
    const tabBar = getNativeTabBar(getRightPaneColumn());
    if (!tabBar) return;
    for (const tabEl of tabBar.querySelectorAll('.agy-aux-tab')) {
      const uri = extractUriFromTab(readTabMetaFromElement(tabEl));
      if (uri && set.has(normKey(uriToPath(uri)))) {
        tabEl.querySelector('button[aria-label^="Close "], button[aria-label*="关闭"]')?.click?.();
      }
    }
  }

  function applyNonDestructiveTabFolding() {
    const tabBar = getNativeTabBar(getRightPaneColumn());
    if (!tabBar) return;
    const shouldFold = settings.foldChildTabsInNativeBar !== false;
    const foldedKeys = new Set();
    if (shouldFold && session?.groups) {
      for (const g of session.groups) {
        for (const c of g.children || []) foldedKeys.add(normKey(c.path));
      }
    }
    for (const tabEl of tabBar.querySelectorAll('.agy-aux-tab')) {
      const uri = extractUriFromTab(readTabMetaFromElement(tabEl));
      const pKey = uri ? normKey(uriToPath(uri)) : '';
      const isCurActive = pKey && pKey === normKey(activeFilePath);
      if (pKey && foldedKeys.has(pKey) && !isCurActive) tabEl.setAttribute('data-aw-hidden-tab', '1');
      else tabEl.removeAttribute('data-aw-hidden-tab');
    }
  }

  function isKnownOutlinkDirectory(absPath) {
    const k = normKey(absPath);
    if (!k) return false;
    return Boolean((activeFileLinks?.outlinks || []).some((o) => o?.isDirectory && normKey(o.resolvedPath) === k));
  }

  // ── Extract Link Meta (Scoped strictly away from breadcrumb div[data-uri]) ──
  function extractLinkMetaFromTarget(rawEl) {
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || el.closest?.('[data-aw-owned="1"], [data-testid="agent-input-box"], .ag-omni-menu, .ag-prism-thought-overlay')) {
      return null;
    }
    const outsideSidebar = !getRightPaneColumn()?.contains(el);
    const carrier = el.closest?.('button.inline-pill, [data-testid="entity-pill"], [data-file-uri]') ||
      (outsideSidebar && el.closest?.('[data-uri],img[src],code'));
    if (carrier || outsideSidebar) {
      const makeMeta = (value,node) => {
        if (typeof value !== 'string' || !value || value.length > 4096 || /[\r\n]/.test(value)) return null;
        const raw = value.trim().replace(/^"(.*)"$/, '$1'), p = uriToPath(raw);
        if (!isLocalAbsolutePath(p)) return null;
        const cleanP = p.replace(/[\\/]+$/, '');
        return {path:cleanP,uri:raw,title:baseName(cleanP),lineStart:Number(node?.getAttribute?.('data-line-start')) || null,
          isDirectory:/[\\/]$/.test(raw) || isKnownOutlinkDirectory(cleanP)};
      };
      if (carrier) {
        for (const raw of [carrier.dataset.fileUri,carrier.dataset.uri,carrier.getAttribute('src'),carrier.title,
          carrier.tagName === 'CODE' ? carrier.textContent : null]) {
          const result = makeMeta(raw,carrier);
          if (result) return result;
        }
      }
      // Host chips may render only a filename. Read known path fields, not arbitrary fiber state.
      try {
        let node=carrier || el;
        for(let depth=0;node && depth<3;depth++,node=node.parentElement) {
          const fk=Object.keys(node).find(k=>k.startsWith('__reactFiber'));
          let cur=fk && node[fk];
          for(let i=0;cur && i<6;i++,cur=cur.return) {
            const props=cur.memoizedProps || {};
            for(const raw of [props.fileUri,props.artifactUri,props.uri,props.filePath,props.path,props.href]) {
              const result=makeMeta(raw,node); if(result) return result;
            }
          }
        }
      } catch {}
    }
    const anchor = el.closest?.('a[href]');
    if (anchor) {
      const href = String(anchor.getAttribute('href') || '').trim();
      if (!href || href.startsWith('#') || /^(?:https?:|mailto:|tel:|javascript:|customization:|sidecar:)/i.test(href)) return null;
      const resolved = resolvePathRelativeToActive(href);
      if (resolved) {
        const cleanP = String(resolved.path || '').replace(/[\\/]+$/, '');
        const isDirectory = /[\\/]$/.test(href) || isKnownOutlinkDirectory(cleanP);
        return { path: cleanP, uri: href, title: baseName(cleanP), lineStart: resolved.lineStart, isDirectory };
      }
    }
    return null;
  }

  /**
   * Detects clickable file/folder rows inside Antigravity's native `directoryView` (`YYc`) component
   * via read-only React fiber inspection, strictly scoped away from breadcrumbs and sidebar trees.
   */
  function extractDirectoryRowMetaFromTarget(rawEl) {
    if (!activeIsDirectory || !activeFilePath) return null;
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || !isInsideRightContent(el)) return null;
    if (el.closest?.('[data-aw-owned="1"], [role="treeitem"], button, a[href], [data-uri], [data-file-uri]')) {
      return null;
    }

    const contentEl = getContentContainer(getRightPaneColumn());
    let curEl = el;
    for (let depth = 0; depth < 6 && curEl && curEl !== contentEl; depth++, curEl = curEl.parentElement) {
      try {
        const fk = Object.keys(curEl).find((k) => k.startsWith('__reactFiber'));
        const fiber = fk ? curEl[fk] : null;
        if (!fiber) continue;
        const rowKey = typeof fiber.key === 'string' ? fiber.key : '';
        const mp = fiber.memoizedProps;
        const looksLikeFileUri = /^(?:file:\/\/|antigravity-ide:\/\/|vscode-file:\/\/)/i.test(rowKey);
        if (!looksLikeFileUri || (typeof mp?.onClick !== 'function' && typeof mp?.onDoubleClick !== 'function')) {
          continue;
        }
        // Verify we are genuinely inside Antigravity's DirectoryView (`directoryUri` ancestor prop)
        let insideDirView = false;
        let anc = fiber.return;
        for (let up = 0; up < 18 && anc; up++, anc = anc.return) {
          if (typeof anc.memoizedProps?.directoryUri === 'string' && anc.memoizedProps.directoryUri) {
            insideDirView = true;
            break;
          }
        }
        if (!insideDirView) continue;

        const cleanPath = uriToPath(rowKey).replace(/[\\/]+$/, '');
        if (!cleanPath || normKey(cleanPath) === normKey(activeFilePath)) continue;

        // Inspect child icon fiber (`<ZI uri={w.uri} isDirectory={x} />`) for exact directory flag
        let detectedDir = null;
        const queue = fiber.child ? [fiber.child] : [];
        let steps = 0;
        while (queue.length && steps++ < 16) {
          const cf = queue.shift();
          if (!cf) continue;
          const cmp = cf.memoizedProps;
          if (cmp && typeof cmp === 'object' && typeof cmp.isDirectory === 'boolean' && (!cmp.uri || cmp.uri === rowKey)) {
            detectedDir = cmp.isDirectory;
            break;
          }
          if (cf.child) queue.push(cf.child);
          if (cf.sibling) queue.push(cf.sibling);
        }
        if (detectedDir === null) {
          const cleanKey = normKey(cleanPath);
          const knownDirectFile = Boolean(
            (cachedNavContext?.current?.children || []).some((ch) => !ch.isDirectory && normKey(ch.path) === cleanKey)
          );
          detectedDir = knownDirectFile ? false : /[\\/]$/.test(rowKey);
        }

        return {
          path: cleanPath,
          uri: rowKey,
          title: baseName(cleanPath),
          lineStart: null,
          isDirectory: Boolean(detectedDir),
          fromDirectoryRow: true,
        };
      } catch {}
    }
    return null;
  }

  function resolvePathRelativeToActive(rawHref) {
    const clean = String(rawHref || '').trim();
    const lm = /^(.*?)(?:#L(\d+)(?:-L?\d+)?)?$/i.exec(clean);
    const part = lm ? lm[1] : clean;
    const lineStart = lm?.[2] ? Number(lm[2]) : null;
    if (/^(?:file:\/|[A-Za-z]:[\\/])/i.test(part)) return { path: uriToPath(part), lineStart };
    if (part.startsWith('/') && activeFilePath.startsWith('/')) return { path: uriToPath(part), lineStart };
    if (!activeFilePath) return null;
    const isPosix = activeFilePath.startsWith('/') && !/^[A-Za-z]:/.test(activeFilePath);
    const dir = parentDirPath(activeFilePath);
    if (!dir) return null;
    const stack = [];
    for (const s of (dir.replace(/\\/g, '/') + '/' + part).split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') stack.pop();
      else stack.push(s);
    }
    return { path: isPosix ? '/' + stack.join('/') : stack.join('\\'), lineStart };
  }

  // ── NavContext, Previews & Navigator Controllers ────────────────────────
  async function fetchPreview(targetPath, opts = {}) {
    const animated = opts.animated !== undefined ? opts.animated : settings.videoPreviewAnimated !== false;
    const res = await callRpc('getPreview', { path: targetPath, animated }, 6500);
    if (res && res.ok) return res;
    // Graceful fallback if un-restarted older sidecar is running
    const fb = await callRpc('readFile', { path: targetPath }, 3500);
    if (fb && fb.ok) {
      const txt = String(fb.text || '');
      const snippetText = txt.split(/\r?\n/).slice(0, 18).join('\n').trimEnd();
      return {
        ok: true,
        kind: 'text',
        path: targetPath,
        title: baseName(targetPath),
        ext: (baseName(targetPath).split('.').pop() || '').toLowerCase(),
        encoding: fb.encoding,
        snippetText,
        truncated: txt.length > snippetText.length,
      };
    }
    return { ok: false, error: res?.error || '无法加载预览' };
  }

  function getSyncNavContext(scopeOverride = '') {
    const { browserCtx, reduxStore } = discoverHostBridge();
    const { pane } = getPaneSlice(reduxStore, browserCtx);
    const openTabs = collectNativeOpenTabs(pane);
    if (
      cachedNavContext &&
      normKey(cachedNavContext.activePath) === normKey(activeFilePath) &&
      Boolean(cachedNavContext.current?.isDirectory) === Boolean(activeIsDirectory) &&
      (!scopeOverride || cachedNavContext.childSourceScope === scopeOverride)
    ) {
      return cachedNavContext;
    }
    if (!S) return null;
    return S.buildFallbackNavContext({
      session,
      settings,
      activePath: activeFilePath,
      activeIsDirectory,
      activeLinks: activeFileLinks,
      openTabs,
      scopeOverride,
    });
  }

  async function fetchNavContext(scopeOverride = '') {
    if (!activeFilePath) return null;
    const { browserCtx, reduxStore } = discoverHostBridge();
    const { pane } = getPaneSlice(reduxStore, browserCtx);
    const openTabs = collectNativeOpenTabs(pane);
    const wsRoots = discoverWorkspaceRoots(reduxStore);
    const res = await callRpc('getNavContext', {
      path: activeFilePath,
      isDirectory: activeIsDirectory,
      openTabs,
      scope: scopeOverride || navScopeOverride || '',
      workspaceRoots: wsRoots,
    });
    if (res && res.ok && res.current) {
      cachedNavContext = res;
      return res;
    }
    const fb = getSyncNavContext(scopeOverride || navScopeOverride);
    cachedNavContext = fb;
    return fb;
  }

  function getTheme() {
    return settings?.theme || 'auto';
  }

  function ensureSharedInstances() {
    const getDynamicCfg = () =>
      W.AnchorWheelSoundwave?.resolveWheelDynamicConfig
        ? W.AnchorWheelSoundwave.resolveWheelDynamicConfig(settings)
        : {
            enabled: Boolean(settings?.theme === 'soundwave' || settings?.wheelSoundwaveEnabled),
            level: settings?.theme === 'soundwave' || settings?.wheelSoundwaveEnabled ? 'full' : 'off',
            effect: settings?.wheelDynamicEffect || 'soundwave',
          };
    const isSoundwaveOn = () => Boolean(getDynamicCfg().enabled);
    const getEffectStyle = () => getDynamicCfg().effect;
    const getMotionLevel = () => getDynamicCfg().level;
    const getHotkey = () => settings?.tabCustomHotkey || 'Tab';
    const sharedPreviewOpts = {
      document: D,
      mountRoot: D.body,
      fetchPreview,
      getTheme,
      isSoundwaveEnabled: isSoundwaveOn,
      getEffectStyle,
      getMotionLevel,
      getDelayMs: () => settings.hoverPreviewDelayMs ?? 250,
      getAnimated: () => settings.videoPreviewAnimated !== false,
      isPreviewEnabled: () => settings.hoverPreviewEnabled !== false,
    };
    if (!wheelInstance && W.AnchorWheelUI) {
      wheelInstance = W.AnchorWheelUI.createRadialWheel(sharedPreviewOpts);
    }
    if (!bilateralInstance && W.AnchorWheelBilateral) {
      bilateralInstance = W.AnchorWheelBilateral.createBilateralWheel(sharedPreviewOpts);
    }
    if (!layoutWheelInstance && W.AnchorWheelLayout) {
      layoutWheelInstance = W.AnchorWheelLayout.createLayoutWheel({
        document: D,
        mountRoot: D.body,
        getTheme,
        isSoundwaveEnabled: isSoundwaveOn,
        getEffectStyle,
        getMotionLevel,
      });
    }
    if (!aeTreeInstance && W.AnchorWheelTree) {
      aeTreeInstance = W.AnchorWheelTree.createAeTree({
        ...sharedPreviewOpts,
        getHotkey,
        onContextMenuNode: (node, ev) => {
          if (!node?.path) return;
          openUnifiedEntityMenu(
            {
              kind: node.isDirectory ? 'directory' : 'file',
              path: node.path,
              resolvedPath: node.path,
              title: node.title || baseName(node.path),
              isDirectory: Boolean(node.isDirectory),
              openable: true,
            },
            ev.clientX,
            ev.clientY,
            { keepTree: true }
          );
        },
      });
    }
    if (!settingsModalInstance && W.AnchorWheelSettingsModal) {
      settingsModalInstance = W.AnchorWheelSettingsModal.createSettingsModal({ document: D, mountRoot: D.body });
    }
    if (!fileFinderModalInstance && W.AnchorWheelFileFinder) {
      fileFinderModalInstance = W.AnchorWheelFileFinder.createFileFinderModal({
        container: D.body,
        getTheme: () => settings?.theme || 'auto',
        getClickMotion: () => Boolean(settings?.uiClickMotionEnabled),
        getWorkspaceRoots: () => getCurrentWorkspaceRoots(),
        searchFiles: (params = {}) => callRpc('searchConversationFiles', params, 20000),
        onOpenFile: async (item) => {
          if (!item?.path) return;
          const ok = openPathInNativeTab(item.path);
          if (!ok) showToast('未能打开目标文件标签');
        },
        onQuoteFile: async (item, formatted) => {
          const text =
            formatted ||
            W.AnchorWheelEntityActions?.formatEntityForComposer?.(
              { kind: 'file', path: item?.path || '', isDirectory: false },
              getCurrentWorkspaceRoots()
            ) ||
            '';
          if (!text) return false;
          await quoteTextToHostComposer(text, `已引用到输入框：${baseName(item?.path || '')}`);
          return true;
        },
        onPinAnchor: async (item) => {
          if (!item?.path) return;
          const res = await callRpc('sessionOp', {
            op: 'pinAnchor',
            path: item.path,
            title: item.name || baseName(item.path),
            isDirectory: false,
          });
          if (res?.ok && res.session) {
            session = res.session;
            applyNonDestructiveTabFolding();
            renderStrip();
            showToast(`已固定为母页：${baseName(item.path)}`);
          }
        },
        onOpenConversation: async (item) => openConversationById(item?.conversationId),
        onRevealFile: async (item) => {
          if (!item?.path) return;
          const res = await callRpc(
            'revealInExplorer',
            { path: item.path, preferDirectory: Boolean(item.preferDirectory) },
            8000
          );
          if (!res?.ok) showToast(`定位文件夹失败：${res?.error || '未知错误'}`);
        },
        onNotify: (msg) => showToast(msg),
      });
    }
  }

  function isAnyTabNavigatorOpen() {
    return Boolean(
      activeTabTriggerMode && (aeTreeInstance?.isOpen?.() || bilateralInstance?.isOpen?.() || wheelInstance?.isOpen?.())
    );
  }

  function sweepOrphanPreviewCards() {
    try {
      for (const el of D.querySelectorAll('.aw-preview-card')) {
        try { el.remove(); } catch {}
      }
    } catch {}
  }

  function closeAllNavigators() {
    activeTabTriggerMode = false;
    holdWheelActiveButton = -1;
    wheelInstance?.close?.();
    bilateralInstance?.close?.();
    layoutWheelInstance?.close?.();
    aeTreeInstance?.close?.();
    sweepOrphanPreviewCards();
  }

  function findLeftSidebarToggleButton() {
    const rightCol = getRightPaneColumn();
    const maxLeft = Math.max(360, (W.innerWidth || 1400) * 0.55);
    const visible = Array.from(D.querySelectorAll('[data-testid="sidebar-toggle"]'))
      .filter((b) => {
        if (rightCol && rightCol.contains(b)) return false;
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .map((b) => ({ el: b, rect: b.getBoundingClientRect() }));

    const topBar = visible
      .filter((x) => x.rect.top < 110 && x.rect.left < maxLeft)
      .sort((a, b) => a.rect.left - b.rect.left);
    if (topBar.length) return topBar[0].el;

    visible.sort((a, b) => a.rect.left - b.rect.left);
    return visible[0]?.el || null;
  }

  function resolvePaneTreeIdFromTarget(targetEl, reduxStore, browserCtx) {
    if (targetEl && targetEl.nodeType === 1) {
      const cidEl = targetEl.closest?.('[data-cascade-id]');
      const domCid = cidEl?.getAttribute?.('data-cascade-id') || '';
      if (GUID_RE.test(domCid)) {
        return { kind: 'cascadeId', cascadeId: domCid };
      }
      try {
        let domCur = targetEl.closest?.('[data-testid="conversation-view"]') || targetEl;
        let fiber = null;
        for (let depth = 0; domCur && depth < 8 && !fiber; depth++) {
          for (const k of Object.keys(domCur)) {
            if (k.startsWith('__reactFiber') && domCur[k]) {
              fiber = domCur[k];
              break;
            }
          }
          domCur = domCur.parentElement;
        }
        let steps = 0;
        while (fiber && steps++ < 80) {
          const mp = fiber.memoizedProps;
          if (mp && typeof mp === 'object') {
            if (mp.panelScope && typeof mp.panelScope.kind === 'string') return mp.panelScope;
            if (mp.treeId && typeof mp.treeId.kind === 'string') return mp.treeId;
            if (typeof mp.cascadeId === 'string' && GUID_RE.test(mp.cascadeId)) {
              return { kind: 'cascadeId', cascadeId: mp.cascadeId };
            }
            if (typeof mp.value?.getTargetTreeId === 'function') {
              const t = mp.value.getTargetTreeId();
              if (t && typeof t.kind === 'string') return t;
            }
          }
          fiber = fiber.return;
        }
      } catch {}
    }
    return resolveHostTreeId(reduxStore, browserCtx);
  }

  function getReduxSidePanelPane(st, treeId) {
    if (!st?.sidePanel || !treeId) return null;
    if (treeId.kind === 'cascadeId') return st.sidePanel.conversationPanes?.[treeId.cascadeId] || null;
    if (treeId.kind === 'newConversation') {
      return st.sidePanel.newConversationPanes?.[treeId.projectId || treeId.paneId || treeId.id] || null;
    }
    if (treeId.kind === 'home') return st.sidePanel.homePane || null;
    if (treeId.kind === 'customView') return st.sidePanel.customViewPanes?.[treeId.viewId] || null;
    return null;
  }

  function readReduxRightOpen(reduxStore, treeId) {
    const st = reduxStore?.getState?.();
    const pane = getReduxSidePanelPane(st, treeId);
    return typeof pane?.isPaneOpen === 'boolean' ? pane.isPaneOpen : null;
  }

  function readReduxOverviewOpen(reduxStore, treeId) {
    if (!treeId || treeId.kind !== 'cascadeId' || !treeId.cascadeId) return null;
    const st = reduxStore?.getState?.();
    const val = st?.sidePanelV2?.overviewPanelOpen?.[treeId.cascadeId];
    return typeof val === 'boolean' ? val : null;
  }

  function getHostLayoutState(targetEl = null) {
    const { browserCtx, reduxStore } = discoverHostBridge();
    const st = reduxStore?.getState?.() || {};
    const treeId = resolvePaneTreeIdFromTarget(targetEl, reduxStore, browserCtx);

    let leftOpen = false;
    if (typeof st.sideBar?.isOpen === 'boolean') {
      leftOpen = st.sideBar.isOpen;
    } else {
      const sbItem = D.querySelector('[data-testid="conversation-row-sidebar"], [data-testid="sidebar-search-button"]');
      leftOpen = Boolean(sbItem && sbItem.getBoundingClientRect().width > 20);
    }

    const spPane = getReduxSidePanelPane(st, treeId);
    const col = getRightPaneColumn();
    const colWidth = col && col.isConnected ? col.getBoundingClientRect().width : 0;
    const domRightVisible = colWidth > 80;

    let rightOpen = false;
    if (typeof spPane?.isPaneOpen === 'boolean') {
      if (spPane.isPaneOpen) {
        const hasZeroTabs = Array.isArray(spPane.tabs) && spPane.tabs.length === 0;
        const collapsedDomCol = Boolean(col && col.isConnected && colWidth <= 2);
        rightOpen = !(hasZeroTabs && !domRightVisible) && !collapsedDomCol;
      } else {
        rightOpen = false;
      }
    } else {
      rightOpen = domRightVisible;
    }

    const canOverview = Boolean(treeId?.kind === 'cascadeId' && treeId.cascadeId);
    const ovEl = D.querySelector('[data-testid="overview-panel"]');
    const ovRect = ovEl && ovEl.isConnected ? ovEl.getBoundingClientRect() : null;
    const domOverviewOpen = Boolean(ovRect && ovRect.width > 60 && ovRect.height > 60);
    const reduxOverview = readReduxOverviewOpen(reduxStore, treeId);
    const overviewOpen = typeof reduxOverview === 'boolean' ? (reduxOverview || domOverviewOpen) : domOverviewOpen;
    const maximized = Boolean(st.layout?.isSidePanelMaximized);

    return { leftOpen, rightOpen, overviewOpen, canOverview, maximized, treeId, reduxStore };
  }

  function executeHostLayoutAction(actionId, targetEl = null) {
    const ls = getHostLayoutState(targetEl);
    const { reduxStore, treeId } = ls;

    if (actionId === 'collapse_left') {
      if (!ls.leftOpen) return true;
      const btn = findLeftSidebarToggleButton();
      if (btn) {
        btn.click();
        return true;
      }
      if (reduxStore) {
        try { reduxStore.dispatch({ type: 'sideBar/setIsOpen', payload: false }); } catch {}
        return reduxStore.getState?.()?.sideBar?.isOpen === false;
      }
      return false;
    }

    if (actionId === 'expand_left') {
      if (ls.maximized && reduxStore) {
        try { reduxStore.dispatch({ type: 'layout/setSidePanelMaximized', payload: false }); } catch {}
      }
      if (ls.leftOpen) return true;
      const btn = findLeftSidebarToggleButton();
      if (btn) {
        btn.click();
        return true;
      }
      if (reduxStore) {
        try { reduxStore.dispatch({ type: 'sideBar/setIsOpen', payload: true }); } catch {}
        return reduxStore.getState?.()?.sideBar?.isOpen === true;
      }
      return false;
    }

    if (actionId === 'expand_right') {
      let toggledAuxDom = false;
      let rightReady = ls.rightOpen;
      if (reduxStore && treeId) {
        try {
          reduxStore.dispatch({
            type: 'sidePanel/setSidePanelOpen',
            payload: { panelScope: treeId, treeId, isOpen: true },
          });
        } catch {}
        if (readReduxRightOpen(reduxStore, treeId) === true) {
          rightReady = true;
        }
      }
      if (!rightReady && !ls.rightOpen) {
        const auxBtn = D.querySelector('[data-testid="toggle-aux-sidebar"]');
        if (auxBtn) {
          auxBtn.click();
          toggledAuxDom = true;
          rightReady = true;
        }
      }
      if (ls.overviewOpen) {
        let ovClosed = false;
        if (reduxStore && ls.canOverview) {
          try {
            reduxStore.dispatch({
              type: 'sidePanelV2/setOverviewPanelOpen',
              payload: { cascadeId: treeId.cascadeId, open: false },
            });
          } catch {}
          if (readReduxOverviewOpen(reduxStore, treeId) === false) {
            ovClosed = true;
          }
        }
        if (!ovClosed && !toggledAuxDom) {
          D.querySelector('[data-testid="toggle-overview-panel"]')?.click?.();
        }
      }
      return rightReady || ls.overviewOpen;
    }

    if (actionId === 'collapse_right') {
      if (ls.maximized && reduxStore) {
        try { reduxStore.dispatch({ type: 'layout/setSidePanelMaximized', payload: false }); } catch {}
      }
      let acted = false;
      if (ls.rightOpen) {
        let closedRight = false;
        if (reduxStore && treeId) {
          try {
            reduxStore.dispatch({
              type: 'sidePanel/setSidePanelOpen',
              payload: { panelScope: treeId, treeId, isOpen: false },
            });
          } catch {}
          if (readReduxRightOpen(reduxStore, treeId) === false) {
            closedRight = true;
          }
        }
        if (!closedRight) {
          const auxBtn = D.querySelector('[data-testid="toggle-aux-sidebar"]');
          if (auxBtn) {
            auxBtn.click();
            closedRight = true;
          }
        }
        acted = acted || closedRight;
      }
      if (ls.overviewOpen) {
        let closedOv = false;
        if (reduxStore && ls.canOverview) {
          try {
            reduxStore.dispatch({
              type: 'sidePanelV2/setOverviewPanelOpen',
              payload: { cascadeId: treeId.cascadeId, open: false },
            });
          } catch {}
          if (readReduxOverviewOpen(reduxStore, treeId) === false) {
            closedOv = true;
          }
        }
        if (!closedOv) {
          const ovBtn = D.querySelector('[data-testid="toggle-overview-panel"]');
          if (ovBtn) {
            ovBtn.click();
            closedOv = true;
          }
        }
        acted = acted || closedOv;
      }
      return acted || (!ls.rightOpen && !ls.overviewOpen);
    }

    if (actionId === 'toggle_left') {
      return executeHostLayoutAction(ls.leftOpen ? 'collapse_left' : 'expand_left', targetEl);
    }

    if (actionId === 'toggle_right') {
      return executeHostLayoutAction(ls.rightOpen || ls.overviewOpen ? 'collapse_right' : 'expand_right', targetEl);
    }

    if (actionId === 'toggle_overview') {
      if (!ls.canOverview && !ls.overviewOpen) return false;
      const desired = !ls.overviewOpen;
      if (reduxStore && ls.canOverview) {
        try {
          reduxStore.dispatch({
            type: 'sidePanelV2/setOverviewPanelOpen',
            payload: { cascadeId: treeId.cascadeId, open: desired },
          });
        } catch {}
        if (readReduxOverviewOpen(reduxStore, treeId) === desired) {
          return true;
        }
      }
      const ovBtn = D.querySelector('[data-testid="toggle-overview-panel"]');
      if (ovBtn) {
        ovBtn.click();
        return true;
      }
      return false;
    }

    return false;
  }

  function openMainChatLayoutWheel(x, y, { holdMode = true, holdButton = 1, target = null } = {}) {
    ensureSharedInstances();
    if (!layoutWheelInstance) return false;
    settingsModalInstance?.close?.();
    closePopover();
    wheelInstance?.close?.();
    layoutWheelInstance?.close?.();
    bilateralInstance?.close?.();
    aeTreeInstance?.close?.();
    const layoutState = getHostLayoutState(target);
    layoutWheelInstance.open({
      x,
      y,
      holdMode,
      holdButton,
      layoutState,
      slotConfig: settings.mainChatLayoutSlots,
      onAction: (actionId) => {
        executeHostLayoutAction(actionId, target);
      },
      onClose: () => {
        if (!aeTreeInstance?.isOpen?.() && !bilateralInstance?.isOpen?.() && !wheelInstance?.isOpen?.()) {
          activeTabTriggerMode = false;
        }
      },
    });
    return true;
  }

  async function refreshPersistentNavigatorIfOpen() {
    if (!isAnyTabNavigatorOpen() || !activeFilePath) return;
    const ctx = await fetchNavContext(navScopeOverride);
    if (!ctx) return;
    if (aeTreeInstance?.isOpen?.()) aeTreeInstance.updateContext(ctx);
    else if (bilateralInstance?.isOpen?.()) bilateralInstance.updateContext(ctx);
    else if (wheelInstance?.isOpen?.()) {
      const target = getWheelTargetGroup();
      if (target) wheelInstance.updateGroup(target.group);
    }
  }

  async function onNavigatorSelect(picked, fromTabMode = false) {
    if (!picked?.path) return;
    const isGoingUp = Boolean(picked.isParent || picked.isAnchor);
    await handleLinkActivation(
      {
        path: picked.path,
        title: picked.title || baseName(picked.path),
        lineStart: picked.lineStart || null,
        isDirectory: Boolean(picked.isDirectory),
        skipLineage: isGoingUp,
        sourceReport: picked.sourceReport,
      },
      { background: false }
    );
    if (fromTabMode && !settings.tabCloseOnSelect) {
      await refreshPersistentNavigatorIfOpen();
    } else if (fromTabMode && settings.tabCloseOnSelect) {
      closeAllNavigators();
    }
  }

  function openBilateralForContext(ctx, x, y, { holdMode = false, holdButton = 1, holdHotkey = '', persistOnScroll = false, fromTabMode = false } = {}) {
    if (!ctx?.current) return false;
    ensureSharedInstances();
    if (!bilateralInstance) return false;
    settingsModalInstance?.close?.();
    closePopover();
    wheelInstance?.close?.();
    layoutWheelInstance?.close?.();
    aeTreeInstance?.close?.();
    activeTabTriggerMode = Boolean(fromTabMode && !holdMode);
    bilateralInstance.open({
      context: ctx,
      x,
      y,
      holdMode,
      holdButton,
      holdHotkey,
      persistOnScroll,
      closeOnSelect: fromTabMode ? Boolean(settings.tabCloseOnSelect) : false,
      parentDirection: settings.parentDirection || 'left',
      scope: navScopeOverride || ctx.childSourceScope || settings.childSourceScope || 'opened_and_outlinks',
      onSelect: (picked) => void onNavigatorSelect(picked, fromTabMode),
      onSwitchScope: async (nextScope) => {
        navScopeOverride = nextScope;
        const fresh = await fetchNavContext(nextScope);
        if (fresh) bilateralInstance.updateContext(fresh);
      },
      onClose: () => {
        if (!aeTreeInstance?.isOpen?.() && !wheelInstance?.isOpen?.()) activeTabTriggerMode = false;
      },
    });
    return true;
  }

  function openAeTreeForContext(ctx, { fromTabMode = true, holdMode = false, holdHotkey = '' } = {}) {
    if (!ctx?.current) return false;
    ensureSharedInstances();
    if (!aeTreeInstance) return false;
    settingsModalInstance?.close?.();
    closePopover();
    wheelInstance?.close?.();
    layoutWheelInstance?.close?.();
    bilateralInstance?.close?.();
    const col = getRightPaneColumn();
    const anchorRect = col ? col.getBoundingClientRect() : null;
    activeTabTriggerMode = Boolean(fromTabMode && !holdMode);
    const treeScope = readReportPane()?.scope;
    aeTreeInstance.open({
      getRowActions(row) {
        const live = readReportPane();
        const report = live?.scope === treeScope && !row.isDirectory ? reportForPath(live, row.path) : null;
        return {
          report,
          closeChildren: report && (report.children.size || /\.(md|mdx|markdown)$/i.test(row.path))
            ? closeReportChildren : null,
        };
      },
      onOpenTabCleanup(rect) {
        openTabCleanupMenu(rect, { keepTree: true });
      },
      context: ctx,
      anchorRect,
      scope: navScopeOverride || ctx.childSourceScope || settings.childSourceScope || 'opened_and_outlinks',
      closeOnSelect: Boolean(settings.tabCloseOnSelect),
      holdMode,
      holdHotkey,
      onSelect: (picked) => void onNavigatorSelect(picked, fromTabMode),
      onSwitchScope: async (nextScope) => {
        navScopeOverride = nextScope;
        const fresh = await fetchNavContext(nextScope);
        if (fresh) aeTreeInstance.updateContext(fresh);
      },
      onClose: () => {
        if (!bilateralInstance?.isOpen?.() && !wheelInstance?.isOpen?.()) activeTabTriggerMode = false;
      },
    });
    return true;
  }

  function openClassicWheelForTarget(target, x, y, { holdMode = false, holdButton = 1, holdHotkey = '', persistOnScroll = false, fromTabMode = false } = {}) {
    if (!target || !target.group) return false;
    ensureSharedInstances();
    if (!wheelInstance) return false;
    settingsModalInstance?.close?.();
    closePopover();
    bilateralInstance?.close?.();
    layoutWheelInstance?.close?.();
    aeTreeInstance?.close?.();
    const { group, isLiveFallback } = target;
    activeTabTriggerMode = Boolean(fromTabMode && !holdMode);
    wheelInstance.open({
      group,
      x,
      y,
      holdMode,
      holdButton,
      holdHotkey,
      persistOnScroll,
      closeOnSelect: holdMode || !fromTabMode || Boolean(settings.tabCloseOnSelect),
      sectors: settings.wheelSectors || 8,
      hubTag: isLiveFallback ? '当前页' : '母页',
      isLiveFallback,
      emptyHint: isLiveFallback
        ? (group.children?.length ? '当前已打开标签' : '点击下方设为母页或点 MD 链接')
        : '点击文档内链接即可加入本组',
      onSelect: async (picked) => {
        if (!isLiveFallback) {
          await callRpc('sessionOp', { op: 'touchChild', groupId: group.id, path: picked.path });
        }
        await onNavigatorSelect({ ...picked, isParent: Boolean(picked.isAnchor) }, fromTabMode);
      },
      onToggleLock: isLiveFallback
        ? null
        : async (ch) => {
            const res = await callRpc('sessionOp', { op: 'toggleLock', groupId: group.id, path: ch.path });
            if (res.ok && res.session) {
              session = res.session;
              const updated = session.groups.find((g) => g.id === group.id);
              if (updated) wheelInstance.updateGroup(updated);
              renderStrip();
            }
          },
      onRemoveChild: isLiveFallback
        ? null
        : async (ch) => {
            const res = await callRpc('sessionOp', { op: 'removeChild', groupId: group.id, path: ch.path });
            if (res.ok && res.session) {
              session = res.session;
              const updated = session.groups.find((g) => g.id === group.id);
              if (updated) wheelInstance.updateGroup(updated);
              applyNonDestructiveTabFolding();
              renderStrip();
            }
          },
      onPinCurrent: activeFilePath
        ? async () => {
            const res = await callRpc('sessionOp', {
              op: 'pinAnchor',
              path: activeFilePath,
              title: baseName(activeFilePath),
              isDirectory: activeIsDirectory,
            });
            if (res.ok && res.session) session = res.session;
            applyNonDestructiveTabFolding();
            renderStrip();
            showToast(`已固定为母页：${baseName(activeFilePath)}`);
          }
        : null,
      onShowOutlinks: activeFilePath
        ? () => {
            const linksBtn = D.querySelector(`#${STRIP_ID} [data-aw-role="links-btn"]`);
            if (linksBtn) openBacklinksPopover(linksBtn, 'outlinks');
          }
        : null,
      onClose: () => {
        if (!aeTreeInstance?.isOpen?.() && !bilateralInstance?.isOpen?.()) activeTabTriggerMode = false;
      },
    });
    return true;
  }

  function triggerTabNavigator(forcedMode = '', { holdMode = false, holdHotkey = '' } = {}) {
    if (holdMode) {
      if (aeTreeInstance?.isOpen?.() || bilateralInstance?.isOpen?.() || wheelInstance?.isOpen?.()) {
        return true;
      }
    } else if (isAnyTabNavigatorOpen()) {
      closeAllNavigators();
      return true;
    }
    const mode = forcedMode || settings.tabMode || 'ae_tree';
    if (mode === 'off') return false;
    const col = getRightPaneColumn();
    const rect = col ? col.getBoundingClientRect() : { left: W.innerWidth - 240, top: 180, width: 360, height: 420 };
    const usePointer =
      holdMode &&
      lastPointerPos &&
      lastPointerPos.x >= rect.left - 16 &&
      lastPointerPos.x <= rect.left + rect.width + 16 &&
      lastPointerPos.y >= rect.top - 16 &&
      lastPointerPos.y <= rect.top + rect.height + 16;
    const cx = usePointer ? lastPointerPos.x : rect.left + rect.width / 2;
    const cy = usePointer ? lastPointerPos.y : rect.top + Math.min(240, rect.height / 2);

    if (mode === 'classic_wheel') {
      const target = getWheelTargetGroup();
      if (!target) return false;
      return openClassicWheelForTarget(target, cx, cy, {
        holdMode,
        holdHotkey,
        persistOnScroll: !holdMode,
        fromTabMode: true,
      });
    }
    const syncCtx = getSyncNavContext(navScopeOverride);
    if (!syncCtx?.current) return false;
    const opened = mode === 'bilateral_wheel'
      ? openBilateralForContext(syncCtx, cx, cy, {
          holdMode,
          holdHotkey,
          persistOnScroll: !holdMode,
          fromTabMode: true,
        })
      : openAeTreeForContext(syncCtx, { fromTabMode: true, holdMode, holdHotkey });

    // Background refresh to ensure full backend lineage + categorized outlinks are up-to-date
    void fetchNavContext(navScopeOverride).then((fresh) => {
      if (!fresh) return;
      if (aeTreeInstance?.isOpen?.()) aeTreeInstance.updateContext(fresh);
      else if (bilateralInstance?.isOpen?.()) bilateralInstance.updateContext(fresh);
    });
    return opened;
  }

  // ── UI Mounting: Styles, Strip, Popovers ────────────────────────────────
  function ensureStyleTag() {
    let st = D.getElementById(STYLE_ID);
    if (!st) {
      st = markOwned(D.createElement('style'));
      st.id = STYLE_ID;
      st.textContent =
        (BOOT.wheelCss || '') +
        '\n.aw-native-strip{width:100%;min-height:36px;padding:4px 10px;background:var(--background,#0e0e11);border-bottom:1px solid var(--border,rgba(255,255,255,.08));color:var(--foreground,#f2f2f5);display:flex;align-items:center;gap:6px;flex-shrink:0;overflow:hidden;box-sizing:border-box;}\n';
      (D.head || D.documentElement).appendChild(st);
    }
  }

  function getPortalRoot() {
    let portal = D.getElementById(PORTAL_ID);
    if (!portal) {
      portal = markOwned(D.createElement('div'));
      portal.id = PORTAL_ID;
      D.body.appendChild(portal);
    }
    applyThemeAttr(portal);
    return portal;
  }

  function closePopover() {
    try { W.AnchorWheelEntityActions?.closeMenu?.(); } catch {}
    const portal = D.getElementById(PORTAL_ID);
    if (portal) portal.innerHTML = '';
    activePopoverName = '';
  }

  function getActiveGroup() {
    const groups = session?.groups || [];
    if (!groups.length) return null;
    return groups.find((g) => g.id === session.activeGroupId) || groups[0];
  }

  function findGroupRole(filePath) {
    const k = normKey(filePath);
    for (const g of session?.groups || []) {
      if (normKey(g.anchorPath) === k) return { group: g, role: 'anchor' };
      if (g.children?.some((c) => normKey(c.path) === k)) return { group: g, role: 'child' };
    }
    return null;
  }

  function buildLiveTabsGroup() {
    const { browserCtx, reduxStore } = discoverHostBridge();
    const { pane } = getPaneSlice(reduxStore, browserCtx);
    const openItems = collectNativeOpenTabs(pane);
    const anchorPath = activeFilePath || openItems[0]?.path || '';
    if (!anchorPath) return null;
    const anchorKey = normKey(anchorPath);
    return {
      id: '__live_tabs__',
      anchorPath,
      anchorTitle: baseName(anchorPath),
      children: openItems.filter((item) => normKey(item.path) !== anchorKey),
    };
  }

  function getWheelTargetGroup() {
    const activeGrp = getActiveGroup();
    if (activeGrp) return { group: activeGrp, isLiveFallback: false };
    const live = buildLiveTabsGroup();
    if (live) return { group: live, isLiveFallback: true };
    return null;
  }

  function getEffectiveHistory() {
    if (session?.history?.entries?.length) return session.history;
    return localHistory;
  }

  function pushLocalHistory(entry) {
    if (!entry?.path) return;
    const key = normKey(entry.path);
    const cur = localHistory.index >= 0 ? localHistory.entries[localHistory.index] : null;
    if (cur && normKey(cur.path) === key) {
      localHistory.entries[localHistory.index] = { ...cur, ...entry };
      return;
    }
    const branch = localHistory.index >= 0 ? localHistory.entries.slice(0, localHistory.index + 1) : [];
    branch.push({ scrollTop: 0, ...entry });
    if (branch.length > 60) branch.splice(0, branch.length - 60);
    localHistory = { entries: branch, index: branch.length - 1 };
  }

  async function recordHistoryPush(entry) {
    pushLocalHistory(entry);
    const res = await callRpc('sessionOp', { op: 'history', historyAction: 'push', entry });
    if (res.ok && res.session) session = res.session;
  }

  function saveFileScrollTop(filePathOrKey, top) {
    const key = normKey(filePathOrKey);
    const val = Math.max(0, Math.round(Number(top)));
    if (!key || !Number.isFinite(val)) return;
    if (docScrollMemory.has(key)) docScrollMemory.delete(key);
    docScrollMemory.set(key, val);
    while (docScrollMemory.size > 80) {
      const oldest = docScrollMemory.keys().next().value;
      if (oldest === undefined) break;
      docScrollMemory.delete(oldest);
    }
  }

  function getSavedFileScrollTop(filePathOrKey) {
    const key = normKey(filePathOrKey);
    if (!key) return 0;
    if (docScrollMemory.has(key)) {
      return Number(docScrollMemory.get(key) || 0);
    }
    const hist = getEffectiveHistory();
    if (Array.isArray(hist?.entries)) {
      for (let i = hist.entries.length - 1; i >= 0; i--) {
        const e = hist.entries[i];
        if (e?.path && normKey(e.path) === key && Number(e.scrollTop || 0) > 0) {
          return Math.round(Number(e.scrollTop));
        }
      }
    }
    return 0;
  }

  function computeMdRefSignature(refMap) {
    if (!refMap || typeof refMap !== 'object') return '';
    const keys = Object.keys(refMap).sort();
    const parts = [];
    for (const k of keys) {
      const r = refMap[k];
      parts.push(
        `${k}|${r?.category || ''}|${r?.openable ? '1' : '0'}|${r?.resolvedPath || ''}|${r?.matchedFiles?.length || 0}|${r?.candidates?.length || 0}`
      );
    }
    return parts.join(';');
  }

  function rememberMdSnapshot(fileKey, data) {
    if (!fileKey || !data || data.format !== 'markdown') return;
    if (mdSnapshotCache.has(fileKey)) mdSnapshotCache.delete(fileKey);
    mdSnapshotCache.set(fileKey, {
      data,
      refSig: computeMdRefSignature(data.refMap),
      savedAt: Date.now(),
    });
    while (mdSnapshotCache.size > 24) {
      const oldest = mdSnapshotCache.keys().next().value;
      if (oldest === undefined) break;
      mdSnapshotCache.delete(oldest);
    }
  }

  async function pushCurrentScroll() {
    const sc = docViewerInstance?.getScrollEl?.() || findScrollContainer(getRightPaneColumn());
    if (sc && activeFilePath) {
      const top = Math.max(0, Math.round(Number(sc.scrollTop || 0)));
      if (top > 0 || (sc.offsetParent !== null && sc.scrollHeight > sc.clientHeight)) {
        saveFileScrollTop(activeFilePath, top);
      }
      if (localHistory.index >= 0 && localHistory.entries[localHistory.index]) {
        localHistory.entries[localHistory.index].scrollTop = top;
      }
      await callRpc('sessionOp', { op: 'history', historyAction: 'updateScroll', scrollTop: top });
    }
  }

  async function stepHistory(dir) {
    await pushCurrentScroll();
    const res = await callRpc('sessionOp', { op: 'history', historyAction: dir });
    let targetEntry = null;
    if (res.ok && res.session) {
      session = res.session;
      targetEntry = res.targetEntry || null;
    }
    if (!targetEntry) {
      const delta = dir === 'back' ? -1 : 1;
      const nextIdx = localHistory.index + delta;
      if (nextIdx >= 0 && nextIdx < localHistory.entries.length) {
        localHistory.index = nextIdx;
        targetEntry = localHistory.entries[nextIdx];
      }
    } else if (session?.history?.entries?.length) {
      localHistory = {
        entries: session.history.entries.map((e) => ({ ...e })),
        index: Number(session.history.index ?? -1),
      };
    }

    if (targetEntry?.path) {
      if (!isSameFilePath(targetEntry.path, activeFilePath) || Boolean(targetEntry.isDirectory) !== activeIsDirectory) {
        teardownActiveFileOverlaysForSwitch();
      }
      activeFilePath = targetEntry.path;
      activeIsDirectory = Boolean(targetEntry.isDirectory);
      openPathInNativeTab(targetEntry.path, { isDirectory: activeIsDirectory });
      const targetScroll = targetEntry.scrollTop || 0;
      setTimeout(() => {
        const sc = findScrollContainer(getRightPaneColumn());
        if (sc) sc.scrollTop = targetScroll;
      }, 120);
      await refreshState();
      await refreshPersistentNavigatorIfOpen();
    } else {
      renderStrip();
    }
  }

  function showToast(msg) {
    const old = D.getElementById('aw-native-toast');
    if (old) old.remove();
    const t = markOwned(D.createElement('div'));
    t.id = 'aw-native-toast';
    t.style.cssText =
      'position:fixed;bottom:16px;right:16px;z-index:2147483100;padding:8px 12px;border-radius:8px;background:var(--ag-cs-popover-bg,rgba(22,23,30,.96));border:1px solid var(--card-border,rgba(255,255,255,.14));color:var(--foreground,#f2f2f5);font-size:12.5px;box-shadow:0 8px 24px rgba(0,0,0,.35);';
    t.textContent = msg;
    D.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }

  function getSystemExplorerLabels({ preferEnglish = false } = {}) {
    const plat = String(W.navigator?.platform || W.navigator?.userAgent || '');
    const isMac = /Mac|Darwin/i.test(plat);
    const isWin = /Win/i.test(plat);
    if (isMac) {
      return preferEnglish
        ? {
            openDir: 'Open in Finder',
            revealFile: 'Reveal in Finder',
            openParent: 'Open Containing Folder',
            copyPath: 'Copy Path',
            openTab: 'Open in New Side-Pane Tab',
            stripDir: 'Open Folder',
            stripTipDir: 'Open current folder in Finder',
            stripTipFile: 'Reveal current file in Finder',
            appName: 'Finder',
          }
        : {
            openDir: '在访达中打开',
            revealFile: '在访达中显示',
            openParent: '打开所在文件夹',
            copyPath: '复制路径',
            openTab: '在侧边栏新标签页打开',
            stripDir: '打开目录',
            stripTipDir: '在访达中打开当前文件夹',
            stripTipFile: '在访达中定位当前文件',
            appName: '访达',
          };
    }
    if (isWin) {
      return preferEnglish
        ? {
            openDir: 'Open in File Explorer',
            revealFile: 'Show in File Explorer',
            openParent: 'Open Containing Folder',
            copyPath: 'Copy Path',
            openTab: 'Open in New Side-Pane Tab',
            stripDir: 'Open Folder',
            stripTipDir: 'Open current folder in File Explorer',
            stripTipFile: 'Show current file in File Explorer',
            appName: 'File Explorer',
          }
        : {
            openDir: '在文件资源管理器中打开',
            revealFile: '在文件资源管理器中显示',
            openParent: '打开所在文件夹',
            copyPath: '复制路径',
            openTab: '在侧边栏新标签页打开',
            stripDir: '打开目录',
            stripTipDir: '在文件资源管理器中打开当前文件夹',
            stripTipFile: '在文件资源管理器中定位当前文件',
            appName: '文件资源管理器',
          };
    }
    return preferEnglish
      ? {
          openDir: 'Open in File Manager',
          revealFile: 'Show in File Manager',
          openParent: 'Open Containing Folder',
          copyPath: 'Copy Path',
          openTab: 'Open in New Side-Pane Tab',
          stripDir: 'Open Folder',
          stripTipDir: 'Open current folder in File Manager',
          stripTipFile: 'Show current file in File Manager',
          appName: 'File Manager',
        }
      : {
          openDir: '在文件管理器中打开',
          revealFile: '在文件管理器中显示',
          openParent: '打开所在文件夹',
          copyPath: '复制路径',
          openTab: '在侧边栏新标签页打开',
          stripDir: '打开目录',
          stripTipDir: '在文件管理器中打开当前文件夹',
          stripTipFile: '在文件管理器中定位当前文件',
          appName: '文件管理器',
        };
  }

  function isLocalAbsolutePath(p) {
    const s = String(p || '').trim();
    return Boolean(s && /^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(s));
  }

  async function revealPathInExplorer(targetPath, { isDirectory = false, preferDirectory = false } = {}) {
    const clean = String(targetPath || '').trim();
    if (!isLocalAbsolutePath(clean)) {
      showToast('当前视图不是本地文件或文件夹');
      return false;
    }
    const labels = getSystemExplorerLabels({ preferEnglish: false });
    const res = await callRpc('revealInExplorer', { path: clean, preferDirectory: Boolean(preferDirectory) }, 6000);
    if (res?.ok) {
      const displayName = baseName(res.targetPath || clean);
      showToast(`已在${labels.appName}中打开：${displayName}`);
      return true;
    }
    if (res?.error && /Unknown action/i.test(String(res.error))) {
      showToast('请在左侧「自定义扩展」将锚点轮盘关闭再重开一次以启用新版后端');
      return false;
    }
    showToast(`打开系统文件夹失败：${res?.error || (isDirectory ? '无法访问目录' : '无法定位文件')}`);
    return false;
  }

  function normalizeClipboardPlainText(rawText) {
    const lf = String(rawText ?? '').replace(/\r\n?/g, '\n');
    const isWinUa = /win/i.test(String(W?.navigator?.platform || W?.navigator?.userAgent || ''));
    return isWinUa ? lf.replace(/\n/g, '\r\n') : lf;
  }

  async function copyTextToClipboardUi(text, successMsg = '已复制内容') {
    const val = normalizeClipboardPlainText(text);
    if (!val) return false;
    try {
      if (W.navigator?.clipboard?.writeText) {
        await W.navigator.clipboard.writeText(val);
        if (successMsg) showToast(successMsg);
        return true;
      }
    } catch {}
    try {
      const ta = markOwned(D.createElement('textarea'));
      ta.value = val;
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      D.body.appendChild(ta);
      ta.select();
      const ok = Boolean(D.execCommand('copy'));
      ta.remove();
      if (ok && successMsg) showToast(successMsg);
      return ok;
    } catch {
      showToast('复制失败');
      return false;
    }
  }

  function getCurrentWorkspaceRoots() {
    const { reduxStore } = discoverHostBridge();
    return discoverWorkspaceRoots(reduxStore);
  }

  function computeDisplayRelativePath(absPath) {
    const roots = getCurrentWorkspaceRoots();
    if (W.AnchorWheelEntityActions?.formatDisplayPath) {
      return W.AnchorWheelEntityActions.formatDisplayPath(absPath, roots);
    }
    const clean = String(absPath || '').trim().replace(/\\/g, '/');
    if (!clean) return '';
    for (const r of roots) {
      const normRoot = String(r || '').replace(/\\/g, '/').replace(/\/+$/, '');
      if (!normRoot) continue;
      if (clean.toLowerCase().startsWith(normRoot.toLowerCase() + '/')) {
        return clean.slice(normRoot.length + 1);
      }
    }
    return clean;
  }

  async function quoteTextToHostComposer(formattedText, okMsg = '已将引用填入对话输入框') {
    const txt = String(formattedText || '');
    if (!txt) return false;
    if (insertTextIntoHostChatComposer(txt)) {
      if (okMsg) showToast(okMsg);
      return true;
    }
    await copyTextToClipboardUi(txt, '已复制引用内容，可直接粘贴到对话框');
    return false;
  }

  function findHostChatComposer() {
    return (
      D.querySelector('[data-testid="agent-input-box"] [contenteditable="true"]') ||
      D.querySelector('#antigravity\\.agentSidePanelInputBox [contenteditable="true"]') ||
      D.querySelector('[data-testid="agent-input-box"] textarea')
    );
  }

  function insertTextIntoHostChatComposer(snippet) {
    const text = String(snippet || '').replace(/\r\n?/g, '\n');
    if (!text) return false;
    const ce = findHostChatComposer();
    if (!ce) return false;

    // Snapshot right-pane reading scroll positions BEFORE focusing the left chat composer
    const rightCol = getRightPaneColumn();
    const rightContent = getContentContainer(rightCol);
    const rightScroll = docViewerInstance?.getScrollEl?.() || findScrollContainer(rightCol);
    const savedScrollPairs = [];
    const seenScrollEls = new Set();
    for (const el of [rightScroll, rightContent, D.getElementById(OVERLAY_ID)]) {
      if (el && el.isConnected && !seenScrollEls.has(el)) {
        seenScrollEls.add(el);
        savedScrollPairs.push([el, el.scrollTop]);
      }
    }
    const restoreRightScroll = () => {
      for (const [el, top] of savedScrollPairs) {
        try {
          if (el.isConnected && el.scrollTop !== top) el.scrollTop = top;
        } catch {}
      }
    };
    const finishInsert = () => {
      restoreRightScroll();
      if (typeof W.requestAnimationFrame === 'function') {
        W.requestAnimationFrame(restoreRightScroll);
      }
      return true;
    };

    const pillSelector = '[data-testid="entity-pill"], .inline-pill';
    const existing = String('value' in ce ? ce.value : ce.textContent || '');
    const beforePills = !('value' in ce) ? Array.from(ce.querySelectorAll?.(pillSelector) || []) : [];
    const beforePillTexts = beforePills.map((n) => String(n.textContent || ''));
    const hasExistingContent = existing.length > 0 || beforePills.length > 0;
    const needsNewline = hasExistingContent && !/\n$/.test(existing) && text.includes('\n');
    const needsSpace = !needsNewline && hasExistingContent && !/\s$/.test(existing);
    const payload = `${needsNewline ? '\n' : needsSpace ? ' ' : ''}${text}`;

    try {
      ce.focus?.({ preventScroll: true });
    } catch {
      try { ce.focus?.(); } catch {}
    }

    if ('value' in ce && typeof ce.value === 'string') {
      // Always perform lossless append at the end so existing text / selection is never overwritten
      ce.value = existing + payload;
      try {
        ce.selectionStart = ce.value.length;
        ce.selectionEnd = ce.value.length;
      } catch {}
      try {
        ce.dispatchEvent(new Event('input', { bubbles: true }));
      } catch {}
      return finishInsert();
    }

    const resolveAppendContainer = () => {
      const lastEl = ce.lastElementChild;
      if (
        lastEl &&
        /^(P|DIV)$/i.test(lastEl.tagName) &&
        !lastEl.matches?.(pillSelector) &&
        lastEl.getAttribute?.('contenteditable') !== 'false'
      ) {
        return lastEl;
      }
      return ce;
    };

    const placeCaretAtEnd = (containerEl) => {
      try {
        const sel = W.getSelection?.();
        if (sel && typeof D.createRange === 'function') {
          const range = D.createRange();
          range.selectNodeContents(containerEl || ce);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
          try {
            D.dispatchEvent(new W.Event('selectionchange'));
          } catch {}
        }
      } catch {}
    };

    const targetContainer = resolveAppendContainer();
    placeCaretAtEnd(targetContainer);

    const beforeLen = existing.length;
    const beforeHtml = String(ce.innerHTML || '');
    const hasDomMutated = () =>
      String(ce.textContent || '').length !== beforeLen || String(ce.innerHTML || '') !== beforeHtml;

    // 1. Primary path for rich-text (Lexical / Slate / ProseMirror) composers:
    //    Dispatch a pure `text/plain` ClipboardEvent('paste') so the editor splits `\n` into real
    //    paragraphs/line-breaks cleanly instead of flattening multi-line text onto a single line.
    //    If the editor calls preventDefault() or mutates DOM, STOP immediately (never double-insert!).
    try {
      if (typeof W.ClipboardEvent === 'function' && typeof W.DataTransfer === 'function') {
        const dt = new W.DataTransfer();
        dt.setData('text/plain', payload);
        const pasteEv = new W.ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: dt,
        });
        ce.dispatchEvent(pasteEv);
        if (pasteEv.defaultPrevented || hasDomMutated()) {
          return finishInsert();
        }
      }
    } catch {}

    // 2. Fallback for bare contenteditable without an `onPaste` handler:
    //    Insert line-by-line via `insertText` + `insertLineBreak` (never pass raw `\n` to a single `insertText`).
    let inserted = false;
    try {
      if (typeof D.execCommand === 'function') {
        const lines = payload.split('\n');
        let anyExecOk = false;
        for (let i = 0; i < lines.length; i++) {
          if (lines[i]) {
            if (D.execCommand('insertText', false, lines[i])) anyExecOk = true;
          }
          if (i < lines.length - 1) {
            const brOk = D.execCommand('insertLineBreak') || D.execCommand('insertHTML', false, '<br>');
            if (brOk) anyExecOk = true;
          }
        }
        const afterText = String(ce.textContent || '');
        const afterPills = Array.from(ce.querySelectorAll?.(pillSelector) || []);
        const pillsIntact =
          beforePills.length === 0 ||
          (afterPills.length >= beforePills.length &&
            beforePillTexts.every((t, idx) => String(afterPills[idx]?.textContent || '') === t));
        // Anti-duplication guard: if DOM mutated at all, never append a second fallback copy!
        if (hasDomMutated() || (anyExecOk && afterText.length > beforeLen && pillsIntact)) {
          inserted = true;
        }
      }
    } catch {}

    if (!inserted && !hasDomMutated()) {
      // 3. Lossless DOM fallback (only when Steps 1 & 2 left DOM completely untouched):
      //    Preserve line breaks via explicit `<br>` elements without touching existing pills.
      const appendHost = resolveAppendContainer();
      const frag = D.createDocumentFragment();
      const lines = payload.split('\n');
      for (let i = 0; i < lines.length; i++) {
        if (lines[i]) frag.appendChild(D.createTextNode(lines[i]));
        if (i < lines.length - 1) frag.appendChild(D.createElement('br'));
      }
      appendHost.appendChild(frag);
      placeCaretAtEnd(appendHost);
      try {
        const EvCtor = W.InputEvent || W.Event;
        if (typeof EvCtor === 'function') {
          ce.dispatchEvent(new EvCtor('input', { bubbles: true, cancelable: false, data: payload, inputType: 'insertFromPaste' }));
        }
      } catch {}
    }
    return finishInsert();
  }

  function resolveSelectionLineRangeInRightPane(sel) {
    if (!sel || sel.rangeCount === 0) return { lineStart: null, lineEnd: null };
    const findLineFromNode = (node) => {
      let el = node && node.nodeType === 1 ? node : node?.parentElement;
      for (let d = 0; d < 6 && el; d++, el = el.parentElement) {
        const attr =
          el.getAttribute?.('data-line-number') ||
          el.getAttribute?.('data-aw-line') ||
          el.getAttribute?.('data-line') ||
          '';
        if (/^\d+$/.test(attr)) return Number(attr);
        const prevNum = el.previousElementSibling?.getAttribute?.('data-line-number') || '';
        if (/^\d+$/.test(prevNum)) return Number(prevNum);
      }
      return null;
    };
    const r = sel.getRangeAt(0);
    const sLine = findLineFromNode(r.startContainer);
    const eLine = findLineFromNode(r.endContainer);
    if (sLine && eLine) {
      return { lineStart: Math.min(sLine, eLine), lineEnd: Math.max(sLine, eLine) };
    }
    if (sLine || eLine) {
      const single = sLine || eLine;
      return { lineStart: single, lineEnd: single };
    }
    return { lineStart: null, lineEnd: null };
  }

  function extractRightSelectionContext(rawEl) {
    if (settings.rightPaneSelectionMenuEnabled === false) return null;
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || !isInsideRightContent(el)) return null;
    // Yield completely inside editable fields, Companion menus, file pills, links, MD chips, tree items & breadcrumbs
    if (
      el.closest?.(
        'textarea, input, select, [contenteditable="true"], .monaco-editor, .cm-editor, .ag-omni-menu, .ag-omni-autolink, [role="treeitem"], button.inline-pill, [data-testid="entity-pill"], a[href], [data-aw-ref-key], [data-aw-link], div[data-uri], .aw-editor-shell'
      )
    ) {
      return null;
    }
    if (extractLinkMetaFromTarget(el) || extractContextTargetFromEvent(el)) return null;

    let sel = null;
    let selectedText = '';
    try {
      sel = W.getSelection?.() || null;
      selectedText = String(sel?.toString?.() || '');
    } catch {}
    if (!selectedText || !selectedText.trim()) return null;

    const col = getRightPaneColumn();
    const contentWrap = getContentContainer(col);
    if (contentWrap && sel?.anchorNode && !contentWrap.contains(sel.anchorNode)) {
      return null;
    }

    const { lineStart, lineEnd } = resolveSelectionLineRangeInRightPane(sel);
    const endNode = sel?.focusNode || (sel?.rangeCount ? sel.getRangeAt(0)?.endContainer : null) || null;
    const coord = W.AnchorWheelEntityActions?.extractDocCoordinateFromNode
      ? W.AnchorWheelEntityActions.extractDocCoordinateFromNode(sel?.anchorNode || el, {
          filePath: activeFilePath || '',
          format: lastRenderedDocData?.format || '',
          forSelection: true,
          endNode,
        })
      : null;
    return {
      selectedText,
      filePath: activeFilePath || '',
      title: activeFilePath ? baseName(activeFilePath) : '当前侧边栏内容',
      lineStart,
      lineEnd,
      coord,
      canEdit: Boolean(
        activeFilePath &&
        !activeIsDirectory &&
        W.AnchorWheelEditor?.isEditableTextPath?.(activeFilePath)
      ),
    };
  }

  function formatSelectionQuoteForComposer(selCtx) {
    if (W.AnchorWheelEntityActions?.formatEntityForComposer) {
      return W.AnchorWheelEntityActions.formatEntityForComposer(
        { kind: 'selection', ...(selCtx || {}) },
        getCurrentWorkspaceRoots()
      );
    }
    const cleanTxt = String(selCtx?.selectedText || '').replace(/\r\n/g, '\n').trimEnd();
    const relPath = selCtx?.filePath ? computeDisplayRelativePath(selCtx.filePath) : '';
    const lineSuffix = selCtx?.lineStart
      ? selCtx.lineEnd && selCtx.lineEnd > selCtx.lineStart
        ? `#L${selCtx.lineStart}-L${selCtx.lineEnd}`
        : `#L${selCtx.lineStart}`
      : '';
    const refHead = relPath ? `@${relPath}${lineSuffix}` : '';
    if (!cleanTxt.includes('\n') && cleanTxt.length <= 90) {
      return refHead ? `${refHead} 「${cleanTxt.trim()}」 ` : `「${cleanTxt.trim()}」 `;
    }
    const ext = selCtx?.filePath ? (selCtx.filePath.split('.').pop() || '').toLowerCase() : '';
    const lang = /^[a-z0-9]{1,12}$/.test(ext) ? ext : '';
    return [
      refHead ? `参考 ${refHead} 中的片段：` : '参考以下片段：',
      `\`\`\`${lang}`,
      cleanTxt.slice(0, 4000),
      '```',
      '',
    ].join('\n');
  }

  function openRightSelectionContextMenu(selCtx, x, y) {
    if (!selCtx?.selectedText || !W.AnchorWheelEntityActions?.openSelectionContextMenu) return false;
    closeAllNavigators();
    closePopover();
    activePopoverName = 'sel-ctx-menu';

    const handle = W.AnchorWheelEntityActions.openSelectionContextMenu({
      doc: D,
      selCtx,
      x,
      y,
      workspaceRoots: getCurrentWorkspaceRoots(),
      theme: getTheme(),
      handlers: {
        onCopySelection: (txt) => copyTextToClipboardUi(txt, '已复制选中内容'),
        onQuoteToComposer: async (formatted) => {
          if (insertTextIntoHostChatComposer(formatted)) {
            showToast('已将选中片段填入对话输入框');
          } else {
            await copyTextToClipboardUi(formatted, '已复制引用片段，可直接粘贴到对话框');
          }
        },
        onEditLocate: (ctx) =>
          openEditorOverlay({
            initialLocate: {
              lineStart: ctx.lineStart,
              selectionText: ctx.selectedText,
            },
          }),
        onCopyPath: (p, title) => copyPathToClipboard(p, title),
      },
      onClose: () => {
        if (activePopoverName === 'sel-ctx-menu') activePopoverName = '';
      },
    });
    return Boolean(handle);
  }

  async function copyPathToClipboard(text, label = '') {
    const val = normalizeClipboardPlainText(text);
    if (!val) return false;
    try {
      if (W.navigator?.clipboard?.writeText) {
        await W.navigator.clipboard.writeText(val);
        showToast(label ? `已复制路径：${label}` : '已复制路径');
        return true;
      }
    } catch {}
    try {
      const ta = markOwned(D.createElement('textarea'));
      ta.value = val;
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      D.body.appendChild(ta);
      ta.select();
      D.execCommand('copy');
      ta.remove();
      showToast(label ? `已复制路径：${label}` : '已复制路径');
      return true;
    } catch {
      showToast('复制路径失败');
      return false;
    }
  }

  const NATIVE_EXPLORER_ITEM_RE =
    /(?:文件资源管理器|资源管理器|file\s*explorer|show\s+in\s+explorer|open\s+in\s+explorer|reveal\s+in\s+finder|show\s+in\s+finder|open\s+in\s+finder|访达|file\s*manager|文件管理器)/i;

  function resolveOverflowTargetPath(moreBtn) {
    if (isLocalAbsolutePath(activeFilePath)) {
      return { path: activeFilePath, isDirectory: Boolean(activeIsDirectory) };
    }
    const headerBar = moreBtn?.closest?.('.group\\/file-row') || moreBtn?.parentElement?.parentElement;
    if (headerBar) {
      const crumbs = Array.from(headerBar.querySelectorAll('[data-uri]'));
      const last = crumbs[crumbs.length - 1];
      const rawUri = last?.getAttribute?.('data-uri') || '';
      const p = uriToPath(rawUri).replace(/[\\/]+$/, '');
      if (isLocalAbsolutePath(p)) {
        return { path: p, isDirectory: Boolean(activeIsDirectory || /[\\/]$/.test(rawUri)) };
      }
    }
    return null;
  }

  function findOpenOverflowMenuForButton(moreBtn) {
    if (!moreBtn || !moreBtn.isConnected) return null;
    const ctrlId = moreBtn.getAttribute('aria-controls');
    if (ctrlId) {
      const ctrlEl = D.getElementById(ctrlId);
      if (ctrlEl && ctrlEl.getAttribute('data-aw-owned') !== '1') {
        const menu = ctrlEl.matches?.('[role="menu"]') ? ctrlEl : ctrlEl.querySelector?.('[role="menu"]');
        if (menu && menu.getAttribute('data-aw-owned') !== '1') return menu;
      }
    }
    const btnRect = moreBtn.getBoundingClientRect();
    const expanded = moreBtn.getAttribute('aria-expanded') === 'true';
    const candidates = Array.from(D.querySelectorAll('[role="menu"]')).filter(
      (el) => el.getAttribute('data-aw-owned') !== '1' && !el.closest?.('[data-aw-owned="1"]')
    );
    let best = null;
    let bestDist = Infinity;
    for (const menu of candidates) {
      const r = menu.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const items = Array.from(menu.querySelectorAll('[role="menuitem"]')).filter(
        (it) => it.getAttribute('data-aw-owned') !== '1'
      );
      const hasCopyPath = items.some((it) => /(?:复制路径|copy\s+path)/i.test(it.textContent || ''));
      if (!expanded && !hasCopyPath) continue;
      const dx = Math.abs((r.right || 0) - (btnRect.right || 0));
      const dy = Math.abs((r.top || 0) - (btnRect.bottom || 0));
      const dist = dx + dy;
      if ((dx <= 320 && dy <= 180) || hasCopyPath) {
        if (dist < bestDist) {
          bestDist = dist;
          best = menu;
        }
      }
    }
    return best;
  }

  function dismissNativeOverflowMenu(menuEl, moreBtn) {
    try {
      const escEv = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      (menuEl || D.activeElement || D).dispatchEvent(escEv);
      D.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
    } catch {}
    if (moreBtn && moreBtn.isConnected) {
      setTimeout(() => {
        try {
          if (moreBtn.isConnected && moreBtn.getAttribute('aria-expanded') === 'true') {
            moreBtn.click();
          }
        } catch {}
      }, 15);
    }
  }

  function enhanceNativeOverflowMenus() {
    if (destroyed) return false;
    const col = getRightPaneColumn();
    if (!col) return false;
    const moreBtn = col.querySelector('[data-testid="more-actions-overflow"]');
    if (!moreBtn) return false;
    const menuEl = findOpenOverflowMenuForButton(moreBtn);
    if (!menuEl) return false;

    const target = resolveOverflowTargetPath(moreBtn);
    if (!target) return false;

    const nativeItems = Array.from(menuEl.querySelectorAll('[role="menuitem"]')).filter(
      (el) => el.getAttribute('data-aw-owned') !== '1'
    );
    const nativeTexts = nativeItems.map((el) => String(el.textContent || el.getAttribute('aria-label') || '').trim());
    if (nativeTexts.some((txt) => NATIVE_EXPLORER_ITEM_RE.test(txt))) {
      // Host natively provides Show/Open in File Explorer (e.g., standard fileView) — never duplicate!
      menuEl.querySelector('[data-aw-role="reveal-menu-item"]')?.remove();
      return false;
    }

    const preferEnglish = nativeTexts.length > 0 && !/[\u4e00-\u9fff]/.test(nativeTexts.join(' '));
    const labels = getSystemExplorerLabels({ preferEnglish });
    const labelText = target.isDirectory ? labels.openDir : labels.revealFile;

    let item = menuEl.querySelector('[data-aw-role="reveal-menu-item"]');
    if (item) {
      item.dataset.awPath = target.path;
      item.dataset.awDir = target.isDirectory ? '1' : '0';
      item.title = target.path;
      const lbl = item.querySelector('.aw-host-menuitem-label');
      if (lbl) lbl.textContent = labelText;
      return true;
    }

    item = markOwned(D.createElement('button'));
    item.type = 'button';
    item.className = 'aw-host-menuitem';
    item.setAttribute('data-aw-role', 'reveal-menu-item');
    item.setAttribute('role', 'menuitem');
    item.tabIndex = 0;
    item.dataset.awPath = target.path;
    item.dataset.awDir = target.isDirectory ? '1' : '0';
    item.title = target.path;
    item.innerHTML = `${S.ICONS.folderOpen}<span class="aw-host-menuitem-label">${S?.esc ? S.esc(labelText) : labelText}</span>`;

    item.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
    });
    item.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const p = item.dataset.awPath || '';
      const isDir = item.dataset.awDir === '1';
      dismissNativeOverflowMenu(menuEl, moreBtn);
      void revealPathInExplorer(p, { isDirectory: isDir });
    });

    menuEl.appendChild(item);
    return true;
  }

  function extractNativeTabTargetFromEvent(rawEl) {
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || el.closest?.('[data-aw-owned="1"]')) return null;
    const tabEl = el.closest?.('.agy-aux-tab');
    if (!tabEl || !isInsideNativeTabBar(tabEl)) return null;
    const { browserCtx, reduxStore } = discoverHostBridge();
    const { pane } = getPaneSlice(reduxStore, browserCtx);
    const tabs = Array.isArray(pane?.tabs) ? pane.tabs : [];
    if (!tabs.length) return null;

    let tab = null;
    const meta = readTabMetaFromElement(tabEl);
    if (meta?.id) {
      tab = tabs.find((t) => t.id === meta.id) || null;
    }
    if (!tab && meta) {
      const mUri = extractUriFromTab(meta);
      const mKey = mUri ? normKey(uriToPath(mUri)) : '';
      if (mKey) {
        tab = tabs.find((t) => {
          const u = extractUriFromTab(t);
          return u && normKey(uriToPath(u)) === mKey;
        }) || null;
      }
    }
    if (!tab) {
      const attrId = tabEl.getAttribute('data-tab-id') || tabEl.getAttribute('data-id') || '';
      if (attrId) tab = tabs.find((t) => t.id === attrId) || null;
    }
    if (!tab) {
      const tabBar = getNativeTabBar(getRightPaneColumn());
      const tabEls = tabBar ? Array.from(tabBar.querySelectorAll('.agy-aux-tab')) : [];
      const domIdx = tabEls.indexOf(tabEl);
      if (domIdx >= 0 && domIdx < tabs.length) tab = tabs[domIdx];
    }
    if (!tab) return null;

    const tabIndex = tabs.findIndex((t) => t.id === tab.id);
    const uri = extractUriFromTab(tab);
    const filePath = uri ? uriToPath(uri).replace(/[\\/]+$/, '') : '';
    const isDirectory = Boolean(tab?.content?.type === 'directoryView' || (uri && /[\\/]$/.test(uri)));
    const domLabel = String(tabEl.textContent || '').replace(/[×✕]\s*$/, '').trim();
    const title = (filePath ? baseName(filePath) : '') || tab.title || tab.label || domLabel || '当前标签';
    return {
      tab,
      tabEl,
      tabId: tab.id,
      tabIndex,
      totalTabs: tabs.length,
      leftCount: Math.max(0, tabIndex),
      rightCount: Math.max(0, tabs.length - 1 - tabIndex),
      otherCount: Math.max(0, tabs.length - 1),
      filePath,
      isDirectory,
      title,
      pane,
    };
  }

  function openTabCleanupMenu(anchorRect, { keepTree = false } = {}) {
    if (!W.AnchorWheelEntityActions?.openActionMenu) return false;
    if (!keepTree) closeAllNavigators();
    closePopover();
    const summary = getTabCleanupSummary();
    if (summary.totalTabs <= 0) {
      showToast('当前没有已打开的标签页');
      return false;
    }
    const hkLabel = settings.closeAllTabsHotkey && S?.formatHotkeyLabel
      ? S.formatHotkeyLabel(settings.closeAllTabsHotkey, { compact: true })
      : (settings.closeAllTabsHotkey || '');
    const items = [
      {
        tabAct: 'close-all',
        icon: S.ICONS.closeAllTabs || S.ICONS.close,
        label: '关闭全部标签页',
        tone: 'danger',
        kbd: hkLabel || `共 ${summary.totalTabs} 页`,
        onClick: () => closeNativeTabsBatch('all'),
      },
      {
        tabAct: 'close-others',
        icon: S.ICONS.closeOtherTabs || S.ICONS.close,
        label: '关闭其他标签页',
        disabled: summary.totalTabs <= 1,
        kbd: summary.totalTabs > 1 ? String(summary.totalTabs - 1) : '',
        onClick: () => closeNativeTabsBatch('others'),
      },
    ];
    if (summary.anchorOpenCount > 0 && summary.nonAnchorCount > 0) {
      items.push({
        tabAct: 'keep-anchors',
        icon: S.ICONS.anchor,
        label: '保留母页，关闭其余标签',
        tone: 'accent',
        kbd: `关 ${summary.nonAnchorCount}`,
        onClick: () => closeNativeTabsBatch('keep_anchors'),
      });
    }
    const liveRep = readReportPane();
    const activeReport = activeFilePath && !activeIsDirectory ? reportForPath(liveRep, activeFilePath) : null;
    if (activeReport && activeReport.children.size > 0) {
      items.push({
        tabAct: 'close-report-children',
        icon: S.ICONS.tree,
        label: '关闭从此页打开的子标签',
        kbd: String(activeReport.children.size),
        onClick: () => closeReportChildren(activeReport),
      });
    }
    if (summary.hasUnsavedEditor) {
      items.push({ sep: true });
      items.push({
        tabAct: 'unsaved-guard-hint',
        icon: W.AnchorWheelEditor?.EDITOR_ICONS?.edit || S.ICONS.file,
        label: '未保存编辑将自动跳过保护',
        disabled: true,
      });
    }
    if (!keepTree) activePopoverName = 'tab-cleanup-menu';
    W.AnchorWheelEntityActions.openActionMenu({
      doc: D,
      anchorRect,
      alignRight: true,
      roleAttr: 'tab-cleanup-menu',
      headerIconHtml: S.ICONS.cleanTabs || S.ICONS.closeAllTabs,
      headerText: '批量清理标签页',
      headerBadge: `共 ${summary.totalTabs} 页`,
      items,
      theme: getTheme(),
      onClose: () => {
        if (!keepTree && activePopoverName === 'tab-cleanup-menu') activePopoverName = '';
      },
    });
    return true;
  }

  function openTabContextMenu(tabInfo, x, y) {
    if (!tabInfo || !W.AnchorWheelEntityActions?.openActionMenu) return false;
    closeAllNavigators();
    closePopover();
    activePopoverName = 'tab-ctx-menu';
    const summary = getTabCleanupSummary(tabInfo.pane);
    const hkLabel = settings.closeAllTabsHotkey && S?.formatHotkeyLabel
      ? S.formatHotkeyLabel(settings.closeAllTabsHotkey, { compact: true })
      : (settings.closeAllTabsHotkey || '');

    const items = [
      {
        tabAct: 'close-one',
        icon: S.ICONS.close,
        label: '关闭当前标签',
        onClick: () => closeNativeTabsBatch('one', { anchorTabId: tabInfo.tabId }),
      },
      {
        tabAct: 'close-others',
        icon: S.ICONS.closeOtherTabs || S.ICONS.close,
        label: '关闭其他标签页',
        disabled: tabInfo.otherCount <= 0,
        kbd: tabInfo.otherCount > 0 ? String(tabInfo.otherCount) : '',
        onClick: () => closeNativeTabsBatch('others', { anchorTabId: tabInfo.tabId }),
      },
      {
        tabAct: 'close-left',
        icon: S.ICONS.closeLeftTabs || S.ICONS.close,
        label: '关闭左侧标签页',
        disabled: tabInfo.leftCount <= 0,
        kbd: tabInfo.leftCount > 0 ? String(tabInfo.leftCount) : '',
        onClick: () => closeNativeTabsBatch('left', { anchorTabId: tabInfo.tabId }),
      },
      {
        tabAct: 'close-right',
        icon: S.ICONS.closeRightTabs || S.ICONS.close,
        label: '关闭右侧标签页',
        disabled: tabInfo.rightCount <= 0,
        kbd: tabInfo.rightCount > 0 ? String(tabInfo.rightCount) : '',
        onClick: () => closeNativeTabsBatch('right', { anchorTabId: tabInfo.tabId }),
      },
      { sep: true },
      {
        tabAct: 'close-all',
        icon: S.ICONS.closeAllTabs || S.ICONS.close,
        label: '关闭全部标签页',
        tone: 'danger',
        kbd: hkLabel || `共 ${tabInfo.totalTabs} 页`,
        onClick: () => closeNativeTabsBatch('all'),
      },
    ];

    if (summary.anchorOpenCount > 0 && summary.nonAnchorCount > 0) {
      items.push({
        tabAct: 'keep-anchors',
        icon: S.ICONS.anchor,
        label: '保留母页，关闭其余标签',
        tone: 'accent',
        kbd: `关 ${summary.nonAnchorCount}`,
        onClick: () => closeNativeTabsBatch('keep_anchors'),
      });
    }

    const liveRep = readReportPane();
    const tabReport = tabInfo.filePath && !tabInfo.isDirectory ? reportForPath(liveRep, tabInfo.filePath) : null;
    if (tabReport && tabReport.children.size > 0) {
      items.push({
        tabAct: 'close-report-children',
        icon: S.ICONS.tree,
        label: '关闭从此页打开的子标签',
        kbd: String(tabReport.children.size),
        onClick: () => closeReportChildren(tabReport),
      });
    }

    const canLocalAct = Boolean(
      tabInfo.filePath &&
      isLocalAbsolutePath(tabInfo.filePath) &&
      !W.AnchorWheelEntityActions?.isBlockedSensitivePath?.(tabInfo.filePath)
    );
    if (canLocalAct) {
      const tabRole = findGroupRole(tabInfo.filePath);
      const canPinTab = Boolean(
        (tabInfo.isDirectory || /\.(?:md|mdx|markdown|txt)$/i.test(tabInfo.filePath)) &&
        (!tabRole || tabRole.role !== 'anchor')
      );
      const canUnpinTab = Boolean(tabRole && tabRole.role === 'anchor');
      const expLabels = getSystemExplorerLabels({ preferEnglish: false });
      items.push({ sep: true });
      if (canPinTab) {
        items.push({
          tabAct: 'pin-anchor',
          icon: S.ICONS.anchor,
          label: '设为母页',
          onClick: async () => {
            const res = await callRpc('sessionOp', {
              op: 'pinAnchor',
              path: tabInfo.filePath,
              title: baseName(tabInfo.filePath),
              isDirectory: tabInfo.isDirectory,
            });
            if (res.ok && res.session) session = res.session;
            applyNonDestructiveTabFolding();
            renderStrip();
            showToast(`已设「${baseName(tabInfo.filePath)}」为优先母页`);
          },
        });
      } else if (canUnpinTab) {
        items.push({
          tabAct: 'unpin-anchor',
          icon: S.ICONS.anchor,
          label: '解绑母页',
          onClick: async () => {
            if (!tabRole?.group?.id) return;
            const res = await callRpc('sessionOp', { op: 'unpinGroup', groupId: tabRole.group.id });
            if (res.ok && res.session) session = res.session;
            applyNonDestructiveTabFolding();
            renderStrip();
            showToast(`已解绑母页「${baseName(tabInfo.filePath)}」`);
          },
        });
      }
      items.push({
        tabAct: 'reveal',
        icon: S.ICONS.folderOpen,
        label: tabInfo.isDirectory ? expLabels.openDir : expLabels.revealFile,
        onClick: () => void revealPathInExplorer(tabInfo.filePath, { isDirectory: tabInfo.isDirectory }),
      });
      items.push({
        tabAct: 'copy-path',
        icon: S.ICONS.copy,
        label: expLabels.copyPath,
        onClick: () => void copyPathToClipboard(tabInfo.filePath, tabInfo.title),
      });
    }

    const headerIconHtml = tabInfo.filePath
      ? S.pickIconForItem({ path: tabInfo.filePath, isDirectory: tabInfo.isDirectory })
      : S.ICONS.file;
    W.AnchorWheelEntityActions.openActionMenu({
      doc: D,
      x,
      y,
      roleAttr: 'tab-ctx-menu',
      headerIconHtml,
      headerText: tabInfo.title,
      headerTitle: tabInfo.filePath || tabInfo.title,
      headerBadge: `${tabInfo.tabIndex + 1} / ${tabInfo.totalTabs}`,
      items,
      theme: getTheme(),
      onClose: () => {
        if (activePopoverName === 'tab-ctx-menu') activePopoverName = '';
      },
    });
    return true;
  }

  function scheduleOverflowMenuEnhance({ retries = false } = {}) {
    if (destroyed) return;
    if (!menuEnhanceRaf) {
      menuEnhanceRaf = requestAnimationFrame(() => {
        menuEnhanceRaf = 0;
        enhanceNativeOverflowMenus();
      });
    }
    if (retries) {
      for (const delay of [35, 110]) {
        const tid = setTimeout(() => {
          menuEnhanceTimers = menuEnhanceTimers.filter((x) => x !== tid);
          enhanceNativeOverflowMenus();
        }, delay);
        menuEnhanceTimers.push(tid);
      }
    }
  }

  function extractTreeItemMetaFromTarget(rawEl) {
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || el.closest?.('[data-aw-owned="1"]')) return null;
    if (!el.closest?.('[data-testid="tab-file-tree-sidebar"]')) return null;
    const row = el.closest('[role="treeitem"]');
    if (!row) return null;
    try {
      const fk = Object.keys(row).find((k) => k.startsWith('__reactFiber'));
      let cur = fk ? row[fk] : null;
      for (let i = 0; i < 6 && cur; i++, cur = cur.return) {
        const entry = cur.memoizedProps?.entry;
        if (entry && typeof entry.uri === 'string' && entry.uri) {
          const cleanPath = uriToPath(entry.uri).replace(/[\\/]+$/, '');
          if (!isLocalAbsolutePath(cleanPath)) return null;
          const isDirectory = entry.fileType === 2 || /[\\/]$/.test(entry.uri);
          return {
            path: cleanPath,
            uri: entry.uri,
            title: baseName(cleanPath),
            isDirectory,
            source: 'tree',
          };
        }
      }
    } catch {}
    return null;
  }

  function extractBreadcrumbMetaFromTarget(rawEl) {
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || !isInsideRightContent(el)) return null;
    if (el.closest?.('[data-aw-owned="1"], [role="treeitem"], button.inline-pill, [data-testid="entity-pill"]')) {
      return null;
    }
    const bc = el.closest?.('div[data-uri]');
    if (!bc) return null;
    const rawUri = bc.getAttribute('data-uri') || '';
    const cleanPath = uriToPath(rawUri).replace(/[\\/]+$/, '');
    if (!isLocalAbsolutePath(cleanPath)) return null;
    const isActiveMatch = normKey(cleanPath) === normKey(activeFilePath);
    const isDirectory = isActiveMatch ? Boolean(activeIsDirectory) : true;
    return {
      path: cleanPath,
      uri: rawUri,
      title: baseName(cleanPath),
      isDirectory,
      source: 'breadcrumb',
    };
  }

  function extractContextTargetFromEvent(rawEl) {
    return (
      extractTreeItemMetaFromTarget(rawEl) ||
      extractDirectoryRowMetaFromTarget(rawEl) ||
      extractBreadcrumbMetaFromTarget(rawEl) ||
      null
    );
  }

  function openUnifiedEntityMenu(entity, x, y, { keepPopover = false, keepTree = false } = {}) {
    if (!entity || !W.AnchorWheelEntityActions?.openEntityContextMenu) return false;
    if (!keepTree) closeAllNavigators();
    if (!keepPopover && !keepTree) {
      closePopover();
      activePopoverName = 'ctx-menu';
    }

    const labels = getSystemExplorerLabels({ preferEnglish: false });
    const handle = W.AnchorWheelEntityActions.openEntityContextMenu({
      doc: D,
      entity,
      x,
      y,
      workspaceRoots: getCurrentWorkspaceRoots(),
      activeFilePath,
      theme: getTheme(),
      labels,
      handlers: {
        onQuoteToComposer: async (quoteText) => {
          await quoteTextToHostComposer(quoteText, '已将引用追加填入对话输入框');
        },
        onReveal: (p, rOpts) => void revealPathInExplorer(p, rOpts || {}),
        onOpenParent: (p) => void revealPathInExplorer(p, { isDirectory: true, preferDirectory: true }),
        onCopyPath: (p, title) => void copyPathToClipboard(p, title),
        onCopyText: (txt, msg) => void copyTextToClipboardUi(txt, msg),
        onOpenTab: async (ent) => {
          if (!keepPopover) closePopover();
          await handleLinkActivation(
            {
              path: ent.resolvedPath || ent.path,
              title: ent.title || baseName(ent.resolvedPath || ent.path),
              lineStart: ent.lineStart || null,
              isDirectory: Boolean(ent.isDirectory),
            },
            { background: false }
          );
          if (keepTree) await refreshPersistentNavigatorIfOpen();
        },
        onOpenBgTab: async (ent) => {
          await handleLinkActivation(
            {
              path: ent.resolvedPath || ent.path,
              title: ent.title || baseName(ent.resolvedPath || ent.path),
              lineStart: ent.lineStart || null,
              isDirectory: Boolean(ent.isDirectory),
            },
            { background: true }
          );
          if (keepTree) await refreshPersistentNavigatorIfOpen();
        },
        onOpenParentTab: async (dirPath) => {
          if (!keepPopover) closePopover();
          await handleLinkActivation(
            { path: dirPath, title: baseName(dirPath), isDirectory: true },
            { background: false }
          );
        },
        onOpenExternal: async (p) => {
          const extRes = await callRpc('openExternal', { path: p });
          if (extRes?.ok) showToast('已调用系统默认应用打开');
          else showToast(`外部打开失败：${extRes?.error || '未知错误'}`);
        },
        onSearchFileName: (name) => {
          closePopover();
          openFileFinderModal({ query: name, category: 'all' });
        },
        onOpenConversation: (ent) => void openConversationById(ent.conversationId),
        onPinAnchor: async (ent) => {
          const targetP = ent.resolvedPath || ent.path;
          if (!targetP) return;
          const res = await callRpc('sessionOp', {
            op: 'pinAnchor',
            path: targetP,
            title: ent.title || baseName(targetP),
            isDirectory: Boolean(ent.isDirectory),
          });
          if (res?.ok && res.session) {
            session = res.session;
            applyNonDestructiveTabFolding();
            renderStrip();
            showToast(`已固定为母页：${baseName(targetP)}`);
          }
        },
      },
      onClose: () => {
        if (!keepPopover && !keepTree && activePopoverName === 'ctx-menu') {
          activePopoverName = '';
        }
      },
    });
    return Boolean(handle);
  }

  function openExplorerContextMenu(target, x, y) {
    if (!target?.path) return false;
    return openUnifiedEntityMenu(
      {
        kind: target.isDirectory ? 'directory' : 'file',
        path: target.path,
        resolvedPath: target.path,
        title: target.title || baseName(target.path),
        isDirectory: Boolean(target.isDirectory),
        openable: true,
      },
      x,
      y
    );
  }

  function positionPortalPopover(pop, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const vw = W.innerWidth || 1200;
    const vh = W.innerHeight || 800;
    const w = Math.min(370, vw - 20);
    pop.style.left = `${Math.max(10, Math.min(vw - w - 10, rect.right - w))}px`;
    pop.style.top = `${Math.min(vh - 140, rect.bottom + 6)}px`;
  }

  function openBacklinksPopover(anchorEl, forcedTab = '') {
    closeAllNavigators();
    if (activePopoverName === 'links' && !forcedTab) {
      closePopover();
      return;
    }
    closePopover();
    activePopoverName = 'links';

    const portal = getPortalRoot();
    const pop = markOwned(D.createElement('div'));
    pop.className = 'aw-popover';
    pop.addEventListener('click', (ev) => ev.stopPropagation());
    pop.addEventListener('mousedown', (ev) => ev.stopPropagation());

    const isDirMode = activeIsDirectory;
    const backInit = activeFileLinks.backlinks || [];
    const dirInit = isDirMode && Array.isArray(cachedNavContext?.current?.children) ? cachedNavContext.current.children : [];
    const outInit = isDirMode ? dirInit : activeFileLinks.outlinks || [];
    const secondTabLabel = isDirMode ? '目录文件' : '文中链接';
    let tab = forcedTab || (isDirMode ? (dirInit.length > 0 ? 'outlinks' : 'backlinks') : backInit.length > 0 ? 'backlinks' : outInit.length > 0 ? 'outlinks' : 'backlinks');
    let filterText = '';
    const esc = (s) => (S?.esc ? S.esc(s) : String(s || ''));

    pop.innerHTML = `
      <div class="aw-popover-head">
        <div class="aw-tray" style="flex:1">
          <button type="button" class="aw-tray-btn" style="flex:1" data-aw-ltab="backlinks" data-active="${tab === 'backlinks' ? '1' : '0'}">反向引用 (${backInit.length})</button>
          <button type="button" class="aw-tray-btn" style="flex:1" data-aw-ltab="outlinks" data-active="${tab === 'outlinks' ? '1' : '0'}">${secondTabLabel} (${outInit.length})</button>
        </div>
        <button type="button" class="aw-tray-btn" id="aw-np-close">${S.ICONS.close}</button>
      </div>
      <div class="aw-popover-filter" hidden>
        <input type="text" class="aw-input" id="aw-np-filter" placeholder="筛选文件名或路径..." />
      </div>
      <div class="aw-popover-body"></div>
    `;

    const filterWrap = pop.querySelector('.aw-popover-filter');
    const filterInput = pop.querySelector('#aw-np-filter');
    const bodyEl = pop.querySelector('.aw-popover-body');

    const renderBody = () => {
      const back = activeFileLinks.backlinks || [];
      const dirFiles = isDirMode && Array.isArray(cachedNavContext?.current?.children) ? cachedNavContext.current.children : [];
      const out = isDirMode ? dirFiles : activeFileLinks.outlinks || [];
      for (const tBtn of pop.querySelectorAll('[data-aw-ltab]')) {
        const key = tBtn.getAttribute('data-aw-ltab');
        tBtn.setAttribute('data-active', tab === key ? '1' : '0');
        tBtn.textContent = key === 'backlinks' ? `反向引用 (${back.length})` : `${secondTabLabel} (${out.length})`;
      }
      const activeList = tab === 'backlinks' ? back : out;
      if (filterWrap) filterWrap.hidden = activeList.length <= 8;
      const q = filterText.trim().toLowerCase();

      if (tab === 'backlinks') {
        const filtered = q
          ? back.filter((b) => String(b.sourceTitle || '').toLowerCase().includes(q) || String(b.sourcePath || '').toLowerCase().includes(q) || String(b.snippet || '').toLowerCase().includes(q))
          : back;
        bodyEl.innerHTML = filtered.length
          ? filtered
              .map(
                (b) => `
              <button type="button" class="aw-link-row" data-aw-jump="${esc(b.sourcePath)}" data-aw-line="${b.line}" data-aw-dir="0">
                <div class="aw-link-row-top"><span class="aw-link-row-title">${esc(b.sourceTitle)}</span><span class="aw-link-row-badge">${b.isArtifact ? '报告' : '工作区'} · L${b.line}</span></div>
                <div class="aw-link-row-snippet">${esc(b.snippet)}</div>
              </button>`
              )
              .join('')
          : `<div class="aw-link-row-snippet">${back.length ? '无匹配的反向引用记录。' : isDirMode ? '暂无 Markdown 文档引用当前文件夹。' : '暂无其他 Markdown 文档引用当前文件。'}</div>`;
      } else if (isDirMode) {
        const filtered = q
          ? dirFiles.filter(
              (f) =>
                String(f.title || '').toLowerCase().includes(q) ||
                String(f.categoryLabel || '').toLowerCase().includes(q) ||
                String(f.path || '').toLowerCase().includes(q)
            )
          : dirFiles;
        bodyEl.innerHTML = filtered.length
          ? filtered
              .map(
                (f) => `
              <button type="button" class="aw-link-row" data-aw-jump="${esc(f.path)}" data-aw-line="" data-aw-dir="0">
                <div class="aw-link-row-top">
                  <span class="aw-link-row-title" style="display:inline-flex;align-items:center;gap:6px">${S.pickIconForItem(f)}<span>${esc(f.title || baseName(f.path))}</span></span>
                  <span class="aw-link-row-badge">${esc(f.categoryLabel || '其他')}${f.isOpenedTab ? ' · 已开' : ''}</span>
                </div>
                <div class="aw-link-row-snippet">${esc(f.path)}</div>
              </button>`
              )
              .join('')
          : `<div class="aw-link-row-snippet">${dirFiles.length ? '无匹配的直属文件。' : '当前文件夹暂无直属文件。'}</div>`;
      } else {
        const filtered = q
          ? out.filter(
              (o) =>
                String(o.label || '').toLowerCase().includes(q) ||
                String(o.resolvedPath || '').toLowerCase().includes(q) ||
                String(o.rawTarget || '').toLowerCase().includes(q) ||
                String(o.badge || '').toLowerCase().includes(q)
            )
          : out;
        bodyEl.innerHTML = filtered.length
          ? filtered
              .map((o, idx) => {
                const isDir = Boolean(o.isDirectory || /[\\/]$/.test(o.rawTarget || ''));
                const isOpenable = o.openable !== undefined ? Boolean(o.openable) : Boolean(o.exists);
                const badgeText = isOpenable
                  ? `${o.badge && o.badge !== '文档' && o.badge !== '文本/代码' ? `${o.badge} · ` : ''}L${o.line}`
                  : o.badge || '文件不存在';
                const subText = isOpenable
                  ? o.resolvedPath || o.rawTarget
                  : o.reasonTitle || o.resolvedPath || o.rawTarget;
                return `
              <button type="button" class="aw-link-row" data-aw-out-idx="${idx}" data-aw-openable="${isOpenable ? '1' : '0'}" data-aw-dir="${isDir ? '1' : '0'}" title="${esc(o.reasonDetail || o.resolvedPath || o.rawTarget || '')}">
                <div class="aw-link-row-top"><span class="aw-link-row-title">${esc(o.label || baseName(o.resolvedPath || o.rawTarget))}</span><span class="aw-link-row-badge" data-dead="${isOpenable ? '0' : '1'}">${esc(badgeText)}</span></div>
                <div class="aw-link-row-snippet">${esc(subText)}</div>
              </button>`;
              })
              .join('')
          : `<div class="aw-link-row-snippet">${out.length ? '无匹配的链接记录。' : '当前文档暂无本地链接。'}</div>`;

        for (const outBtn of bodyEl.querySelectorAll('[data-aw-out-idx]')) {
          const idx = Number(outBtn.getAttribute('data-aw-out-idx'));
          const o = filtered[idx];
          if (!o) continue;
          outBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            const isOpenable = o.openable !== undefined ? Boolean(o.openable) : Boolean(o.exists);
            if (isOpenable && o.resolvedPath) {
              closePopover();
              await handleLinkActivation(
                {
                  path: o.resolvedPath,
                  title: o.label || baseName(o.resolvedPath),
                  lineStart: o.lineStart || null,
                  isDirectory: Boolean(o.isDirectory || /[\\/]$/.test(o.rawTarget || '')),
                },
                { background: Boolean(ev.ctrlKey || ev.metaKey) }
              );
              return;
            }
            // Show exact diagnostic reason & actionable remedies for unopenable entries
            let liveInfo = o;
            try {
              const live = await callRpc(
                'resolveMdRef',
                {
                  sourcePath: activeFilePath,
                  rawTarget: o.rawTarget || o.resolvedPath || '',
                  kind: o.kind || 'inline_path',
                  workspaceRoots: discoverWorkspaceRoots(discoverHostBridge().reduxStore),
                },
                5000
              );
              if (live?.ok && live.ref) liveInfo = live.ref;
            } catch {}
            if (liveInfo.openable && liveInfo.resolvedPath) {
              closePopover();
              await handleLinkActivation(
                {
                  path: liveInfo.resolvedPath,
                  title: liveInfo.label || baseName(liveInfo.resolvedPath),
                  lineStart: liveInfo.lineStart || null,
                  isDirectory: Boolean(liveInfo.isDirectory),
                },
                { background: Boolean(ev.ctrlKey || ev.metaKey) }
              );
              return;
            }
            if (W.AnchorWheelDocViewer?.openRefDiagnosticPopover) {
              W.AnchorWheelDocViewer.openRefDiagnosticPopover(D, outBtn, liveInfo, {
                sourcePath: activeFilePath,
                sourceLine: o.line || null,
                getWorkspaceRoots: getCurrentWorkspaceRoots,
                onQuoteToComposer: async (quoteText) => {
                  await quoteTextToHostComposer(quoteText, '已将引用追加填入对话输入框');
                },
                onContextMenuEntity: (ent, ev2) => {
                  openUnifiedEntityMenu(ent, ev2.clientX, ev2.clientY, { keepPopover: true });
                },
                onOpenLocalRef: (refInfo, actOpts) => {
                  closePopover();
                  void handleLinkActivation(
                    {
                      path: refInfo.resolvedPath,
                      title: refInfo.label || baseName(refInfo.resolvedPath),
                      lineStart: refInfo.lineStart || null,
                      isDirectory: Boolean(refInfo.isDirectory),
                    },
                    { background: Boolean(actOpts?.background) }
                  );
                },
                onOpenExternal: async (p) => {
                  const extRes = await callRpc('openExternal', { path: p });
                  if (extRes?.ok) showToast('已调用系统默认应用打开');
                  else showToast(`外部打开失败：${extRes?.error || '未知错误'}`);
                },
                onRevealPath: (p, rOpts) => void revealPathInExplorer(p, rOpts || {}),
                onSearchFileName: (name) => {
                  closePopover();
                  openFileFinderModal({ query: name, category: 'all' });
                },
                onNotify: (msg) => showToast(msg),
                themeHost: pop,
                portalRoot: getPortalRoot(),
              });
            }
          });
          outBtn.addEventListener('contextmenu', (ev) => {
            if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
            ev.preventDefault();
            ev.stopPropagation();
            const isDir = Boolean(o.isDirectory || /[\\/]$/.test(o.rawTarget || ''));
            const isOpenable = o.openable !== undefined ? Boolean(o.openable) : Boolean(o.exists);
            const ent =
              isOpenable && o.resolvedPath
                ? {
                    kind: isDir ? 'directory' : 'file',
                    path: o.resolvedPath,
                    resolvedPath: o.resolvedPath,
                    title: o.label || baseName(o.resolvedPath),
                    isDirectory: isDir,
                    openable: true,
                    lineStart: o.lineStart || null,
                  }
                : {
                    ...o,
                    kind: 'unresolved_ref',
                    openable: false,
                    sourcePath: activeFilePath,
                    sourceLine: o.line || null,
                    title: o.label || o.rawTarget || baseName(o.resolvedPath || ''),
                  };
            openUnifiedEntityMenu(ent, ev.clientX, ev.clientY, { keepPopover: true });
          });
        }
      }

      for (const jBtn of bodyEl.querySelectorAll('[data-aw-jump]')) {
        jBtn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const p = jBtn.getAttribute('data-aw-jump');
          const ln = Number(jBtn.getAttribute('data-aw-line')) || null;
          const isDirectory = jBtn.getAttribute('data-aw-dir') === '1';
          closePopover();
          await handleLinkActivation({ path: p, title: baseName(p), lineStart: ln, isDirectory }, { background: false });
        });
        jBtn.addEventListener('contextmenu', (ev) => {
          if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
          const p = jBtn.getAttribute('data-aw-jump');
          if (!p) return;
          ev.preventDefault();
          ev.stopPropagation();
          const ln = Number(jBtn.getAttribute('data-aw-line')) || null;
          const isDirectory = jBtn.getAttribute('data-aw-dir') === '1';
          openUnifiedEntityMenu(
            {
              kind: isDirectory ? 'directory' : 'file',
              path: p,
              resolvedPath: p,
              title: baseName(p),
              isDirectory,
              openable: true,
              lineStart: ln,
            },
            ev.clientX,
            ev.clientY,
            { keepPopover: true }
          );
        });
      }
    };

    pop.querySelector('#aw-np-close')?.addEventListener('click', (ev) => { ev.stopPropagation(); closePopover(); });
    for (const tBtn of pop.querySelectorAll('[data-aw-ltab]')) {
      tBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nextTab = tBtn.getAttribute('data-aw-ltab');
        if (nextTab && nextTab !== tab) { tab = nextTab; renderBody(); }
      });
    }
    filterInput?.addEventListener('input', (ev) => { filterText = ev.currentTarget.value || ''; renderBody(); });

    renderBody();
    portal.appendChild(pop);
    positionPortalPopover(pop, anchorEl);
  }

  async function toggleEncodingRepairOverlay(overrideEncoding = '') {
    const col = getRightPaneColumn();
    const contentWrap = getContentContainer(col);
    if (!contentWrap || !activeFilePath) return;

    const existing = D.getElementById(OVERLAY_ID);
    if (existing && !overrideEncoding) {
      W.AnchorWheelSettingsModal?.closeAllCustomSelects?.();
      existing.remove();
      for (const ch of Array.from(contentWrap.children)) {
        if (ch.hasAttribute('data-aw-orig-hidden')) {
          ch.style.display = ch.getAttribute('data-aw-orig-disp') || '';
          ch.removeAttribute('data-aw-orig-hidden');
          ch.removeAttribute('data-aw-orig-disp');
        }
      }
      encodingOverlayVisible = false;
      renderStrip();
      return;
    }

    const res = await callRpc('readFile', { path: activeFilePath, encoding: overrideEncoding });
    if (!res.ok) {
      showToast(`读取失败：${res.error || '未知错误'}`);
      return;
    }

    for (const ch of Array.from(contentWrap.children)) {
      if (ch.id === OVERLAY_ID) continue;
      if (!ch.hasAttribute('data-aw-orig-hidden')) {
        ch.setAttribute('data-aw-orig-hidden', '1');
        ch.setAttribute('data-aw-orig-disp', ch.style.display || '');
        ch.style.display = 'none';
      }
    }

    const overlay = existing || markOwned(D.createElement('div'));
    overlay.id = OVERLAY_ID;
    overlay.className = 'aw-encoding-overlay';
    applyThemeAttr(overlay, { isPanelHost: true });
    const isMd = /\.(md|mdx|markdown)$/i.test(activeFilePath);
    const encRefMap = {};
    if (isMd && Array.isArray(activeFileLinks?.outlinks)) {
      for (const o of activeFileLinks.outlinks) {
        const k = String(o?.rawTarget || '').trim();
        if (k && (!encRefMap[k] || (o.openable && !encRefMap[k].openable))) encRefMap[k] = o;
      }
    }
    const bodyHtml = isMd
      ? `<article class="aw-md-doc">${W.AnchorWheelMarkdown.renderMarkdown(res.text, { refMap: Object.keys(encRefMap).length ? encRefMap : null })}</article>`
      : W.AnchorWheelMarkdown.renderCodeLines(res.text);

    overlay.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:8px 12px;margin-bottom:12px;border-radius:8px;background:var(--card,#141418);border:1px solid var(--card-border,rgba(255,255,255,.12));">
        <span>编码重解码视图 · <strong>${String(res.encoding || 'utf-8').toUpperCase()}</strong></span>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <select id="aw-ov-enc-sel" class="aw-select">
            ${['utf-8', 'gb18030', 'gbk', 'utf-16le', 'utf-16be', 'shift_jis', 'big5', 'windows-1252']
              .map((e) => `<option value="${e}" ${res.encoding === e ? 'selected' : ''}>${e.toUpperCase()}</option>`)
              .join('')}
          </select>
          <button type="button" id="aw-ov-conv" class="aw-primary-btn">转为 UTF-8 保存</button>
          <button type="button" id="aw-ov-close" class="aw-ghost-btn">切回官方预览</button>
        </div>
      </div>
      ${bodyHtml}
    `;
    if (!existing) contentWrap.appendChild(overlay);
    encodingOverlayVisible = true;

    overlay.querySelector('#aw-ov-enc-sel')?.addEventListener('change', (e) => void toggleEncodingRepairOverlay(e.currentTarget.value));
    W.AnchorWheelSettingsModal?.enhanceSelects?.(overlay, {
      themeHost: overlay,
      portalRoot: D.body,
    });
    overlay.querySelector('#aw-ov-conv')?.addEventListener('click', async () => {
      const conv = await callRpc('convertUtf8', { path: activeFilePath, encoding: res.encoding, confirm: true });
      if (conv.ok) {
        showToast(conv.alreadyUtf8 ? '已是 UTF-8' : '已安全转为 UTF-8 并留存 .bak.encoding 备份');
        await toggleEncodingRepairOverlay('');
        await refreshState();
      } else {
        showToast(`转换失败：${conv.error}`);
      }
    });
    overlay.querySelector('#aw-ov-close')?.addEventListener('click', () => void toggleEncodingRepairOverlay(''));
    overlay.__awEncRefMap = encRefMap;
    if (!overlay.dataset.awEventsBound) {
      overlay.dataset.awEventsBound = '1';
      overlay.addEventListener('click', (ev) => {
        const copyBtn = ev.target?.closest?.('[data-aw-copy-code="1"]');
        if (copyBtn) {
          ev.preventDefault();
          ev.stopPropagation();
          const codeText = copyBtn.closest('.aw-md-codewrap, .aw-code-block')?.querySelector('pre code, pre')?.textContent || '';
          if (codeText) {
            void (async () => {
              await copyTextToClipboardUi(codeText, '');
              const prevTxt = copyBtn.textContent;
              copyBtn.textContent = '已复制';
              showToast('代码已复制');
              setTimeout(() => {
                if (copyBtn.isConnected) copyBtn.textContent = prevTxt || '复制';
              }, 1400);
            })();
          }
          return;
        }
        const linkEl = ev.target?.closest?.('[data-aw-link], [data-aw-ref-key]');
        if (linkEl) {
          ev.preventDefault();
          ev.stopPropagation();
          const rawHref = linkEl.getAttribute('data-aw-ref-key') || linkEl.getAttribute('data-aw-link') || '';
          const kind = linkEl.getAttribute('data-aw-ref-kind') || 'inline_path';
          const sourceLine = Number(linkEl.getAttribute('data-aw-ref-line')) || null;
          if (!rawHref) return;
          if (/^https?:\/\//i.test(rawHref)) {
            void callRpc('openExternal', { path: rawHref });
            return;
          }
          void (async () => {
            const live = await callRpc(
              'resolveMdRef',
              {
                sourcePath: activeFilePath,
                rawTarget: rawHref,
                kind,
                workspaceRoots: getCurrentWorkspaceRoots(),
              },
              5000
            );
            const info = live?.ok && live.ref ? live.ref : null;
            if (info && info.openable && info.resolvedPath) {
              await handleLinkActivation(
                {
                  path: info.resolvedPath,
                  title: info.label || baseName(info.resolvedPath),
                  lineStart: info.lineStart || null,
                  isDirectory: Boolean(info.isDirectory),
                },
                { background: Boolean(ev.ctrlKey || ev.metaKey) }
              );
              return;
            }
            if (info && !info.openable && W.AnchorWheelDocViewer?.openRefDiagnosticPopover) {
              W.AnchorWheelDocViewer.openRefDiagnosticPopover(D, linkEl, info, {
                sourcePath: activeFilePath,
                sourceLine,
                getWorkspaceRoots: getCurrentWorkspaceRoots,
                onQuoteToComposer: async (quoteText) => {
                  await quoteTextToHostComposer(quoteText, '已将引用追加填入对话输入框');
                },
                onContextMenuEntity: (ent, ev2) => {
                  openUnifiedEntityMenu(ent, ev2.clientX, ev2.clientY, { keepPopover: true });
                },
                onOpenLocalRef: (refInfo, actOpts) =>
                  void handleLinkActivation(
                    {
                      path: refInfo.resolvedPath,
                      title: refInfo.label || baseName(refInfo.resolvedPath),
                      lineStart: refInfo.lineStart || null,
                      isDirectory: Boolean(refInfo.isDirectory),
                    },
                    { background: Boolean(actOpts?.background) }
                  ),
                onOpenExternal: async (p) => {
                  const extRes = await callRpc('openExternal', { path: p });
                  if (extRes?.ok) showToast('已调用系统默认应用打开');
                  else showToast(`外部打开失败：${extRes?.error || '未知错误'}`);
                },
                onRevealPath: (p, rOpts) => void revealPathInExplorer(p, rOpts || {}),
                onSearchFileName: (name) => openFileFinderModal({ query: name, category: 'all' }),
                onNotify: (msg) => showToast(msg),
                themeHost: overlay,
                portalRoot: getPortalRoot(),
              });
              return;
            }
            const resolved = resolvePathRelativeToActive(rawHref);
            if (resolved?.path) {
              await handleLinkActivation(
                {
                  path: resolved.path,
                  title: baseName(resolved.path),
                  lineStart: resolved.lineStart || null,
                  isDirectory: Boolean(resolved.isDirectory),
                },
                { background: Boolean(ev.ctrlKey || ev.metaKey) }
              );
            }
          })();
        }
      });
      overlay.addEventListener('contextmenu', (ev) => {
        if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
        const linkEl = ev.target?.closest?.('[data-aw-ref-key], [data-aw-link]');
        if (!linkEl) return;
        const rawHref = linkEl.getAttribute('data-aw-ref-key') || linkEl.getAttribute('data-aw-link') || '';
        if (!rawHref) return;
        ev.preventDefault();
        ev.stopPropagation();
        const kind = linkEl.getAttribute('data-aw-ref-kind') || 'inline_path';
        const sourceLine = Number(linkEl.getAttribute('data-aw-ref-line')) || null;
        const cx = ev.clientX;
        const cy = ev.clientY;
        if (/^https?:\/\//i.test(rawHref)) {
          openUnifiedEntityMenu(
            { kind: 'external_url', path: rawHref, rawTarget: rawHref, title: rawHref, openable: true },
            cx,
            cy
          );
          return;
        }
        void (async () => {
          const cached = overlay.__awEncRefMap?.[rawHref] || null;
          let info = cached;
          try {
            const live = await callRpc(
              'resolveMdRef',
              {
                sourcePath: activeFilePath,
                rawTarget: rawHref,
                kind,
                workspaceRoots: getCurrentWorkspaceRoots(),
              },
              5000
            );
            if (live?.ok && live.ref) info = live.ref;
          } catch {}
          if (info && info.openable && info.resolvedPath) {
            const isDir = Boolean(info.isDirectory);
            openUnifiedEntityMenu(
              {
                kind: isDir ? 'directory' : 'file',
                path: info.resolvedPath,
                resolvedPath: info.resolvedPath,
                title: info.label || baseName(info.resolvedPath),
                isDirectory: isDir,
                openable: true,
                lineStart: info.lineStart || null,
              },
              cx,
              cy
            );
            return;
          }
          if (info) {
            openUnifiedEntityMenu(
              {
                ...info,
                kind: 'unresolved_ref',
                openable: false,
                sourcePath: activeFilePath,
                sourceLine,
                title: info.label || info.rawTarget || rawHref,
              },
              cx,
              cy
            );
            return;
          }
          const resolved = resolvePathRelativeToActive(rawHref);
          if (resolved?.path) {
            openUnifiedEntityMenu(
              {
                kind: resolved.isDirectory ? 'directory' : 'file',
                path: resolved.path,
                resolvedPath: resolved.path,
                title: baseName(resolved.path),
                isDirectory: Boolean(resolved.isDirectory),
                openable: true,
                lineStart: resolved.lineStart || null,
              },
              cx,
              cy
            );
          }
        })();
      });
    }
    renderStrip();
  }

  const UNSUPPORTED_HOST_TEXT_RE =
    /Preview is not available|Unable to display|Failed to read file|exceeds the \d+(?:\.\d+)?\s*(?:MB|KB|GB) display limit|此文件类型无法预览|无法预览此文件|无法预览该文件|无法显示|无法读取文件内容|超出.*显示上限/i;

  function getActiveRichDocMeta() {
    if (!activeFilePath || activeIsDirectory) return null;
    const meta = W.AnchorWheelDocViewer?.classifyDocPathClient?.(activeFilePath) || null;
    if (!meta || meta.mode2Only) return null;
    return meta;
  }

  function isNativeFileHeaderBar(el) {
    if (!el || el.nodeType !== 1 || el.getAttribute?.('data-aw-owned') === '1') return false;
    if (!el.querySelector?.('[data-testid="more-actions-overflow"]')) return false;
    if (
      el.matches?.(
        '.file-viewer-root, [data-viewer-tab-id], [data-active-file-uri], .monaco-editor, .cm-editor, .markdown-body'
      ) ||
      el.querySelector?.(
        '[data-testid="binary-file-no-preview"], [data-testid="artifact-pdf-no-preview"], [data-testid*="no-preview"], [data-omni-aux-error], .file-viewer-root, .code-line, [data-viewer-tab-id], [data-active-file-uri], [data-testid="code-gutter"], [data-line-number], pre, code, iframe, canvas, table, .monaco-editor, .cm-editor, .markdown-body'
      )
    ) {
      return false;
    }
    const rect = el.getBoundingClientRect?.();
    if (rect && rect.height > 96) return false;
    const txt = (el.textContent || '').slice(0, 900);
    if (UNSUPPORTED_HOST_TEXT_RE.test(txt)) return false;
    return true;
  }

  function resolveDocMountLayout(contentWrap) {
    if (!contentWrap) return { mountParent: null, hasNativeHeader: false };
    const directChildren = Array.from(contentWrap.children).filter(
      (ch) => ch.getAttribute?.('data-aw-owned') !== '1'
    );
    if (directChildren.some((ch) => isNativeFileHeaderBar(ch))) {
      return { mountParent: contentWrap, hasNativeHeader: true };
    }
    if (directChildren.length === 1) {
      const inner = directChildren[0];
      const innerKids = Array.from(inner.children || []).filter(
        (ch) => ch.getAttribute?.('data-aw-owned') !== '1'
      );
      if (innerKids.some((ch) => isNativeFileHeaderBar(ch))) {
        return { mountParent: inner, hasNativeHeader: true };
      }
    }
    return { mountParent: contentWrap, hasNativeHeader: false };
  }

  function inspectHostFileViewState(contentWrap) {
    if (!contentWrap) return 'missing';
    // Check for broken companion/native <video> or <audio> elements BEFORE yielding to companion_mounted
    const isBrokenVid = (v) =>
      Boolean(v) &&
      (Boolean(v.error) || v.networkState === 3 || (v.readyState >= 1 && v.videoWidth === 0 && v.videoHeight === 0));
    const isBrokenAud = (a) => Boolean(a) && (Boolean(a.error) || a.networkState === 3);
    const directVids = contentWrap.querySelectorAll?.('video') || [];
    for (const v of directVids) {
      if (v.closest?.('[data-aw-owned="1"]')) continue;
      if (isBrokenVid(v)) return 'unsupported';
    }
    const directAuds = contentWrap.querySelectorAll?.('audio') || [];
    for (const a of directAuds) {
      if (a.closest?.('[data-aw-owned="1"]')) continue;
      if (isBrokenAud(a)) return 'unsupported';
    }
    const directIframes = contentWrap.querySelectorAll?.('iframe') || [];
    for (const ifr of directIframes) {
      if (ifr.closest?.('[data-aw-owned="1"]')) continue;
      try {
        const iv = ifr.contentDocument?.querySelector?.('video');
        if (isBrokenVid(iv)) return 'unsupported';
        const ia = ifr.contentDocument?.querySelector?.('audio');
        if (isBrokenAud(ia)) return 'unsupported';
      } catch {}
    }
    if (
      contentWrap.querySelector?.(
        '[data-omni-aux-mounted="1"]:not([data-omni-aux-error]), [data-testid="ag-omni-aux-switcher"]'
      )
    ) {
      return 'companion_mounted';
    }
    if (
      contentWrap.querySelector?.(
        '[data-testid="binary-file-no-preview"], [data-testid="artifact-pdf-no-preview"], [data-testid*="no-preview"], [data-omni-aux-error]'
      )
    ) {
      return 'unsupported';
    }

    let hostBodyText = '';
    let hasRichVisual = false;
    let hasRawCode = false;
    let hasBrokenVideo = false;
    let hasPendingVideo = false;

    const inspectNode = (el) => {
      if (!el || el.nodeType !== 1) return;
      if (el.getAttribute?.('data-aw-owned') === '1' || el.id === DOC_OVERLAY_ID || el.id === OVERLAY_ID) {
        return;
      }
      if (isNativeFileHeaderBar(el)) return;

      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'VIDEO') {
        const failed =
          Boolean(el.error) ||
          el.networkState === 3 ||
          (el.readyState >= 1 && el.videoWidth === 0 && el.videoHeight === 0);
        if (failed) {
          hasBrokenVideo = true;
        } else if (el.readyState >= 1 && el.videoWidth > 0) {
          hasRichVisual = true;
        } else {
          hasPendingVideo = true;
          if (!el.dataset?.awVidWatch) {
            try {
              el.dataset.awVidWatch = '1';
              el.addEventListener('error', () => scheduleSync(), { once: true });
              el.addEventListener('loadedmetadata', () => scheduleSync(), { once: true });
              el.addEventListener('loadeddata', () => scheduleSync(), { once: true });
            } catch {}
          }
        }
      } else if (tag === 'AUDIO') {
        if (isBrokenAud(el)) {
          hasBrokenVideo = true;
        } else {
          hasRichVisual = true;
        }
      } else if (tag === 'IFRAME') {
        let iframeBrokenMedia = false;
        try {
          const iDoc = el.contentDocument;
          if (iDoc) {
            const iv = iDoc.querySelector('video');
            const ia = iDoc.querySelector('audio');
            if (isBrokenVid(iv) || isBrokenAud(ia)) {
              iframeBrokenMedia = true;
              hasBrokenVideo = true;
            }
          }
        } catch {}
        if (!iframeBrokenMedia) hasRichVisual = true;
      } else if (
        tag === 'EMBED' ||
        tag === 'OBJECT' ||
        tag === 'CANVAS' ||
        tag === 'TABLE'
      ) {
        hasRichVisual = true;
      } else if (tag === 'IMG' && !el.closest?.('button, [role="button"]')) {
        hasRichVisual = true;
      } else if (
        el.matches?.(
          '.markdown-body, article, [data-testid*="notebook"], [data-testid*="spreadsheet"], [data-testid*="slide"], [data-testid*="pdf-viewer"]'
        )
      ) {
        hasRichVisual = true;
      } else if (
        tag === 'PRE' ||
        tag === 'CODE' ||
        el.matches?.('.monaco-editor, .cm-editor, [data-line-number], .file-viewer-root, .code-line, [data-viewer-tab-id], [data-testid="code-gutter"]')
      ) {
        hasRawCode = true;
      }

      const kids = el.children;
      if (!kids || kids.length === 0) {
        if (hostBodyText.length < 4096) {
          hostBodyText += ' ' + (el.textContent || '');
        }
        return;
      }
      for (let i = 0; i < kids.length; i++) {
        inspectNode(kids[i]);
      }
      // Also capture direct text nodes on mixed elements
      for (let n = el.firstChild; n && hostBodyText.length < 4096; n = n.nextSibling) {
        if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) {
          hostBodyText += ' ' + n.nodeValue;
        }
      }
    };

    for (const ch of Array.from(contentWrap.children)) {
      inspectNode(ch);
    }

    if (hasBrokenVideo && !hasRichVisual) {
      return 'unsupported';
    }
    if (UNSUPPORTED_HOST_TEXT_RE.test(hostBodyText)) {
      return 'unsupported';
    }
    if (hasPendingVideo && !hasRichVisual) {
      return 'empty_loading';
    }
    if (!hostBodyText.trim() && !hasRichVisual && !hasRawCode) {
      return 'empty_loading';
    }
    if (hasRawCode && !hasRichVisual) {
      return 'raw_code_only';
    }
    return 'native_rich';
  }

  function isMediaMeta(meta) {
    return Boolean(meta && (meta.isVideo || meta.isAudio || meta.isMedia));
  }

  function isPreviewEnabledForMeta(meta) {
    if (isMediaMeta(meta)) return settings.mediaPreviewEnabled !== false;
    return settings.richDocPreviewEnabled !== false;
  }

  function getPreviewStrategyForMeta(meta) {
    if (isMediaMeta(meta)) return settings.mediaPreviewStrategy || 'auto_yield';
    return settings.richDocAutoStrategy || 'auto_yield';
  }

  function shouldAutoOpenDocOverlay(meta, hostState, mediaCompat = null) {
    if (!meta || !meta.autoRender || meta.optionalTable || meta.optionalMarkdown) return false;
    if (!isPreviewEnabledForMeta(meta)) return false;
    const strategy = getPreviewStrategyForMeta(meta);
    if (strategy === 'manual_only') return false;
    if (isMediaMeta(meta) && strategy === 'always_plugin') {
      return true;
    }
    if (hostState === 'companion_mounted') {
      // Companion raw viewers (e.g. obsidian-prism omni-viewer) cannot decode non-Chromium codecs like
      // ProRes 4444 / 10-bit / 12-bit / Alpha MOV / HEVC / MKV / AVI, or freeze on huge uncompressed WAVs.
      if (meta.isVideo && mediaCompat?.ok && mediaCompat.needsTranscode) {
        return true;
      }
      if (
        meta.isAudio &&
        mediaCompat?.ok &&
        (mediaCompat.needsTranscode || mediaCompat.largeAudio || Number(mediaCompat.sizeBytes || 0) > 8 * 1024 * 1024)
      ) {
        return true;
      }
      return false;
    }
    if (strategy === 'always_plugin') return true;
    // Default 'auto_yield': auto-preview when Antigravity cannot preview, yield when official rich view exists!
    if (hostState === 'unsupported') return true;
    if (hostState === 'raw_code_only' && meta.preferWhenRawCode) return true;
    return false;
  }

  function pauseMediaInsideSubtree(el) {
    if (!el || el.nodeType !== 1) return;
    const pauseDirect = (node) => {
      if (!node || node.nodeType !== 1) return;
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'VIDEO' || tag === 'AUDIO') {
        try { node.pause?.(); } catch {}
      }
      for (const m of node.querySelectorAll?.('video, audio') || []) {
        try { m.pause?.(); } catch {}
      }
    };
    pauseDirect(el);

    const iframes = [];
    if (String(el.tagName || '').toUpperCase() === 'IFRAME') iframes.push(el);
    for (const ifr of el.querySelectorAll?.('iframe') || []) iframes.push(ifr);
    for (const ifr of iframes) {
      if (ifr.closest?.('[data-aw-owned="1"]')) continue;
      try {
        if (ifr.contentDocument) pauseDirect(ifr.contentDocument.documentElement);
      } catch {}
      // Zero-double-audio mutex lock: suspend companion / omni-aux iframe src while plugin media studio is active
      if (!ifr.hasAttribute('data-aw-paused-src')) {
        const curSrc = String(ifr.getAttribute('src') || '').trim();
        if (curSrc && curSrc !== 'about:blank') {
          ifr.setAttribute('data-aw-paused-src', curSrc);
          ifr.setAttribute('src', 'about:blank');
        }
      }
    }
  }

  function hideNativeContentSiblings(mountParent, keepIds) {
    if (!mountParent) return;
    for (const ch of Array.from(mountParent.children)) {
      if (keepIds.has(ch.id) || isNativeFileHeaderBar(ch)) continue;
      pauseMediaInsideSubtree(ch);
      if (!ch.hasAttribute('data-aw-orig-hidden')) {
        ch.setAttribute('data-aw-orig-hidden', '1');
        ch.setAttribute('data-aw-orig-disp', ch.style.display || '');
        ch.style.display = 'none';
      } else if (ch.style.display !== 'none') {
        ch.style.display = 'none';
      }
    }
    for (const sw of mountParent.querySelectorAll?.('[data-testid="ag-omni-aux-switcher"]') || []) {
      if (sw.closest?.('[data-aw-owned="1"]')) continue;
      if (!sw.hasAttribute('data-aw-orig-hidden')) {
        sw.setAttribute('data-aw-orig-hidden', '1');
        sw.setAttribute('data-aw-orig-disp', sw.style.display || '');
        sw.style.display = 'none';
      } else if (sw.style.display !== 'none') {
        sw.style.display = 'none';
      }
    }
  }

  function restoreNativeContentSiblings(rootEl) {
    if (!rootEl) return;
    const restoreEl = (el) => {
      if (!el || !el.hasAttribute?.('data-aw-orig-hidden')) return;
      el.style.display = el.getAttribute('data-aw-orig-disp') || '';
      el.removeAttribute('data-aw-orig-hidden');
      el.removeAttribute('data-aw-orig-disp');
    };
    for (const ch of Array.from(rootEl.children || [])) restoreEl(ch);
    for (const desc of Array.from(rootEl.querySelectorAll?.('[data-aw-orig-hidden="1"]') || [])) restoreEl(desc);
    const pausedIframes = Array.from(rootEl.querySelectorAll?.('iframe[data-aw-paused-src]') || []);
    if (rootEl.matches?.('iframe[data-aw-paused-src]')) pausedIframes.push(rootEl);
    for (const ifr of pausedIframes) {
      const origSrc = ifr.getAttribute('data-aw-paused-src');
      ifr.removeAttribute('data-aw-paused-src');
      if (origSrc) ifr.setAttribute('src', origSrc);
    }
  }

  function closeEditorOverlay({ restoreSiblings = true } = {}) {
    editorRenderSeq++;
    // A detached draft can no longer prove it is safe to close in the background.
    if (editorOverlayVisible && !editorInstance?.canCloseSafely?.(activeFilePath)) {
      for (const scope of reportPanes.values()) {
        for (const report of scope.reports.values()) {
          for (const child of report.children.values()) {
            if (isSameFilePath(uriToPath(child.uri), activeFilePath)) child.exclusive = false;
          }
        }
      }
    }
    try { editorInstance?.destroy?.(); } catch {}
    editorInstance = null;
    const existing = D.getElementById(EDITOR_OVERLAY_ID);
    if (existing) {
      try { existing.remove(); } catch {}
    }
    editorOverlayVisible = false;
    if (restoreSiblings && !docOverlayVisible && !encodingOverlayVisible) {
      restoreNativeContentSiblings(getContentContainer(getRightPaneColumn()));
    }
  }

  async function openEditorOverlay({ initialLocate = null } = {}) {
    if (!activeFilePath || activeIsDirectory || !W.AnchorWheelEditor?.mountTextEditor) return false;
    if (!W.AnchorWheelEditor.isEditableTextPath(activeFilePath)) {
      showToast('当前文件类型不支持在侧边栏作为纯文本直接编辑');
      return false;
    }
    const col = getRightPaneColumn();
    const contentWrap = getContentContainer(col);
    if (!contentWrap) return false;

    if (editorOverlayVisible && editorInstance) {
      if (initialLocate) editorInstance.locateSelection?.(initialLocate);
      return true;
    }

    // Close doc/encoding overlays cleanly before mounting editor
    if (docOverlayVisible) closeDocOverlay({ dismiss: false });
    if (encodingOverlayVisible) {
      D.getElementById(OVERLAY_ID)?.remove();
      encodingOverlayVisible = false;
    }

    const targetPath = activeFilePath;
    const targetKey = normKey(targetPath);
    const mySeq = ++editorRenderSeq;
    const { mountParent } = resolveDocMountLayout(contentWrap);
    if (!mountParent) return false;

    let host = D.getElementById(EDITOR_OVERLAY_ID);
    if (!host || host.parentElement !== mountParent) {
      try { host?.remove(); } catch {}
      host = markOwned(D.createElement('div'));
      host.id = EDITOR_OVERLAY_ID;
      host.className = 'aw-doc-overlay-host aw-editor-overlay-host';
      mountParent.appendChild(host);
    }
    applyThemeAttr(host, { isPanelHost: true });
    hideNativeContentSiblings(mountParent, new Set([EDITOR_OVERLAY_ID]));
    editorOverlayVisible = true;
    host.innerHTML = `<div class="aw-doc-loading-card">正在打开编辑视图：${S?.esc ? S.esc(baseName(targetPath)) : baseName(targetPath)} ...</div>`;
    renderStrip();

    const res = await callRpc('openForEdit', { path: targetPath }, 10000);
    if (destroyed || mySeq !== editorRenderSeq || normKey(activeFilePath) !== targetKey) {
      return false;
    }
    if (!res || !res.ok) {
      closeEditorOverlay({ restoreSiblings: true });
      renderStrip();
      showToast(res?.error || '无法在侧边栏打开编辑视图');
      return false;
    }

    try { editorInstance?.destroy?.(); } catch {}
    editorInstance = W.AnchorWheelEditor.mountTextEditor(host, res, {
      initialLocate,
      getDisplayPath: (p) => computeDisplayRelativePath(p),
      onSave: (payload) => callRpc('saveEditedFile', payload, 10000),
      onReload: (p) => callRpc('openForEdit', { path: p }, 10000),
      onNotify: (msg) => showToast(msg),
      onCopyText: (txt, msg) => copyTextToClipboardUi(txt, msg),
      onSendToAi: async (promptText) => {
        if (insertTextIntoHostChatComposer(promptText)) {
          showToast('已将此文档的修改记录填入对话输入框');
        } else {
          await copyTextToClipboardUi(promptText, '已复制修改记录，可直接粘贴给 AI');
        }
      },
      onExit: ({ saved }) => {
        closeEditorOverlay({ restoreSiblings: true });
        renderStrip();
        if (saved) {
          void refreshState();
        }
      },
    });
    try {
      mountParent.scrollTop = 0;
      contentWrap.scrollTop = 0;
    } catch {}
    if (!initialLocate) {
      requestAnimationFrame(() => {
        if (!destroyed && editorOverlayVisible) {
          editorInstance?.focus?.({ preventScroll: true });
        }
      });
    }
    renderStrip();
    return true;
  }

  function closeDocOverlay({ dismiss = false } = {}) {
    docRenderSeq++;
    clearTimeout(docProbeTimer);
    docProbeTimer = null;
    const prevTargetKey = docOverlayTargetKey;
    try {
      const curSc = docViewerInstance?.getScrollEl?.();
      if (
        prevTargetKey &&
        curSc &&
        curSc.isConnected &&
        (curSc.scrollTop > 0 || (curSc.offsetParent !== null && curSc.scrollHeight > curSc.clientHeight))
      ) {
        saveFileScrollTop(prevTargetKey, curSc.scrollTop);
      }
    } catch {}
    try { docScrollListenerCleanup?.(); } catch {}
    docScrollListenerCleanup = null;
    try { W.AnchorWheelDocViewer?.closeActiveRefDiagnosticPopover?.(); } catch {}
    try { docViewerInstance?.destroy?.(); } catch {}
    docViewerInstance = null;
    const existing = D.getElementById(DOC_OVERLAY_ID);
    if (existing) {
      try { existing.remove(); } catch {}
    }
    docOverlayVisible = false;
    docOverlayTargetKey = '';
    if (dismiss) {
      const k = activeFilePath ? normKey(activeFilePath) : prevTargetKey;
      if (k) {
        docOverlayDismissedKey = k;
        stickyMdPreviewKeys.delete(k);
      }
      if (prevTargetKey) stickyMdPreviewKeys.delete(prevTargetKey);
      docOverlayManualForceKey = '';
    }
    if (!encodingOverlayVisible && !imageBoardOverlayVisible) {
      restoreNativeContentSiblings(getContentContainer(getRightPaneColumn()));
    }
  }

  function teardownImageBoardChatDragBridge() {
    if (typeof imageBoardChatDragCleanup === 'function') {
      const fn = imageBoardChatDragCleanup;
      imageBoardChatDragCleanup = null;
      try { fn(); } catch {}
    }
  }

  function installImageBoardChatDragBridge() {
    teardownImageBoardChatDragBridge();
    let dragState = null;
    let suppressNextClickUntil = 0;

    const removeGhost = () => {
      if (dragState?.ghostEl) {
        try { dragState.ghostEl.remove(); } catch {}
        dragState.ghostEl = null;
      }
    };

    const endDrag = (clearHover = true) => {
      removeGhost();
      dragState = null;
      if (clearHover) {
        try { imageBoardInstance?.externalDragHover?.(null); } catch {}
      }
    };

    const onDown = (ev) => {
      if (destroyed) return;
      if (ev.button !== 0 || ev.ctrlKey || ev.metaKey || ev.altKey || ev.shiftKey) return;
      if (ev.target?.closest?.(`#${IMAGE_BOARD_OVERLAY_ID}`)) return;
      const meta = extractLinkMetaFromTarget(ev.target);
      if (!meta || !meta.path) return;
      dragState = {
        meta,
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        active: false,
        ghostEl: null,
      };
    };

    const onMove = (ev) => {
      if (!dragState) return;
      if (destroyed) {
        endDrag(true);
        return;
      }
      const dist = Math.hypot(ev.clientX - dragState.startX, ev.clientY - dragState.startY);
      if (!dragState.active) {
        if (dist < 8) return;
        dragState.active = true;
        const ghost = markOwned(D.createElement('div'));
        ghost.className = 'aw-bd-chat-drag-pill';
        ghost.textContent = `拖入画板 · ${dragState.meta.title || baseName(dragState.meta.path)}`;
        getPortalRoot().appendChild(ghost);
        dragState.ghostEl = ghost;
      }
      if (dragState.ghostEl) {
        dragState.ghostEl.style.left = `${Math.round(ev.clientX + 14)}px`;
        dragState.ghostEl.style.top = `${Math.round(ev.clientY + 12)}px`;
      }
      try {
        imageBoardInstance?.externalDragHover?.(ev.clientX, ev.clientY, {
          count: 1,
          label: dragState.meta.title || baseName(dragState.meta.path),
        });
      } catch {}
    };

    const onUp = (ev) => {
      if (!dragState) return;
      const st = dragState;
      const wasActive = st.active;
      if (!wasActive) {
        endDrag(false);
        return;
      }
      const overStage = Boolean(imageBoardInstance?.isClientPointOverStage?.(ev.clientX, ev.clientY));
      const overButton=D.elementFromPoint?.(ev.clientX, ev.clientY)?.closest?.('[data-aw-role="image-board-btn"]');
      endDrag(!overStage);
      if(overButton){
        suppressNextClickUntil=Date.now()+350;ev.preventDefault();ev.stopPropagation();
        dropIntoBoardCentre(st.meta.path);
        return;
      }
      if (overStage && imageBoardInstance?.dropPathsAt) {
        suppressNextClickUntil = Date.now() + 350;
        ev.preventDefault();
        ev.stopPropagation();
        void imageBoardInstance.dropPathsAt([st.meta.path], ev.clientX, ev.clientY);
      }
    };

    const onClickSuppress = (ev) => {
      if (Date.now() <= suppressNextClickUntil) {
        suppressNextClickUntil = 0;
        if (!ev.target?.closest?.(`#${IMAGE_BOARD_OVERLAY_ID}`)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      }
    };

    const onKeyCancel = (ev) => {
      if (ev.key === 'Escape' && dragState) endDrag(true);
    };

    const onBlurCancel = () => {
      if (dragState) endDrag(true);
    };

    D.addEventListener('pointerdown', onDown, true);
    W.addEventListener('pointermove', onMove, true);
    W.addEventListener('pointerup', onUp, true);
    W.addEventListener('pointercancel', onBlurCancel, true);
    D.addEventListener('click', onClickSuppress, true);
    W.addEventListener('keydown', onKeyCancel, true);
    W.addEventListener('blur', onBlurCancel);

    imageBoardChatDragCleanup = () => {
      endDrag(true);
      D.removeEventListener('pointerdown', onDown, true);
      W.removeEventListener('pointermove', onMove, true);
      W.removeEventListener('pointerup', onUp, true);
      W.removeEventListener('pointercancel', onBlurCancel, true);
      D.removeEventListener('click', onClickSuppress, true);
      W.removeEventListener('keydown', onKeyCancel, true);
      W.removeEventListener('blur', onBlurCancel);
    };
  }

  function dropIntoBoardCentre(p) {
    if (!imageBoardOverlayVisible) openImageBoardOverlay({sourceType:'board'});
    const board=imageBoardInstance;
    if (board) void Promise.resolve(board.ready).then(()=>{
      if (board === imageBoardInstance) return board.dropPathsAt([p]);
    }).catch(()=>showToast('文件未放入画板'));
  }

  function closeImageBoardOverlay({ restoreSiblings = true } = {}) {
    imageBoardRenderSeq += 1;
    try { imageBoardInstance?.destroy?.(); } catch {}
    imageBoardInstance = null;
    const existing = D.getElementById(IMAGE_BOARD_OVERLAY_ID);
    const parent = existing?.parentElement || null;
    if (existing) {
      try { existing.remove(); } catch {}
    }
    imageBoardOverlayVisible = false;
    imageBoardOverlayTargetKey = '';
    if (activeImageBoardInfo) activeImageBoardInfo.data = null;
    if (restoreSiblings && !docOverlayVisible && !editorOverlayVisible && !encodingOverlayVisible) {
      restoreNativeContentSiblings(parent || getContentContainer(getRightPaneColumn()));
    }
  }

  function buildNativeRawMediaUrl(absPath) {
    if (!absPath || !mediaBaseUrlCache || !mediaTokenCache) return '';
    return `${mediaBaseUrlCache}/api/file/raw?token=${encodeURIComponent(mediaTokenCache)}&path=${encodeURIComponent(absPath)}`;
  }

  function nativeBoardDocOptions() {
    const media = (path,q) => callRpc('prepareMedia',{path,quality:q || settings.mediaPreviewQuality || 'balanced'},18000);
    return {
      getCurrentFilePath:()=>activeFilePath || '',
      onPrepareHtml:path=>callRpc('prepareHtmlPreview',{path}),
      onCaptureHtml:payload=>callRpc('captureHtmlViewport',payload,12000),
      onCardPreview:(path,opts)=>callRpc('getBoardCardPreview',{path,isDirectory:opts?.isDirectory === true},16000),
      onReadFile:path=>callRpc('readFile',{path}),
      onRenderDoc:path=>{
        const meta = W.AnchorWheelDocViewer?.classifyDocPathClient?.(path);
        return meta?.isVideo || meta?.isAudio ? media(path) : callRpc('renderDocument',{path,workspaceRoots:getCurrentWorkspaceRoots()},15000);
      },
      onSearchConversationFiles:query=>callRpc('searchConversationFiles',{query,onlyExisting:true,limit:40},12000),
      onLoadAnnotations:(path,mediaKind)=>callRpc('loadMediaAnnotations',{path,mediaKind}),
      onSaveAnnotations:payload=>callRpc('saveMediaAnnotations',payload),
      getWorkspaceRoots:getCurrentWorkspaceRoots,
      onRequestHiRes:path=>callRpc('renderSlidesHiRes',{path},18000),
      onResolveMdRef:p=>callRpc('resolveMdRef',{...p,workspaceRoots:getCurrentWorkspaceRoots()}),
      onSwitchMediaQuality:media,onPollVideoReady:(p,o)=>media(p,o?.quality),
      onReadMediaBlob:(path,mode)=>callRpc('readMediaBlob',{path,mode},18000),
      onFetchWaveform:(path,opts)=>callRpc('getMediaWaveform',{path,...opts},18000),
      onFetchVideoSprite:(path,opts)=>callRpc('getVideoSprite',{path,...opts},18000),
      onCaptureVideoFrame:p=>callRpc('captureVideoFrame',p,15000),
      onDetectCuts:p=>callRpc('detectVideoCuts',p,50000),
      onCancelCuts:path=>callRpc('cancelVideoCuts',{path}),
      onFetchCutStrip:p=>callRpc('getCutFrameStrip',p,25000),
      onToast:showToast,
    };
  }

  async function deliverHtmlNotes(text) {
    if (insertTextIntoHostChatComposer(text)) return {ok:true,mode:'composer'};
    const ok=await copyTextToClipboardUi(text,'已复制网页批注');
    return {ok,mode:ok ? 'clipboard' : 'failed'};
  }

  function openImageBoardOverlay({ sourcePath = '', sourceType = 'auto', initialData = null } = {}) {
    const targetPath = sourceType === 'board' ? sourcePath : sourcePath || activeFilePath;
    if ((!targetPath && sourceType !== 'board') || !W.AnchorWheelImageBoard?.mountImageBoard) return false;
    const col = getRightPaneColumn();
    const contentWrap = getContentContainer(col);
    if (!contentWrap) return false;

    if (editorOverlayVisible) closeEditorOverlay({ restoreSiblings: false });
    if (docOverlayVisible) closeDocOverlay({ dismiss: false });
    if (encodingOverlayVisible) {
      D.getElementById(OVERLAY_ID)?.remove();
      encodingOverlayVisible = false;
    }

    const { mountParent } = resolveDocMountLayout(contentWrap);
    if (!mountParent) return false;

    let host = D.getElementById(IMAGE_BOARD_OVERLAY_ID);
    if (!host || host.parentElement !== mountParent) {
      if (host) {
        try { host.remove(); } catch {}
      }
      host = markOwned(D.createElement('div'));
      host.id = IMAGE_BOARD_OVERLAY_ID;
      host.className = 'aw-doc-overlay-host aw-board-overlay-host';
      mountParent.appendChild(host);
    }
    applyThemeAttr(host, { isPanelHost: true });
    hideNativeContentSiblings(mountParent, new Set([IMAGE_BOARD_OVERLAY_ID]));
    imageBoardOverlayVisible = true;
    imageBoardOverlayTargetKey = normKey(targetPath);

    try { imageBoardInstance?.destroy?.(); } catch {}
    const mySeq = ++imageBoardRenderSeq;
    const cachedData =
      initialData ||
      (activeImageBoardInfo && activeImageBoardInfo.key === normKey(targetPath) ? activeImageBoardInfo.data : null);
    imageBoardInstance = W.AnchorWheelImageBoard.mountImageBoard(host, {
      ...nativeBoardDocOptions(),
      doc: D,
      sourcePath: targetPath,
      sourceType,
      initialData: cachedData && cachedData.ok ? cachedData : null,
      portalRoot: getPortalRoot(),
      themeHost: host,
      maxImportBytes: 5.5 * 1024 * 1024,
      buildRawUrl: buildNativeRawMediaUrl,
      getDisplayPath: (p) => computeDisplayRelativePath(p),
      onResolveBoard: async (params = {}) => {
        if (destroyed || imageBoardRenderSeq !== mySeq) return { ok: false, error: '已取消' };
        return callRpc(
          'getImageBoard',
          {
            path: params.path ?? targetPath,
            sourceType: params.sourceType || sourceType,
            workspaceRoots: getCurrentWorkspaceRoots(),
            includeSiblings: Boolean(params.includeSiblings), includeAllFiles:params.includeAllFiles === true,
          },
          10000
        );
      },
      onSaveLayout: (payload) => {
        if (activeImageBoardInfo) activeImageBoardInfo.data = null;
        return callRpc('saveImageBoardLayout', payload, 8000);
      },
      onResetLayout: (payload) => {
        if (activeImageBoardInfo) activeImageBoardInfo.data = null;
        return callRpc('resetImageBoardLayout', payload, 8000);
      },
      onResolveItem: (input,opts) => callRpc('resolveImageBoardItem', { input,asFolderCard:opts?.asFolderCard === true }, 10000),
      onImportDrop: (payload) => callRpc('importImageBoardDrop', payload, 15000),
      onFetchThumb: (p, width = 320) => callRpc('getImageBoardThumb', { path: p, width }, 12000),
      onSaveCapture: (payload) => callRpc('saveImageBoardCapture', payload, 15000),
      onSendToAi: async (promptText, info = {}) => {
        if (info.kind === 'html_annot') return deliverHtmlNotes(promptText);
        const cnt = Number(info.itemCount || info.count || 1);
        if (insertTextIntoHostChatComposer(promptText)) {
          showToast(`已将 ${cnt} 条画板批注与截图路径追加填入左侧对话输入框`);
          return { ok: true, mode: 'composer' };
        }
        const ok = await copyTextToClipboardUi(promptText, `已复制 ${cnt} 条画板批注说明，可直接粘贴给 AI`);
        return { ok, mode: ok ? 'clipboard' : 'failed' };
      },
      onOpenFile: (p) => {
        closeImageBoardOverlay({ restoreSiblings: true });
        openPathInNativeTab(p, { isDirectory: false });
        void refreshState();
      },
      onRevealPath: (p) => void revealPathInExplorer(p, { isDirectory: false }),
      onClose: () => {
        closeImageBoardOverlay({ restoreSiblings: true });
        renderStrip();
      },
      onNotify: (msg) => showToast(msg),
    });
    renderStrip();
    return true;
  }

  function probeActiveImageBoardAvailability(targetPath, isDir, wsRoots) {
    const key = normKey(targetPath);
    if (!targetPath || !key) {
      activeImageBoardInfo = null;
      return;
    }
    const isImg = !isDir && /\.(?:png|jpe?g|webp|gif|bmp|avif|ico|svg)$/i.test(targetPath);
    const isMd = !isDir && /\.(?:md|mdx|markdown)$/i.test(targetPath);
    if (!isDir && !isImg && !isMd) {
      activeImageBoardInfo = null;
      return;
    }
    if (activeImageBoardInfo && activeImageBoardInfo.key === key && activeImageBoardInfo.data) return;
    const sourceType = isDir ? 'directory' : isImg ? 'image' : 'markdown';
    if (isImg && (!activeImageBoardInfo || activeImageBoardInfo.key !== key)) {
      activeImageBoardInfo = { key, path: targetPath, sourceType: 'image', count: 1, data: null };
    }
    const seqNo = ++imageBoardProbeSeq;
    void callRpc('getImageBoard', { path: targetPath, sourceType, workspaceRoots: wsRoots || [] }, 6000)
      .then((res) => {
        if (destroyed || seqNo !== imageBoardProbeSeq || normKey(activeFilePath) !== key) return;
        const cnt = res?.ok && Array.isArray(res.items) ? res.items.length : isImg ? 1 : 0;
        activeImageBoardInfo = { key, path: targetPath, sourceType, count: cnt, data: res?.ok ? res : null };
        if (isImg || cnt >= 2) renderStrip();
      })
      .catch(() => {});
  }

  function teardownActiveFileOverlaysForSwitch() {
    try { overlayFindCtrl?.close?.(); } catch {}
    if (editorInstance?.isDirty?.()) void editorInstance.flushIfValid?.();
    closeEditorOverlay({ restoreSiblings: true });
    closeImageBoardOverlay({ restoreSiblings: true });
    const oldOv = D.getElementById(OVERLAY_ID);
    if (oldOv) void toggleEncodingRepairOverlay('');
    closeDocOverlay({ dismiss: false });
    docOverlayDismissedKey = '';
    docOverlayManualForceKey = '';
    lastRenderedDocKey = '';
    lastRenderedDocData = null;
    activeVideoCompatKey = '';
    activeVideoCompat = null;
    lastHostPreviewState = 'unknown';
    docProbeCount = 0;
    clearTimeout(docProbeTimer);
    docProbeTimer = null;
  }

  async function openDocOverlay({ force = false } = {}) {
    if (imageBoardOverlayVisible) {
      if (!force) return false;
      closeImageBoardOverlay({ restoreSiblings: true });
    }
    const meta = getActiveRichDocMeta();
    const col = getRightPaneColumn();
    const contentWrap = getContentContainer(col);
    if (!meta || !contentWrap || !W.AnchorWheelDocViewer) return false;

    const targetPath = activeFilePath;
    const targetKey = normKey(targetPath);
    if (!force && docOverlayDismissedKey === targetKey) return false;
    if (force) {
      docOverlayDismissedKey = '';
      docOverlayManualForceKey = targetKey;
      if (meta.optionalMarkdown && targetKey) {
        stickyMdPreviewKeys.add(targetKey);
      }
    }

    // Ensure encoding overlay isn't simultaneously active
    if (encodingOverlayVisible) {
      D.getElementById(OVERLAY_ID)?.remove();
      encodingOverlayVisible = false;
    }

    const mySeq = ++docRenderSeq;
    const { mountParent, hasNativeHeader } = resolveDocMountLayout(contentWrap);
    if (!mountParent) return false;

    let host = D.getElementById(DOC_OVERLAY_ID);
    if (!host || host.parentElement !== mountParent) {
      if (host) {
        try { host.remove(); } catch {}
      }
      host = markOwned(D.createElement('div'));
      host.id = DOC_OVERLAY_ID;
      host.className = 'aw-doc-overlay-host';
      mountParent.appendChild(host);
    }
    applyThemeAttr(host, { isPanelHost: true });
    hideNativeContentSiblings(mountParent, new Set([DOC_OVERLAY_ID]));
    docOverlayVisible = true;
    docOverlayTargetKey = targetKey;

    const hadPriorSameKey = lastRenderedDocKey === targetKey && Boolean(lastRenderedDocData);
    const mediaTarget = isMediaMeta(meta);
    const mdTarget = Boolean(meta.optionalMarkdown);
    const skipRestore = Boolean(pendingSkipScrollRestoreKey && pendingSkipScrollRestoreKey === targetKey);
    if (skipRestore) pendingSkipScrollRestoreKey = '';
    const initialSavedScrollTop = skipRestore ? 0 : getSavedFileScrollTop(targetKey);
    const cachedMdSnap = mdTarget ? mdSnapshotCache.get(targetKey) || null : null;

    const bindAndRestoreViewerScroll = (sc, restoreTop) => {
      try { docScrollListenerCleanup?.(); } catch {}
      docScrollListenerCleanup = null;
      if (!sc || mediaTarget) return;
      let userScrolled = false;
      let restoreTimer = null;
      let restoreRaf = 0;
      let ignoreProgrammaticUntil = 0;
      const onUserIntent = () => {
        userScrolled = true;
      };
      const onUserScroll = () => {
        if (destroyed || !docOverlayVisible || docOverlayTargetKey !== targetKey) return;
        const curTop = Math.max(0, Math.round(Number(sc.scrollTop || 0)));
        if (Date.now() > ignoreProgrammaticUntil || Math.abs(curTop - restoreTop) > 2) {
          userScrolled = true;
        }
        saveFileScrollTop(targetKey, curTop);
      };
      sc.addEventListener('wheel', onUserIntent, { passive: true });
      sc.addEventListener('pointerdown', onUserIntent, { passive: true });
      sc.addEventListener('scroll', onUserScroll, { passive: true });
      const applyScroll = () => {
        if (destroyed || userScrolled || !docOverlayVisible || docOverlayTargetKey !== targetKey || !sc.isConnected) return;
        ignoreProgrammaticUntil = Date.now() + 100;
        try {
          sc.scrollTop = restoreTop;
        } catch {}
      };
      if (restoreTop > 0) {
        applyScroll();
        if (typeof W.requestAnimationFrame === 'function') {
          restoreRaf = W.requestAnimationFrame(() => {
            restoreRaf = 0;
            applyScroll();
          });
        }
        restoreTimer = setTimeout(() => {
          restoreTimer = null;
          if (!userScrolled && Math.abs((sc.scrollTop || 0) - restoreTop) > 2) {
            applyScroll();
          }
        }, 65);
      }
      docScrollListenerCleanup = () => {
        if (restoreRaf && typeof W.cancelAnimationFrame === 'function') {
          try { W.cancelAnimationFrame(restoreRaf); } catch {}
          restoreRaf = 0;
        }
        if (restoreTimer) {
          clearTimeout(restoreTimer);
          restoreTimer = null;
        }
        try { sc.removeEventListener('wheel', onUserIntent); } catch {}
        try { sc.removeEventListener('pointerdown', onUserIntent); } catch {}
        try { sc.removeEventListener('scroll', onUserScroll); } catch {}
      };
    };

    const renderDocErrorCard = (friendlyErr) => {
      host.innerHTML = `
        <div class="aw-doc-loading-card">
          <div style="margin-bottom:10px;color:var(--aw-fg);font-weight:600">无法在侧边栏直接渲染此文件</div>
          <div style="margin-bottom:12px">${S?.esc ? S.esc(friendlyErr) : friendlyErr}</div>
          <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap">
            <button type="button" class="aw-primary-btn" id="aw-doc-err-retry">重试</button>
            <button type="button" class="aw-ghost-btn" id="aw-doc-err-ext">用系统软件打开</button>
            <button type="button" class="aw-ghost-btn" id="aw-doc-err-native">切回官方预览</button>
          </div>
        </div>
      `;
      host.querySelector('#aw-doc-err-retry')?.addEventListener('click', () => {
        void openDocOverlay({ force: true });
      });
      host.querySelector('#aw-doc-err-ext')?.addEventListener('click', () => {
        void callRpc('openExternal', { path: targetPath }).then((r) => {
          if (r?.ok) showToast('已调用系统默认应用打开');
          else showToast(`外部打开失败：${r?.error || '未知错误'}`);
        });
      });
      host.querySelector('#aw-doc-err-native')?.addEventListener('click', () => {
        closeDocOverlay({ dismiss: true });
        renderStrip();
      });
      renderStrip();
    };

    const mountViewerPayload = (docData, restoreTop) => {
      lastRenderedDocKey = targetKey;
      lastRenderedDocData = docData;
      try {
        const mdPreviewCtrl =
          mdTarget && S?.createPreviewController
            ? S.createPreviewController({
                document: D,
                mountRoot: getPortalRoot(),
                fetchPreview,
                getTheme,
                isEnabled: () => settings.hoverPreviewEnabled !== false,
                getDelayMs: () => settings.hoverPreviewDelayMs ?? 250,
                getAnimated: () => settings.videoPreviewAnimated !== false,
                isOwnerOpen: () => Boolean(docOverlayVisible && docOverlayTargetKey === targetKey),
              })
            : null;

        try { docScrollListenerCleanup?.(); } catch {}
        docScrollListenerCleanup = null;
        try { docViewerInstance?.destroy?.(); } catch {}
        docViewerInstance = W.AnchorWheelDocViewer.mountDocumentViewer(host, docData, {
          ...nativeBoardDocOptions(),
          paperMode: Boolean(settings.richDocPaperMode),
          limitPreviewWidth: Boolean(settings.sidebarPreviewLimitWidth),
          compactChrome: Boolean(hasNativeHeader),
          rawLabel: meta.optionalTable ? '源码视图' : '官方预览',
          portalRoot: getPortalRoot(),
          previewCtrl: mdPreviewCtrl,
          onResolveMdRef: mdTarget
            ? (payload) =>
                callRpc(
                  'resolveMdRef',
                  {
                    ...payload,
                    workspaceRoots: discoverWorkspaceRoots(discoverHostBridge().reduxStore),
                  },
                  6000
                )
            : null,
          onOpenLocalRef: mdTarget
            ? (refInfo, actOpts) =>
                void handleLinkActivation(
                  {
                    path: refInfo.resolvedPath,
                    title: refInfo.label || baseName(refInfo.resolvedPath),
                    lineStart: refInfo.lineStart || null,
                    isDirectory: Boolean(refInfo.isDirectory),
                  },
                  { background: Boolean(actOpts?.background) }
                )
            : null,
          onRevealPath: (p, rOpts) => void revealPathInExplorer(p, rOpts || {}),
          onSearchFileName: (name) => openFileFinderModal({ query: name, category: 'all' }),
          onStartDragLocalRef: mdTarget ? (payload) => { dragPayload = payload; } : null,
          getWorkspaceRoots: getCurrentWorkspaceRoots,
          onQuoteToComposer: async (quoteText) => {
            await quoteTextToHostComposer(quoteText, '已将引用追加填入对话输入框');
          },
          onContextMenuEntity: (ent, ev2) => {
            const keepPop = Boolean(ev2?.target?.closest?.('.aw-md-ref-popover, .aw-popover'));
            openUnifiedEntityMenu(ent, ev2.clientX, ev2.clientY, { keepPopover: keepPop });
          },
          getDisplayPath: (p) => computeDisplayRelativePath(p),
          getTabHotkey: () => settings.tabCustomHotkey || 'Tab',
          mediaAlwaysPlugin: (settings.mediaPreviewStrategy || 'auto_yield') === 'always_plugin',
          onToggleMediaAlwaysPlugin: mediaTarget
            ? (nextAlways) => {
                const nextStrat = nextAlways ? 'always_plugin' : 'auto_yield';
                settings = { ...settings, mediaPreviewStrategy: nextStrat };
                void callRpc('updateSettings', { settings: { mediaPreviewStrategy: nextStrat } });
                showToast(
                  nextAlways
                    ? '已设为以后打开音视频始终默认进入插件预览'
                    : '已切换为音视频官方优先模式'
                );
              }
            : null,
          onTogglePaperMode: (nextPaper) => {
            settings = { ...settings, richDocPaperMode: Boolean(nextPaper) };
            void callRpc('updateSettings', { settings: { richDocPaperMode: Boolean(nextPaper) } });
          },
          onRequestHiRes: (p) => callRpc('renderSlidesHiRes', { path: p || targetPath }, 32000),
          mediaPreviewQuality: settings.mediaPreviewQuality || 'balanced',
          onSwitchMediaQuality: mediaTarget
            ? (p, q) => callRpc(meta.isAudio ? 'prepareMedia' : 'prepareVideo', { path: p || targetPath, quality: q }, 15000)
            : null,
          onSaveDefaultMediaQuality: mediaTarget
            ? (q) => {
                settings = { ...settings, mediaPreviewQuality: q };
                void callRpc('updateSettings', { settings: { mediaPreviewQuality: q } });
                const lbl = q === 'fast' ? '极速流畅' : q === 'high' ? '原画高保真' : '均衡标准';
                showToast(`已将「${lbl}」设为全局默认音视频预览画质`);
              }
            : null,
          onPollVideoReady: mediaTarget
            ? (p, qOpts) =>
                callRpc(
                  meta.isAudio ? 'prepareMedia' : 'prepareVideo',
                  { path: p || targetPath, quality: qOpts?.quality || settings.mediaPreviewQuality || 'balanced' },
                  12000
                )
            : null,
          onReadMediaBlob: mediaTarget
            ? (p, mode) =>
                callRpc(
                  'readMediaBlob',
                  { path: p || targetPath, mode: mode || '', quality: settings.mediaPreviewQuality || 'balanced' },
                  15000
                )
            : null,
          onFetchWaveform: mediaTarget
            ? (p, qOpts) =>
                callRpc(
                  'getMediaWaveform',
                  { path: p || targetPath, quality: qOpts?.quality || settings.mediaPreviewQuality || 'balanced' },
                  25000
                )
            : null,
          onFetchVideoSprite: meta.isVideo
            ? (p, qOpts) =>
                callRpc(
                  'getVideoSprite',
                  { path: p || targetPath, quality: qOpts?.quality || settings.mediaPreviewQuality || 'balanced' },
                  25000
                )
            : null,
          onCaptureVideoFrame: meta.isVideo
            ? (payload) => callRpc('captureVideoFrame', payload, 15000)
            : null,
          onDetectCuts: meta.isVideo
            ? (payload) => callRpc('detectVideoCuts', payload, 50000)
            : null,
          onCancelCuts: meta.isVideo
            ? (p) => callRpc('cancelVideoCuts', { path: p || targetPath }, 6000)
            : null,
          onFetchCutStrip: meta.isVideo
            ? (payload) => callRpc('getCutFrameStrip', payload, 25000)
            : null,
          onOpenImageBoard: (p, st) => openImageBoardOverlay({ sourcePath: p || targetPath, sourceType: st || 'markdown' }),
          onLogMediaDiag: mediaTarget
            ? (payload) => callRpc('logMediaDiag', payload, 4000)
            : null,
          onLoadAnnotations: mediaTarget || docData.format === 'html'
            ? (p, kind) => callRpc('loadMediaAnnotations', { path: p || targetPath, mediaKind: kind || (meta.isAudio ? 'audio' : 'video') }, 8000)
            : null,
          onSaveAnnotations: mediaTarget || docData.format === 'html'
            ? (payload) => callRpc('saveMediaAnnotations', payload, 8000)
            : null,
          onListAnnotations: mediaTarget
            ? () => callRpc('listMediaAnnotations', { checkExists: true }, 8000)
            : null,
          onRelinkAnnotations: mediaTarget
            ? (payload) => callRpc('relinkMediaAnnotations', payload, 8000)
            : null,
          onDeleteAnnotations: mediaTarget
            ? (recordId) => callRpc('deleteMediaAnnotations', { recordId }, 8000)
            : null,
          onUpdateFullscreenPrefs: meta.isVideo
            ? (patch) => {
                settings = { ...settings, ...patch };
                void callRpc('updateSettings', { settings: patch });
              }
            : null,
          videoWheelZoomEnabled: settings.videoWheelZoomEnabled !== false,
          videoFullscreenControlMode: settings.videoFullscreenControlMode === 'side_strip' ? 'side_strip' : 'bottom_bar',
          videoFullscreenStripPinned: Boolean(settings.videoFullscreenStripPinned),
          videoFullscreenStripSide: resolveFsSideSetting(settings),
          videoFullscreenStripOffset: settings.videoFullscreenStripOffset ?? 0.5,
          videoFullscreenToolbarCollapsed: Boolean(settings.videoFullscreenToolbarCollapsed),
          videoFullscreenStripOpacity: settings.videoFullscreenStripOpacity ?? 0.92,
          videoFullscreenScrubState: settings.videoFullscreenScrubState || null,
          videoFullscreenAnnotPanelLayout: settings.videoFullscreenAnnotPanelLayout || null,
          mediaShortcutsEnabled: settings.mediaShortcutsEnabled !== false,
          mediaPlayPauseHotkey:
            settings.mediaPlayPauseHotkey !== undefined ? settings.mediaPlayPauseHotkey : 'Space',
          mediaAuxShortcutsEnabled: settings.mediaAuxShortcutsEnabled !== false,
          mediaSeekBackHotkey: settings.mediaSeekBackHotkey !== undefined ? settings.mediaSeekBackHotkey : 'ArrowLeft',
          mediaSeekFwdHotkey: settings.mediaSeekFwdHotkey !== undefined ? settings.mediaSeekFwdHotkey : 'ArrowRight',
          mediaSeekUnit: settings.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames',
          mediaSeekStepBase: settings.mediaSeekStepBase ?? 5,
          mediaSeekStepShift: settings.mediaSeekStepShift ?? 1,
          mediaSeekStepCtrl: settings.mediaSeekStepCtrl ?? 30,
          mediaSeekStepAlt: settings.mediaSeekStepAlt ?? 150,
          mediaFrameBackHotkey: settings.mediaFrameBackHotkey !== undefined ? settings.mediaFrameBackHotkey : 'Comma',
          mediaFrameFwdHotkey: settings.mediaFrameFwdHotkey !== undefined ? settings.mediaFrameFwdHotkey : 'Period',
          mediaFullscreenHotkey: settings.mediaFullscreenHotkey !== undefined ? settings.mediaFullscreenHotkey : '',
          mediaSpeedDownHotkey: settings.mediaSpeedDownHotkey !== undefined ? settings.mediaSpeedDownHotkey : '',
          mediaSpeedUpHotkey: settings.mediaSpeedUpHotkey !== undefined ? settings.mediaSpeedUpHotkey : '',
          mediaSpeedResetHotkey: settings.mediaSpeedResetHotkey !== undefined ? settings.mediaSpeedResetHotkey : '',
          onGetFfmpegStatus: (force = false) => callRpc('getFfmpegStatus', { force: Boolean(force) }, 6000),
          onDownloadFfmpeg: () => callRpc('downloadFfmpeg', {}, 15000),
          onCancelFfmpegDownload: () => callRpc('cancelFfmpegDownload', {}, 8000),
          onSendToAi: async (promptText, info = {}) => {
            if (info.kind === 'html_annot') return deliverHtmlNotes(promptText);
            const fc = Number(info.frameCount || info.frames?.length || 0);
            const stripLabel = fc > 0 ? `${fc} 帧` : '当前';
            if (insertTextIntoHostChatComposer(promptText)) {
              showToast(
                info.kind === 'cut_strip'
                  ? `已将${stripLabel}接缝对比图与时间码追加填入左侧对话输入框`
                  : info.kind === 'video_annot'
                  ? `已将 ${info.frameCount || 1} 帧批注截帧与坐标说明追加填入左侧对话输入框`
                  : info.kind === 'video_frame'
                  ? info.copiedImage
                    ? '已将高清截帧复制到剪贴板，并将引用追加填入左侧对话输入框'
                    : '已将截帧路径与帧号引用追加填入左侧对话输入框'
                  : '已将时间点引用追加填入左侧对话输入框'
              );
            } else {
              await copyTextToClipboardUi(
                promptText,
                info.kind === 'cut_strip'
                  ? `已复制${stripLabel}接缝对比说明，可直接粘贴给 AI`
                  : info.kind === 'video_annot'
                  ? `已复制 ${info.frameCount || 1} 帧批注说明，可直接粘贴给 AI`
                  : info.kind === 'video_frame'
                  ? '已复制截帧与时间引用，可直接粘贴给 AI'
                  : '已复制时间点引用，可直接粘贴给 AI'
              );
            }
          },
          onNotify: (msg) => showToast(msg),
          onOpenExternal: async (p) => {
            const extRes = await callRpc('openExternal', { path: p || targetPath });
            if (extRes?.ok) showToast('已调用系统默认应用打开');
            else showToast(`外部打开失败：${extRes?.error || '未知错误'}`);
          },
          onSwitchToRaw: () => {
            closeDocOverlay({ dismiss: true });
            renderStrip();
          },
        });
        bindAndRestoreViewerScroll(docViewerInstance?.getScrollEl?.(), restoreTop);
        renderStrip();
        return true;
      } catch (mountErr) {
        try {
          console.error('[anchor-wheel] mountDocumentViewer failed:', mountErr);
        } catch {}
        renderDocErrorCard(`视图挂载异常：${String(mountErr?.message || mountErr || '未知错误')}`);
        return false;
      }
    };

    // Instant zero-flash restore when returning to a previously opened Markdown Plugin Preview:
    // Paint cached Markdown at the exact saved scrollTop immediately, then silently verify disk freshness.
    let instantMdMounted = false;
    if (mdTarget && cachedMdSnap?.data) {
      instantMdMounted = mountViewerPayload(cachedMdSnap.data, initialSavedScrollTop);
    } else if (!hadPriorSameKey || mdTarget) {
      const loadingPrefix = meta.isAudio
        ? '正在加载音频插件预览'
        : meta.isVideo
        ? '正在准备视频插件预览'
        : mdTarget
        ? '正在加载 Markdown 插件预览'
        : '正在加载插件预览';
      host.innerHTML = `<div class="aw-doc-loading-card">${loadingPrefix} ${S?.esc ? S.esc(baseName(targetPath)) : baseName(targetPath)} ...</div>`;
    }
    const rpcAction = meta.isAudio ? 'prepareMedia' : meta.isVideo ? 'prepareVideo' : 'renderDocument';
    const mediaQualityPref = settings.mediaPreviewQuality || 'balanced';
    const rpcPayload = mdTarget
      ? { path: targetPath, workspaceRoots: discoverWorkspaceRoots(discoverHostBridge().reduxStore) }
      : mediaTarget
      ? { path: targetPath, quality: mediaQualityPref }
      : { path: targetPath };
    let res = await callRpc(rpcAction, rpcPayload, 18000);
    if (destroyed || mySeq !== docRenderSeq || normKey(activeFilePath) !== targetKey) {
      return false;
    }
    if (!res || (!res.ok && (res.offline || res.timeout))) {
      if (!instantMdMounted && (!hadPriorSameKey || mdTarget)) {
        const safeName = S?.esc ? S.esc(baseName(targetPath)) : baseName(targetPath);
        const retryHint = res?.offline
          ? `正在重新连接后台服务，自动重试 ${safeName} ...`
          : `后台服务响应较慢，正在自动重试 ${safeName} ...`;
        host.innerHTML = `<div class="aw-doc-loading-card">${retryHint}</div>`;
      }
      await new Promise((resolve) => setTimeout(resolve, res?.offline ? 350 : 120));
      if (destroyed || mySeq !== docRenderSeq || normKey(activeFilePath) !== targetKey) {
        return false;
      }
      res = await callRpc(rpcAction, rpcPayload, 22000);
      if (destroyed || mySeq !== docRenderSeq || normKey(activeFilePath) !== targetKey) {
        return false;
      }
    }

    if (!res || !res.ok) {
      // If cached Markdown is already mounted cleanly, keep it intact on transient background refresh errors
      if (instantMdMounted) return true;
      const rawErr = String(res?.error || '');
      const isTransientBackend = Boolean(res?.offline || res?.timeout);
      const friendlyErr = /Unknown action/i.test(rawErr)
        ? '插件后端刚完成本地更新，请在左侧插件管理面板将「锚点轮盘」关闭再开启一次即可启用新功能。'
        : isTransientBackend
        ? '插件后台服务暂时无响应或正在重连，请点击下方「重试」或切回官方预览。'
        : rawErr || '格式暂不支持或文件受加密保护';
      renderDocErrorCard(friendlyErr);
      return false;
    }

    if (mdTarget) {
      const freshRefSig = computeMdRefSignature(res.refMap);
      const unchanged = Boolean(
        instantMdMounted &&
          cachedMdSnap?.data &&
          cachedMdSnap.data.text === res.text &&
          cachedMdSnap.data.mtimeMs === res.mtimeMs &&
          cachedMdSnap.refSig === freshRefSig
      );
      rememberMdSnapshot(targetKey, res);
      if (unchanged) {
        lastRenderedDocKey = targetKey;
        lastRenderedDocData = res;
        return true;
      }
      if (instantMdMounted) {
        const liveSc = docViewerInstance?.getScrollEl?.();
        const preserveTop =
          liveSc && liveSc.isConnected ? Math.max(0, Math.round(Number(liveSc.scrollTop || 0))) : getSavedFileScrollTop(targetKey);
        return mountViewerPayload(res, preserveTop);
      }
    }

    return mountViewerPayload(res, initialSavedScrollTop);
  }

  function getHostCompatibilityDiag() {
    const { browserCtx, reduxStore, router } = discoverHostBridge();
    const col = getRightPaneColumn();
    return {
      hasRedux: Boolean(reduxStore),
      hasBrowserCtx: Boolean(browserCtx),
      hasRouter: Boolean(router),
      hasRightPane: Boolean(col),
      hasContentWrap: Boolean(getContentContainer(col)),
    };
  }

  function getEffectiveUpdateState() {
    const ignored = settings?.ignoredUpdateVersion || '';
    if (S?.computeUpdateStateClient) {
      return S.computeUpdateStateClient(latestUpdateInfo, ignored);
    }
    const avail = Boolean(latestUpdateInfo?.ok && latestUpdateInfo?.updateAvailable);
    const isIgnored = Boolean(avail && latestUpdateInfo?.isIgnored);
    return { updateAvailable: avail, ignoredVersion: ignored, isIgnored, shouldNotify: Boolean(avail && !isIgnored) };
  }

  function closeUpdatePushCard() {
    const existing = D.getElementById(UPDATE_PUSH_ID);
    if (existing) {
      try { existing.remove(); } catch {}
    }
  }

  async function ignoreUpdateVersionUi(version) {
    const cleanVer = String(version || '').trim().replace(/^v/i, '');
    settings = { ...settings, ignoredUpdateVersion: cleanVer };
    const res = await callRpc('ignoreUpdateVersion', { version: cleanVer }, 6000);
    if (res?.ok) {
      if (res.settings) settings = res.settings;
      if (res.updateInfo) latestUpdateInfo = res.updateInfo;
    } else if (latestUpdateInfo && latestUpdateInfo.ok) {
      latestUpdateInfo = {
        ...latestUpdateInfo,
        ...getEffectiveUpdateState(),
      };
    }
    if (cleanVer) {
      closeUpdatePushCard();
      showToast(`已忽略 v${cleanVer}，下个新版本发布时将再次提醒`);
    } else {
      showToast('已恢复新版本更新提醒');
    }
    renderStrip();
    syncUpdatePushCard();
    return { ok: true, settings, updateInfo: latestUpdateInfo };
  }

  function syncUpdatePushCard() {
    if (destroyed) return;
    const updState = getEffectiveUpdateState();
    const latestVer = String(latestUpdateInfo?.latestVersion || '');
    if (!updState.shouldNotify || !latestVer || latestVer === sessionDismissedUpdateVer || settingsModalInstance?.isOpen?.()) {
      closeUpdatePushCard();
      return;
    }
    const existing = D.getElementById(UPDATE_PUSH_ID);
    if (existing && existing.getAttribute('data-aw-ver') === latestVer) {
      applyThemeAttr(existing);
      return;
    }
    closeUpdatePushCard();

    const esc = (s) => (S?.esc ? S.esc(s) : String(s || ''));
    const curVer = latestUpdateInfo.currentVersion || bootMeta.version || '';
    const rawNotes = String(latestUpdateInfo.bodySnippet || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const summaryText = rawNotes || `当前 v${curVer} → 最新 v${latestVer}，可按需升级或跳过此版本。`;

    const card = markOwned(D.createElement('div'));
    card.id = UPDATE_PUSH_ID;
    card.className = 'aw-update-push-card';
    card.setAttribute('data-aw-ver', latestVer);
    applyThemeAttr(card);
    card.innerHTML = `
      <div class="aw-update-push-head">
        <div class="aw-update-push-title">
          <span class="aw-update-pill-dot"></span>
          <span>锚点轮盘发现新版本</span>
          <span class="aw-update-push-ver">v${esc(latestVer)}</span>
        </div>
        <button type="button" class="aw-tray-btn" data-aw-upd-act="later" title="稍后提醒">${S.ICONS.close}</button>
      </div>
      <div class="aw-update-push-body">${esc(summaryText)}</div>
      <div class="aw-update-push-actions">
        <button type="button" class="aw-ghost-btn" data-aw-upd-act="ignore">忽略此版本</button>
        <button type="button" class="aw-ghost-btn" data-aw-upd-act="view">查看详情</button>
        ${
          latestUpdateInfo?.canSelfUpdate === false
            ? `<button type="button" class="aw-primary-btn" data-aw-upd-act="view">前往更新</button>`
            : `<button type="button" class="aw-primary-btn" data-aw-upd-act="apply">一键更新</button>`
        }
      </div>
    `;
    card.addEventListener('click', (e) => e.stopPropagation());
    card.addEventListener('mousedown', (e) => e.stopPropagation());
    card.querySelectorAll('[data-aw-upd-act="later"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        sessionDismissedUpdateVer = latestVer;
        closeUpdatePushCard();
      });
    });
    card.querySelector('[data-aw-upd-act="ignore"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void ignoreUpdateVersionUi(latestVer);
    });
    card.querySelectorAll('[data-aw-upd-act="view"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        sessionDismissedUpdateVer = latestVer;
        closeUpdatePushCard();
        openSettingsModal({ initialTab: 'storage', focusUpdateSection: true });
      });
    });
    card.querySelector('[data-aw-upd-act="apply"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      sessionDismissedUpdateVer = latestVer;
      closeUpdatePushCard();
      openSettingsModal({ initialTab: 'storage', focusUpdateSection: true, autoApplyUpdate: true });
    });
    D.body.appendChild(card);
  }

  function closeConflictNoticeCard() {
    D.getElementById(CONFLICT_NOTICE_ID)?.remove();
  }

  function identifyForeignMenuSource(menuEl) {
    if (!menuEl) return { sourceId: 'unknown-plugin', sourceName: '其他已启用插件', kind: 'right_click_menu' };
    const cls = String(menuEl.className || '');
    if (
      menuEl.hasAttribute?.('data-ag-prism-ctx-menu') ||
      menuEl.hasAttribute?.('data-ag-cs-prism-box') ||
      /\bag-cs-ctx-menu\b|\bag-prism/i.test(cls)
    ) {
      return { sourceId: 'obsidian-prism', sourceName: 'Obsidian Prism', kind: 'right_click_menu' };
    }
    const idAttr = String(menuEl.id || '');
    if (idAttr && !/^radix-|^menu-/i.test(idAttr)) {
      return { sourceId: `runtime:${idAttr.slice(0, 32)}`, sourceName: '其他已启用插件', kind: 'right_click_menu' };
    }
    return { sourceId: 'runtime:other-plugin', sourceName: '其他已启用插件', kind: 'right_click_menu' };
  }

  function collectVisibleForeignMenus() {
    const out = [];
    const nodes = D.querySelectorAll('[role="menu"], [data-ag-prism-ctx-menu], .ag-cs-ctx-menu');
    for (const el of nodes) {
      if (!el || el.closest?.('[data-aw-owned="1"]')) continue;
      const r = el.getBoundingClientRect?.();
      if (r && r.width > 20 && r.height > 20) out.push(el);
    }
    return out;
  }

  function collectLiveRuntimeConflictItems() {
    const items = [];
    const ownRightClickOn =
      settings?.tabContextMenuEnabled !== false || settings?.rightPaneSelectionMenuEnabled !== false;
    try {
      const prismCtxState = W.__agPrismContextMenu?.getState?.() || W.__agPrismContextMenuBtw?.getState?.();
      if (ownRightClickOn && prismCtxState && prismCtxState.active) {
        items.push({
          id: 'obsidian-prism:right_click_menu',
          kind: 'right_click_menu',
          severity: 'confirmed',
          area: settings?.tabContextMenuEnabled !== false ? 'tabs' : 'preview',
          areas:
            settings?.tabContextMenuEnabled !== false && settings?.rightPaneSelectionMenuEnabled !== false
              ? ['tabs', 'preview', 'interaction']
              : settings?.tabContextMenuEnabled !== false
              ? ['tabs', 'interaction']
              : ['preview', 'interaction'],
          sourceId: 'obsidian-prism',
          sourceName: 'Obsidian Prism',
          sourceVersion: '',
          title:
            settings?.tabContextMenuEnabled !== false && settings?.rightPaneSelectionMenuEnabled !== false
              ? '右侧标签与正文右键菜单冲突'
              : settings?.tabContextMenuEnabled !== false
              ? '右侧标签右键菜单冲突'
              : '右侧正文右键菜单冲突',
          summary: 'Obsidian Prism 也在接管右侧标签和正文右键，点击时会先弹出它的菜单。',
          why: 'Obsidian Prism 将右键监听挂在最外层窗口并阻止事件继续传递，本插件在底层无法强行盖过，只能由其中一方关闭右键菜单接管。',
          switchName: '会话直触右键菜单 (/btw)',
          evidence: ['运行状态核实：当前窗口内 Obsidian Prism 右键菜单处于激活状态'],
          suggestions: [
            '保留 Obsidian Prism 的右键菜单（推荐退让）：点下方「停用本插件右键菜单」，由锚点轮盘让出右侧右键接管即可彻底消除冲突。',
            '保留锚点轮盘的右键菜单：底层无法绕过对方拦截，需到 Obsidian Prism 设置中关闭「会话直触右键菜单 (/btw)」，或停用对方插件。',
          ],
          quickAction: { kind: 'disable_own_ctx_menu', label: '停用本插件右键菜单' },
          detectedBy: 'runtime',
        });
      }
    } catch {}

    try {
      if (D.querySelector('[data-ag-vtabs-tab="1"]')) {
        items.push({
          id: 'obsidian-prism:vertical_tabs_layout',
          kind: 'vertical_tabs_layout',
          severity: 'confirmed',
          area: 'tabs',
          areas: ['tabs'],
          sourceId: 'obsidian-prism',
          sourceName: 'Obsidian Prism',
          sourceVersion: '',
          title: '右侧标签栏排布方式冲突',
          summary: '当前窗口检测到竖排标签栏正在运行，可能与本插件顶部伴生条及标签定位互相干扰。',
          why: '竖排标签栏改写了右侧原生标签栏的排布结构。',
          switchName: '竖排标签栏',
          evidence: ['运行状态核实：当前页面存在竖排标签栏节点'],
          suggestions: ['如出现顶部按钮错位，可在对方设置中关闭竖排标签栏，改用锚点轮盘的「竖向层级树」。'],
          quickAction: { label: '查看层级树设置', targetTab: 'modes' },
          detectedBy: 'runtime',
        });
      }
    } catch {}

    try {
      const col = getRightPaneColumn();
      const contentWrap = getContentContainer(col);
      if (contentWrap) {
        const cr = contentWrap.getBoundingClientRect();
        if (cr.width > 160 && cr.height > 160) {
          const foreignOverlays = Array.from(contentWrap.children).filter((child) => {
            if (!child || child.getAttribute?.('data-aw-owned') === '1') return false;
            const cs = W.getComputedStyle?.(child);
            if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
            if (cs.position !== 'absolute' && cs.position !== 'fixed') return false;
            const r = child.getBoundingClientRect();
            const isPrismOmni = /ag-prism|omni/i.test(`${child.id || ''} ${child.className || ''}`);
            return isPrismOmni && r.width >= cr.width * 0.72 && r.height >= cr.height * 0.72;
          });
          if (foreignOverlays.length) {
            items.push({
              id: 'obsidian-prism:preview_and_links',
              kind: 'preview_and_links',
              severity: 'confirmed',
              area: 'preview',
              areas: ['preview'],
              sourceId: 'obsidian-prism',
              sourceName: 'Obsidian Prism',
              sourceVersion: '',
              title: '右侧文档预览层发生重叠',
              summary: '当前右侧预览区域内已存在其他插件的全屏预览覆层，可能盖住锚点轮盘的文档预览或媒体工具条。',
              why: '两个插件同时在右侧内容区挂载了自己的预览覆层。',
              switchName: '',
              evidence: ['运行状态核实：右侧内容容器内检测到第三方全幅预览覆层'],
              suggestions: ['可在其中一个插件里按需关闭同类文档预览，保留更顺手的一套即可。'],
              quickAction: { label: '查看内容预览设置', targetTab: 'preview' },
              detectedBy: 'runtime',
            });
          }
        }
      }
    } catch {}

    try {
      const rootStyle = W.getComputedStyle?.(D.documentElement);
      const zoomVal = Number.parseFloat(rootStyle?.zoom || '1');
      if (Number.isFinite(zoomVal) && Math.abs(zoomVal - 1) > 0.05) {
        items.push({
          id: 'runtime:root_scale_override',
          kind: 'global_css_override',
          severity: 'notice',
          area: 'appearance',
          areas: ['appearance'],
          sourceId: 'runtime:host-style',
          sourceName: '全局缩放样式',
          sourceVersion: '',
          title: '页面根缩放比例被改动',
          summary: '检测到窗口根样式的缩放比例不是默认值，可能导致悬浮菜单或轮盘落点出现轻微偏移。',
          why: '有插件或自定义样式改写了 html 的 zoom 属性，会影响基于窗口坐标计算的弹出位置。',
          switchName: '',
          evidence: [`运行状态核实：当前页面根 zoom 为 ${zoomVal.toFixed(2)}`],
          suggestions: ['如发现轮盘或菜单偏离光标，建议改用软件自带缩放（Ctrl + / -）而非自定义样式缩放。'],
          quickAction: null,
          detectedBy: 'runtime',
        });
      }
    } catch {}

    try {
      const diag = getHostCompatibilityDiag();
      if (diag && (!diag.hasRedux || !diag.hasBrowserCtx)) {
        const missing = [!diag.hasRedux && '标签状态读取', !diag.hasBrowserCtx && '文件打开接口'].filter(Boolean);
        items.push({
          id: 'runtime:host_bridge_degraded',
          kind: 'host_bridge_degraded',
          severity: 'potential',
          area: 'appearance',
          areas: ['appearance', 'tabs'],
          sourceId: 'runtime:host-env',
          sourceName: 'Antigravity 页面接口',
          sourceVersion: '',
          title: '右侧栏部分页面接口未就绪',
          summary: `当前窗口未能读取到${missing.join('与')}，部分原生侧栏功能可能受限。`,
          why: '软件刚升级或有其他插件重写了页面容器结构时，可能出现界面接口短暂失联。',
          switchName: '',
          evidence: [`运行状态核实：缺失 ${missing.join('、')}`],
          suggestions: [
            '可先在 Antigravity 插件列表里重新开关一次锚点轮盘，或在「外观与高级」中检查更新。',
            '若升级后暂未适配，可直接使用官方侧边栏里的「锚点轮盘工作台」。',
          ],
          quickAction: { label: '检查插件更新', targetTab: 'storage' },
          detectedBy: 'runtime',
        });
      }
    } catch {}

    for (const rec of liveRuntimeInterceptions.values()) {
      if (rec.kind === 'right_click_menu' && !ownRightClickOn) continue;
      items.push({ ...rec });
    }
    return items;
  }

  function getMergedConflictReport() {
    const rtItems = collectLiveRuntimeConflictItems();
    const ignored = Array.isArray(settings?.ignoredConflictIds) ? settings.ignoredConflictIds : [];
    if (S?.mergeConflictReports) {
      return S.mergeConflictReports(latestBackendConflictReport, rtItems, ignored);
    }
    return {
      ok: true,
      scannedCount: Number(latestBackendConflictReport?.scannedCount || 0),
      hasRuntimeProbe: true,
      items: rtItems,
      ignoredConflictIds: ignored,
      summary: {
        totalActive: rtItems.length,
        actionableCount: rtItems.length,
        confirmedCount: rtItems.filter((x) => x.severity === 'confirmed').length,
        potentialCount: rtItems.filter((x) => x.severity === 'potential').length,
        noticeCount: rtItems.filter((x) => x.severity === 'notice').length,
        ignoredCount: 0,
        shouldExpandTab: rtItems.length > 0,
        highestSeverity: rtItems.length ? 'confirmed' : 'none',
        affectedAreas: [],
        activeItems: rtItems,
        ignoredItems: [],
      },
    };
  }

  function showConflictInterceptionNotice(item) {
    if (destroyed || !item || !item.id) return;
    const ignored = new Set(Array.isArray(settings?.ignoredConflictIds) ? settings.ignoredConflictIds : []);
    const muted = new Set(Array.isArray(settings?.mutedConflictToastIds) ? settings.mutedConflictToastIds : []);
    if (ignored.has(item.id) || muted.has(item.id) || notifiedConflictIdsThisSession.has(item.id)) return;
    if (settingsModalInstance?.isOpen?.()) return;
    notifiedConflictIdsThisSession.add(item.id);
    closeConflictNoticeCard();

    const esc = S?.esc || ((v) => String(v || ''));
    const card = markOwned(D.createElement('div'));
    card.id = CONFLICT_NOTICE_ID;
    card.className = 'aw-conflict-notice-card';
    applyThemeAttr(card);
    card.innerHTML = `
      <div class="aw-conflict-notice-spine" aria-hidden="true"></div>
      <div class="aw-conflict-notice-main">
        <div class="aw-conflict-notice-head">
          <strong class="aw-conflict-notice-title">刚才的右键菜单被其他插件拦住了</strong>
          <button type="button" class="aw-tray-btn aw-conflict-notice-close" data-aw-cfn-act="dismiss" title="关闭">${S.ICONS.close}</button>
        </div>
        <div class="aw-conflict-notice-body">来源可能是 ${esc(item.sourceName || '其他已启用插件')}，导致本插件的右键菜单未能弹出。</div>
        <div class="aw-conflict-notice-actions">
          <button type="button" class="aw-ghost-btn" data-aw-cfn-act="mute">不再提醒</button>
          <button type="button" class="aw-primary-btn" data-aw-cfn-act="detail">查看详情</button>
        </div>
      </div>
    `;
    card.addEventListener('click', (e) => e.stopPropagation());
    card.addEventListener('mousedown', (e) => e.stopPropagation());
    card.querySelector('[data-aw-cfn-act="dismiss"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeConflictNoticeCard();
    });
    card.querySelector('[data-aw-cfn-act="mute"]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      closeConflictNoticeCard();
      const res = await callRpc('ignoreConflict', { conflictId: item.id, ignored: true, muteToastOnly: true }, 5000);
      if (res?.ok && res.settings) settings = res.settings;
      if (res?.conflictReport) latestBackendConflictReport = res.conflictReport;
    });
    card.querySelector('[data-aw-cfn-act="detail"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeConflictNoticeCard();
      openSettingsModal({ initialTab: 'conflicts' });
    });
    D.body.appendChild(card);
  }

  function evaluatePendingRightClickProbe() {
    const probe = pendingRightClickProbe;
    pendingRightClickProbe = null;
    if (rightClickProbeTimer) {
      clearTimeout(rightClickProbeTimer);
      rightClickProbeTimer = null;
    }
    if (destroyed || !probe || probe.reachedAw) return;
    if (holdWheelActiveButton === 2 || wheelInstance?.isOpen?.() || bilateralInstance?.isOpen?.()) return;
    const nowMenus = collectVisibleForeignMenus();
    const newMenu = nowMenus.find((m) => !probe.existingMenus.has(m)) || nowMenus[0] || null;
    if (!newMenu) return;
    const src = identifyForeignMenuSource(newMenu);
    const id = `${src.sourceId}:right_click_menu`;
    const prev = liveRuntimeInterceptions.get(id);
    const record = {
      id,
      kind: 'right_click_menu',
      severity: 'confirmed',
      area: probe.kind === 'tab' ? 'tabs' : 'preview',
      areas: probe.kind === 'tab' ? ['tabs', 'interaction'] : ['preview', 'interaction'],
      sourceId: src.sourceId,
      sourceName: src.sourceName,
      sourceVersion: '',
      title: probe.kind === 'tab' ? '右侧标签右键菜单冲突' : '右侧正文右键菜单冲突',
      summary: `刚才在右侧${probe.kind === 'tab' ? '标签页' : '文档区'}点右键时，被 ${src.sourceName} 的菜单提前拦下。`,
      why: `${src.sourceName} 在更外层拦截了鼠标右键并阻止事件继续传递，本插件无法从底层强行覆盖，只能由其中一方关闭右键菜单接管。`,
      switchName: src.sourceId === 'obsidian-prism' ? '会话直触右键菜单 (/btw)' : '',
      evidence: [
        `刚才实测拦截：在右侧${probe.kind === 'tab' ? '标签页' : '文档区'}点右键后弹出了 ${src.sourceName} 的菜单`,
      ],
      suggestions: [
        `保留 ${src.sourceName} 的右键菜单（推荐退让）：点下方「停用本插件右键菜单」，由锚点轮盘让出右侧右键接管即可彻底消除冲突。`,
        src.sourceId === 'obsidian-prism'
          ? '保留锚点轮盘的右键菜单：底层无法绕过对方拦截，需到 Obsidian Prism 设置中关闭「会话直触右键菜单 (/btw)」，或停用对方插件。'
          : `保留锚点轮盘的右键菜单：底层无法绕过对方拦截，需到 ${src.sourceName} 设置中关闭自定义右键菜单，或停用对方插件。`,
      ],
      quickAction: { kind: 'disable_own_ctx_menu', label: '停用本插件右键菜单' },
      detectedBy: 'runtime',
      liveCaught: true,
      liveCaughtAt: Date.now(),
      liveCaughtCount: (prev?.liveCaughtCount || 0) + 1,
    };
    liveRuntimeInterceptions.set(id, record);
    renderStrip();
    const merged = getMergedConflictReport();
    settingsModalInstance?.updateConflictReport?.(merged);
    showConflictInterceptionNotice(record);
  }

  function armRightClickInterceptionProbe(ev) {
    if (destroyed || !ev || ev.button !== 2) return;
    if (ev.shiftKey || ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (ev.target?.closest?.('[data-aw-owned="1"]')) return;
    const isTab = settings?.tabContextMenuEnabled !== false && Boolean(extractNativeTabTargetFromEvent(ev.target));
    const isRightBody = !isTab && isInsideRightContent(ev.target) && settings?.rightPaneSelectionMenuEnabled !== false;
    if (!isTab && !isRightBody) return;
    clearTimeout(rightClickProbeTimer);
    pendingRightClickProbe = {
      kind: isTab ? 'tab' : 'content',
      startedAt: Date.now(),
      reachedAw: false,
      existingMenus: new Set(collectVisibleForeignMenus()),
    };
    const onRightUp = (upEv) => {
      if (upEv && upEv.button !== 2) return;
      D.removeEventListener('mouseup', onRightUp, true);
      if (!pendingRightClickProbe || pendingRightClickProbe.reachedAw) return;
      clearTimeout(rightClickProbeTimer);
      rightClickProbeTimer = setTimeout(evaluatePendingRightClickProbe, 120);
    };
    D.addEventListener('mouseup', onRightUp, true);
    rightClickProbeTimer = setTimeout(() => {
      D.removeEventListener('mouseup', onRightUp, true);
      evaluatePendingRightClickProbe();
    }, 360);
  }

  function markRightClickReachedAw() {
    if (pendingRightClickProbe) {
      pendingRightClickProbe.reachedAw = true;
    }
    if (rightClickProbeTimer) {
      clearTimeout(rightClickProbeTimer);
      rightClickProbeTimer = null;
    }
  }

  async function openConversationById(cid) {
    const cleanId = String(cid || '').trim();
    if (!cleanId) return false;
    const { router } = discoverHostBridge();
    if (router && typeof router.navigate === 'function') {
      try {
        await router.navigate({ to: `/c/${cleanId}` });
        showToast('已切换到目标对话');
        return true;
      } catch {}
      try {
        await router.navigate({ to: '/c/$cascadeId', params: { cascadeId: cleanId } });
        showToast('已切换到目标对话');
        return true;
      } catch {}
    }
    await copyTextToClipboardUi(cleanId, `未能直接跳转对话，已复制对话 ID：${cleanId}`);
    return false;
  }

  function openFileFinderModal(opts = {}) {
    closePopover();
    closeAllNavigators();
    closeUpdatePushCard();
    settingsModalInstance?.close?.();
    ensureSharedInstances();
    if (!fileFinderModalInstance) {
      showToast('全局文件检索模块未加载，请在左侧插件面板重新开关一次 AnchorWheel');
      return;
    }
    fileFinderModalInstance.open({
      theme: settings?.theme || 'auto',
      ...(opts || {}),
    });
  }

  function openSettingsModal(opts = {}) {
    closePopover();
    closeAllNavigators();
    closeUpdatePushCard();
    closeConflictNoticeCard();
    fileFinderModalInstance?.close?.();
    ensureSharedInstances();
    if (!settingsModalInstance) return;
    settingsModalInstance.open({
      settings,
      evicted: session?.recentlyEvicted || [],
      versionInfo: {
        version: bootMeta.version || '',
        repoUrl: bootMeta.repoUrl,
        releasesUrl: bootMeta.releasesUrl,
      },
      compatInfo: bootMeta.compatibility,
      hostDiag: getHostCompatibilityDiag(),
      updateInfo: latestUpdateInfo,
      ffmpegStatus: latestFfmpegStatus,
      conflictReport: getMergedConflictReport(),
      initialTab: opts.initialTab || 'modes',
      focusUpdateSection: Boolean(opts.focusUpdateSection),
      autoApplyUpdate: Boolean(opts.autoApplyUpdate),
      onGetFfmpegStatus: async (force = false) => {
        const res = await callRpc('getFfmpegStatus', { force: Boolean(force) }, 6000);
        if (res?.ok) latestFfmpegStatus = res;
        return res;
      },
      onDownloadFfmpeg: async () => {
        const res = await callRpc('downloadFfmpeg', {}, 15000);
        if (res?.ok) latestFfmpegStatus = res;
        return res;
      },
      onCancelFfmpegDownload: async () => {
        const res = await callRpc('cancelFfmpegDownload', {}, 8000);
        if (res?.ok) latestFfmpegStatus = res;
        return res;
      },
      onRemoveFfmpeg: async () => {
        const res = await callRpc('removeFfmpeg', {}, 10000);
        if (res?.ok) latestFfmpegStatus = res;
        return res;
      },
      onCheckUpdate: async (force = true) => {
        const res = await callRpc('checkUpdate', { force: Boolean(force) }, 10000);
        if (res && (res.ok || res.error)) {
          latestUpdateInfo = res;
          renderStrip();
          syncUpdatePushCard();
        }
        return res;
      },
      onIgnoreUpdate: (ver) => ignoreUpdateVersionUi(ver),
      onApplyUpdate: async (payload = {}) => {
        const res = await callRpc('applyUpdate', { confirm: payload.confirm !== false, force: Boolean(payload.force) }, 150000);
        if (res?.updateInfo) {
          latestUpdateInfo = res.updateInfo;
          renderStrip();
          syncUpdatePushCard();
        }
        return res;
      },
      onGetUpdateApplyStatus: () => callRpc('getUpdateApplyStatus', {}, 6000),
      onReloadFrontend: () => callRpc('reloadFrontend', {}, 4000),
      onOpenFileFinder: () => openFileFinderModal(),
      onListAnnotations: () => callRpc('listMediaAnnotations', { checkExists: true }, 8000),
      onPruneMissingAnnotations: () => callRpc('pruneMissingMediaAnnotations', {}, 8000),
      onScanConflicts: async (force = false) => {
        const res = await callRpc('getConflicts', { force: Boolean(force) }, 10000);
        if (res && res.ok !== false) {
          latestBackendConflictReport = res;
          renderStrip();
        }
        return getMergedConflictReport();
      },
      onIgnoreConflict: async (payload = {}) => {
        const rpcPayload = {
          conflictId: String(payload.conflictId || payload.id || '').trim(),
          ignored: payload.ignored,
          muteToastOnly: payload.muteToastOnly,
          restoreAll: payload.restoreAll,
        };
        const res = await callRpc('ignoreConflict', rpcPayload, 6000);
        if (res?.ok && res.settings) {
          settings = res.settings;
        }
        if (res?.conflictReport) {
          latestBackendConflictReport = res.conflictReport;
        }
        renderStrip();
        return {
          ok: Boolean(res?.ok),
          settings,
          conflictReport: getMergedConflictReport(),
        };
      },
      onDisableOwnRightClick: async () => {
        const nextSettings = {
          ...settings,
          tabContextMenuEnabled: false,
          rightPaneSelectionMenuEnabled: false,
        };
        const res = await callRpc('updateSettings', { settings: nextSettings }, 6000);
        if (res?.ok && res.settings) settings = res.settings;
        else settings = nextSettings;
        liveRuntimeInterceptions.clear();
        closeConflictNoticeCard();
        const cr = await callRpc('getConflicts', { force: true }, 8000);
        if (cr && cr.ok !== false) latestBackendConflictReport = cr;
        renderStrip();
        showToast('已停用本插件的右键菜单接管（可随时在设置中重新开启）');
        return { ok: true, settings, conflictReport: getMergedConflictReport() };
      },
      onSave: async (next) => {
        const res = await callRpc('updateSettings', { settings: next });
        if (res.ok && res.settings) {
          settings = {
            ...res.settings,
            wheelSoundwaveByTheme: res.settings.wheelSoundwaveByTheme || next.wheelSoundwaveByTheme,
            wheelMotionLevelByTheme: res.settings.wheelMotionLevelByTheme || next.wheelMotionLevelByTheme,
            wheelDynamicEffect: res.settings.wheelDynamicEffect || next.wheelDynamicEffect,
            wheelMotionLevel: res.settings.wheelMotionLevel || next.wheelMotionLevel,
          };
        } else {
          settings = { ...settings, ...next };
        }
        navScopeOverride = '';
        applyThemeToNativeNodes();
        const mCtrl = docViewerInstance?.getMediaController?.();
        mCtrl?.setVideoWheelZoomEnabled?.(settings.videoWheelZoomEnabled !== false);
        mCtrl?.setFullscreenConfig?.({
          videoFullscreenControlMode: settings.videoFullscreenControlMode,
          videoFullscreenStripPinned: settings.videoFullscreenStripPinned,
          videoFullscreenStripSide: resolveFsSideSetting(settings),
          videoFullscreenStripOffset: settings.videoFullscreenStripOffset,
          videoFullscreenToolbarCollapsed: settings.videoFullscreenToolbarCollapsed,
          videoFullscreenStripOpacity: settings.videoFullscreenStripOpacity,
          videoFullscreenScrubState: settings.videoFullscreenScrubState,
          videoFullscreenAnnotPanelLayout: settings.videoFullscreenAnnotPanelLayout,
        });
        mCtrl?.setMediaShortcutConfig?.({
          mediaShortcutsEnabled: settings.mediaShortcutsEnabled !== false,
          mediaPlayPauseHotkey:
            settings.mediaPlayPauseHotkey !== undefined ? settings.mediaPlayPauseHotkey : 'Space',
          mediaAuxShortcutsEnabled: settings.mediaAuxShortcutsEnabled !== false,
          mediaSeekBackHotkey: settings.mediaSeekBackHotkey,
          mediaSeekFwdHotkey: settings.mediaSeekFwdHotkey,
          mediaSeekUnit: settings.mediaSeekUnit,
          mediaSeekStepBase: settings.mediaSeekStepBase,
          mediaSeekStepShift: settings.mediaSeekStepShift,
          mediaSeekStepCtrl: settings.mediaSeekStepCtrl,
          mediaSeekStepAlt: settings.mediaSeekStepAlt,
          mediaFrameBackHotkey: settings.mediaFrameBackHotkey,
          mediaFrameFwdHotkey: settings.mediaFrameFwdHotkey,
          mediaFullscreenHotkey: settings.mediaFullscreenHotkey,
          mediaSpeedDownHotkey: settings.mediaSpeedDownHotkey,
          mediaSpeedUpHotkey: settings.mediaSpeedUpHotkey,
          mediaSpeedResetHotkey: settings.mediaSpeedResetHotkey,
        });
        applyNonDestructiveTabFolding();
        const activeMetaNow = getActiveRichDocMeta();
        const manuallyForcedNow = Boolean(activeFilePath && docOverlayManualForceKey === normKey(activeFilePath));
        if (
          docOverlayVisible &&
          activeMetaNow &&
          (!isPreviewEnabledForMeta(activeMetaNow) ||
            (!manuallyForcedNow && getPreviewStrategyForMeta(activeMetaNow) === 'manual_only'))
        ) {
          closeDocOverlay({ dismiss: false });
        } else if (docOverlayVisible && docViewerInstance?.setPaperMode) {
          docViewerInstance.setPaperMode(Boolean(settings.richDocPaperMode));
          docViewerInstance.setLimitPreviewWidth?.(Boolean(settings.sidebarPreviewLimitWidth));
          const contentWrap = getContentContainer(getRightPaneColumn());
          const hostState = inspectHostFileViewState(contentWrap);
          const meta = activeMetaNow;
          if (!manuallyForcedNow && meta && getPreviewStrategyForMeta(meta) === 'auto_yield' && hostState === 'native_rich' && !meta?.preferWhenRawCode) {
            closeDocOverlay({ dismiss: false });
          }
        } else if (!docOverlayVisible && activeMetaNow && isPreviewEnabledForMeta(activeMetaNow)) {
          const meta = activeMetaNow;
          const contentWrap = getContentContainer(getRightPaneColumn());
          const hostState = inspectHostFileViewState(contentWrap);
          const curCompat = activeVideoCompatKey === normKey(activeFilePath) ? activeVideoCompat : null;
          if (shouldAutoOpenDocOverlay(meta, hostState, curCompat) && docOverlayDismissedKey !== normKey(activeFilePath)) {
            void openDocOverlay({ force: false });
          }
        }
        promotePreviewTabsInPane();
        cachedNavContext = await fetchNavContext();
        renderStrip();
        showToast('锚点轮盘设置已生效');
      },
      onRestoreEvicted: async (p, gid) => {
        const res = await callRpc('sessionOp', { op: 'restoreEvicted', groupId: gid, path: p });
        if (res.ok && res.session) session = res.session;
        openPathInNativeTab(p);
        await refreshState();
      },
    });
  }

  function computeStripTier(width) {
    const w = Number(width) || 0;
    if (w <= 0 || w >= 480) return 'full';
    if (w >= 390) return 'compact';
    return 'narrow';
  }

  function ensureStripResizeObserver(strip) {
    if (!strip || typeof W.ResizeObserver !== 'function') return;
    if (stripResizeObserver && stripResizeObservedEl === strip) return;
    try { stripResizeObserver?.disconnect?.(); } catch {}
    stripResizeObservedEl = strip;
    stripResizeObserver = new W.ResizeObserver((entries) => {
      if (destroyed || !strip.isConnected) return;
      const w = entries?.[0]?.contentRect?.width || strip.getBoundingClientRect?.().width || 0;
      const nextTier = computeStripTier(w);
      if (nextTier !== lastStripTier) {
        if (stripResizeRaf && typeof W.cancelAnimationFrame === 'function') {
          try { W.cancelAnimationFrame(stripResizeRaf); } catch {}
          stripResizeRaf = 0;
        }
        const schedule = typeof W.requestAnimationFrame === 'function' ? W.requestAnimationFrame : (fn) => setTimeout(fn, 16);
        stripResizeRaf = schedule(() => {
          stripResizeRaf = 0;
          if (!destroyed && strip.isConnected) renderStrip();
        });
      }
    });
    try { stripResizeObserver.observe(strip); } catch {}
  }

  function renderStrip() {
    const col = getRightPaneColumn();
    if (!col) return;
    let contentEl = getContentContainer(col);
    const emptyHost = col.querySelector(':scope > [data-aw-empty-host]');
    if (!contentEl) {
      // A visible sidebar can have a tab bar but no document yet. Do not invent a native tab.
      contentEl=markOwned(D.createElement('div'));contentEl.setAttribute('data-aw-empty-host','');
      contentEl.style.cssText='flex:1 1 auto;min-height:0;position:relative';
      col.appendChild(contentEl);
    } else if (emptyHost && emptyHost !== contentEl && !emptyHost.querySelector('#'+IMAGE_BOARD_OVERLAY_ID)) {
      emptyHost.remove();
    }

    let strip = D.getElementById(STRIP_ID);
    if (!strip || !strip.isConnected) {
      strip = markOwned(D.createElement('div'));
      strip.id = STRIP_ID;
      strip.className = 'aw-native-strip';
      col.insertBefore(strip, contentEl);
    }
    applyThemeAttr(strip);

    const measuredW = strip.getBoundingClientRect?.().width || col.getBoundingClientRect?.().width || 0;
    const stripTier = computeStripTier(measuredW);
    const isNarrow = stripTier === 'narrow';
    lastStripTier = stripTier;
    strip.setAttribute('data-aw-strip-tier', stripTier);
    ensureStripResizeObserver(strip);

    const hist = getEffectiveHistory();
    const canBack = hist.index > 0;
    const canFwd = hist.index >= 0 && hist.index < hist.entries.length - 1;
    const activeGrp = getActiveGroup();
    const roleInfo = findGroupRole(activeFilePath);
    const backCount = activeFileLinks.backlinks?.length || 0;
    const outCount = activeFileLinks.outlinks?.length || 0;
    const activeRichMeta = getActiveRichDocMeta();
    const canEditActive = Boolean(
      activeFilePath &&
      !activeIsDirectory &&
      W.AnchorWheelEditor?.isEditableTextPath?.(activeFilePath) &&
      !activeRichMeta?.isBinaryDoc
    );
    const domHasMojibake = (() => {
      if (!contentEl || activeIsDirectory || docOverlayVisible || activeRichMeta?.isBinaryDoc) return false;
      return (contentEl.textContent || '').slice(0, 2000).includes('\uFFFD');
    })();
    const showEncodingBtn = Boolean(
      activeFilePath &&
      !activeIsDirectory &&
      !activeRichMeta?.isBinaryDoc &&
      (activeEncodingInfo?.isNonUtf8 || activeEncodingInfo?.mojibakeHint || domHasMojibake || encodingOverlayVisible)
    );
    const showDocPreviewBtn = Boolean(activeRichMeta && !docOverlayVisible);
    const activeIsSingleImage = Boolean(
      activeFilePath && !activeIsDirectory && /\.(?:png|jpe?g|webp|gif|bmp|avif|ico|svg)$/i.test(activeFilePath)
    );
    const activeBoardCount =
      activeImageBoardInfo && activeImageBoardInfo.key === normKey(activeFilePath)
        ? Number(activeImageBoardInfo.count || (activeIsSingleImage ? 1 : 0))
        : activeIsSingleImage
        ? 1
        : 0;
    const showImageBoardBtn = Boolean(W.AnchorWheelImageBoard);
    const contextualBoard = activeIsSingleImage || ((activeIsDirectory || /\.(?:md|mdx|markdown)$/i.test(activeFilePath || '')) && activeBoardCount >= 2);
    const boardFullLabel = activeIsSingleImage ? '图片画板' : '画板';
    const openFromStrip = () => {
      if (imageBoardOverlayVisible) return true;
      return openImageBoardOverlay(contextualBoard ? {
        sourcePath:activeFilePath, sourceType:activeIsSingleImage ? 'image' : activeIsDirectory ? 'directory' : 'markdown',
        initialData:activeImageBoardInfo?.key === normKey(activeFilePath) ? activeImageBoardInfo.data : null,
      } : {sourceType:'board',sourcePath:''});
    };
    const updState = getEffectiveUpdateState();
    const hasUpdateNotice = Boolean(updState.shouldNotify && latestUpdateInfo?.latestVersion);
    const expLabels = getSystemExplorerLabels({ preferEnglish: false });

    const editIco =
      W.AnchorWheelEditor?.EDITOR_ICONS?.edit ||
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    const searchIco =
      S?.ICONS?.search ||
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
    const linkIco =
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
    const previewIco =
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    const moreIco =
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
    const warnIco =
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

    const runPinAnchor = async () => {
      const res = await callRpc('sessionOp', {
        op: 'pinAnchor',
        path: activeFilePath,
        title: baseName(activeFilePath),
        isDirectory: activeIsDirectory,
      });
      if (res.ok && res.session) session = res.session;
      applyNonDestructiveTabFolding();
      renderStrip();
    };
    const runUnpinAnchor = async () => {
      if (!roleInfo?.group?.id) return;
      const res = await callRpc('sessionOp', { op: 'unpinGroup', groupId: roleInfo.group.id });
      if (res.ok && res.session) session = res.session;
      applyNonDestructiveTabFolding();
      renderStrip();
    };
    const runToggleEdit = () => {
      if (editorOverlayVisible) {
        const exitBtn = D.querySelector(`#${EDITOR_OVERLAY_ID} #aw-ed-exit`);
        if (exitBtn) exitBtn.click();
        else {
          closeEditorOverlay({ restoreSiblings: true });
          renderStrip();
        }
      } else {
        void openEditorOverlay();
      }
    };

    const docPillLabel = activeRichMeta
      ? activeRichMeta.isAudio || activeRichMeta.isVideo
        ? '插件预览'
        : activeRichMeta.pillLabel || (activeRichMeta.optionalTable ? '表格预览' : `${activeRichMeta.badge} 预览`)
      : '';
    const encPillLabel = encodingOverlayVisible
      ? '恢复原生'
      : isNarrow
      ? '修复乱码'
      : `修复乱码 (${String(activeEncodingInfo?.encoding || 'GBK').toUpperCase()})`;
    const linksLabel = activeIsDirectory
      ? (() => {
          const dirCount = cachedNavContext?.current?.children?.length || 0;
          return backCount > 0 ? `被 ${backCount} 引用 · ${dirCount} 文件` : `目录 ${dirCount} 文件`;
        })()
      : backCount > 0
      ? `被 ${backCount} 引用`
      : `链接 ${outCount}`;

    const buildEditButton = () => {
      const editBtn = markOwned(D.createElement('button'));
      editBtn.className = 'aw-status-pill';
      editBtn.setAttribute('data-aw-role', 'edit-btn');
      if (editorOverlayVisible) editBtn.setAttribute('data-has-links', '1');
      editBtn.innerHTML = editorOverlayVisible
        ? `${editIco}<span>正在编辑</span>`
        : `${editIco}<span class="aw-strip-compact-hide">编辑</span>`;
      editBtn.title = editorOverlayVisible
        ? '退出侧边栏编辑并返回官方默认页面'
        : '在侧边栏直接编辑此文档（自动保存并记录差异供 AI 查看）';
      editBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        runToggleEdit();
      });
      return editBtn;
    };

    const buildDocPreviewButton = () => {
      const docBtn = markOwned(D.createElement('button'));
      docBtn.className = 'aw-status-pill';
      docBtn.setAttribute('data-aw-role', 'doc-preview-btn');
      const isMediaBtn = isMediaMeta(activeRichMeta);
      if (
        isMediaBtn ||
        (!activeRichMeta.optionalMarkdown &&
          lastHostPreviewState !== 'native_rich' &&
          lastHostPreviewState !== 'companion_mounted')
      ) {
        docBtn.setAttribute('data-has-links', '1');
      }
      docBtn.textContent = docPillLabel;
      docBtn.title = activeRichMeta.isAudio
        ? '切换至音频插件预览（支持滚轮缩放、A-B 循环、200% 增益与批注发给 AI）'
        : activeRichMeta.isVideo
        ? '切换至视频插件预览（支持逐帧步进、同步音轨波形、全屏与画面圈选批注）'
        : activeRichMeta.optionalMarkdown
        ? '切换至 Markdown 插件预览（支持直接点击文中所有本地真实文件/文件夹，并精准诊断无法打开的原因）'
        : activeRichMeta.optionalTable
        ? `以结构化表格方式查看此 ${activeRichMeta.badge} 文件`
        : lastHostPreviewState === 'native_rich'
        ? `官方预览已显示；点击可切换至锚点轮盘 ${activeRichMeta.badge} 插件预览`
        : `在右侧栏直接打开此 ${activeRichMeta.badge} 插件预览`;
      docBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void openDocOverlay({ force: true });
      });
      return docBtn;
    };

    const buildEncodingButton = () => {
      const encBtn = markOwned(D.createElement('button'));
      encBtn.className = 'aw-status-pill';
      encBtn.setAttribute('data-aw-role', 'encoding-btn');
      encBtn.setAttribute('data-warn', '1');
      encBtn.textContent = encPillLabel;
      encBtn.addEventListener('click', () => void toggleEncodingRepairOverlay(''));
      return encBtn;
    };

    const boardIco =
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></svg>';
    const buildImageBoardButton = () => {
      const boardBtn = markOwned(D.createElement('button'));
      boardBtn.className = 'aw-status-pill';
      boardBtn.setAttribute('data-aw-role', 'image-board-btn');
      boardBtn.setAttribute('data-has-links', '1');
      boardBtn.innerHTML = isNarrow
        ? `${boardIco}<span>画板</span>`
        : `${boardIco}<span>${boardFullLabel}</span>`;
      boardBtn.title = '打开文件画板，也可把对话里的文件拖到这里';
      boardBtn.addEventListener('click', e => {e.stopPropagation();openFromStrip();});
      return boardBtn;
    };

    strip.innerHTML = '';

    const navTray = markOwned(D.createElement('div'));
    navTray.className = 'aw-tray';
    const bBack = markOwned(D.createElement('button'));
    bBack.className = 'aw-tray-btn';
    bBack.disabled = !canBack;
    bBack.title = '回到上一页 (Alt+← / 鼠标侧键)';
    bBack.innerHTML = '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><polyline points="15 18 9 12 15 6"/></svg>';
    bBack.addEventListener('click', () => void stepHistory('back'));

    const bFwd = markOwned(D.createElement('button'));
    bFwd.className = 'aw-tray-btn';
    bFwd.disabled = !canFwd;
    bFwd.title = '前进 (Alt+→)';
    bFwd.innerHTML = '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><polyline points="9 18 15 12 9 6"/></svg>';
    bFwd.addEventListener('click', () => void stepHistory('forward'));
    navTray.appendChild(bBack);
    navTray.appendChild(bFwd);
    strip.appendChild(navTray);

    if (activeGrp) {
      const pill = markOwned(D.createElement('button'));
      pill.className = 'aw-anchor-pill';
      pill.title = `本组母页：${activeGrp.anchorPath}\n点击回母页，点数字呼出轮盘；支持直接拖入文件链接`;
      pill.innerHTML = `${S.ICONS.anchor}<span class="aw-anchor-pill-name"></span><span class="aw-count-badge">${activeGrp.children?.length || 0}</span>`;
      pill.querySelector('.aw-anchor-pill-name').textContent = baseName(activeGrp.anchorTitle || activeGrp.anchorPath);

      const badge = pill.querySelector('.aw-count-badge');
      pill.addEventListener('click', (ev) => {
        if (ev.target === badge || normKey(activeFilePath) === normKey(activeGrp.anchorPath)) {
          const rect = pill.getBoundingClientRect();
          openClassicWheelForTarget({ group: activeGrp, isLiveFallback: false }, rect.left + rect.width / 2, rect.bottom + 145, { holdMode: false });
        } else {
          void pushCurrentScroll().then(() => {
            openPathInNativeTab(activeGrp.anchorPath, { isDirectory: Boolean(activeGrp.anchorIsDirectory) });
            void refreshState();
          });
        }
      });

      pill.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        pill.setAttribute('data-dragover', '1');
      });
      pill.addEventListener('dragleave', () => pill.removeAttribute('data-dragover'));
      pill.addEventListener('drop', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        pill.removeAttribute('data-dragover');
        if (dragPayload?.path) {
          const dropped = dragPayload;
          const dropSource = reportForPath(readReportPane(), activeFilePath);
          dragPayload = null;
          const res = await callRpc('sessionOp', {
            op: 'adoptChild',
            groupId: activeGrp.id,
            directParentPath: activeFilePath || activeGrp.anchorPath,
            directParentTitle: baseName(activeFilePath || activeGrp.anchorPath),
            childPath: dropped.path,
            childTitle: dropped.title,
          });
          if (res.ok && res.session) session = res.session;
          if (res.evicted?.length) closeNativeTabsByKeys(res.evicted.map((x) => x.path));
          openPathInNativeTab(dropped.path, { sourceReport: dropSource, lineStart: dropped.lineStart, isDirectory: Boolean(dropped.isDirectory) });
          await refreshState();
        }
      });
      strip.appendChild(pill);
    }

    const canPinAnchor = Boolean(
      activeFilePath &&
      (activeIsDirectory || /\.(md|mdx|markdown|txt)$/i.test(activeFilePath)) &&
      (!roleInfo || roleInfo.role !== 'anchor')
    );
    const canUnpinAnchor = Boolean(roleInfo && roleInfo.role === 'anchor');

    if (!isNarrow) {
      if (canPinAnchor) {
        const pinBtn = markOwned(D.createElement('button'));
        pinBtn.className = 'aw-status-pill';
        pinBtn.textContent = '设为母页';
        pinBtn.title = activeIsDirectory ? '将当前文件夹固定为母页，自动折叠组内子文件标签' : '将当前文档固定为母页，自动折叠组内关联子标签';
        pinBtn.addEventListener('click', () => void runPinAnchor());
        strip.appendChild(pinBtn);
      } else if (canUnpinAnchor) {
        const unpinBtn = markOwned(D.createElement('button'));
        unpinBtn.className = 'aw-status-pill';
        unpinBtn.textContent = '解绑';
        unpinBtn.title = '取消当前母页分组，释放全部折叠标签';
        unpinBtn.addEventListener('click', () => void runUnpinAnchor());
        strip.appendChild(unpinBtn);
      }
    }

    const spacer = markOwned(D.createElement('div'));
    spacer.className = 'aw-strip-spacer';
    strip.appendChild(spacer);

    if (isNarrow) {
      // Narrow tier (< 390px): keep Back/Forward, Anchor Pill, at most one primary mode pill, ⋯ overflow menu, and Settings visible with zero clipping
      let primarySlot = '';
      if (canEditActive && editorOverlayVisible) {
        primarySlot = 'edit';
        strip.appendChild(buildEditButton());
      } else if (showEncodingBtn) {
        primarySlot = 'encoding';
        strip.appendChild(buildEncodingButton());
      } else if (showDocPreviewBtn) {
        primarySlot = 'doc';
        strip.appendChild(buildDocPreviewButton());
      } else if (showImageBoardBtn && measuredW >= 330) {
        primarySlot = 'image-board';
        strip.appendChild(buildImageBoardButton());
      }

      const moreBtn = markOwned(D.createElement('button'));
      moreBtn.className = 'aw-tray-btn aw-strip-more-btn';
      moreBtn.setAttribute('data-aw-role', 'strip-more-btn');
      moreBtn.setAttribute('aria-label', '更多操作');
      moreBtn.title = '更多操作（母页、层级、链接、目录与全局检索）';
      if (hasUpdateNotice) moreBtn.setAttribute('data-has-update', '1');
      moreBtn.innerHTML = moreIco;
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (D.querySelector('[data-aw-role="strip-more-menu"]')) {
          W.AnchorWheelEntityActions?.closeMenu?.();
          return;
        }
        const items = [];
        if (canEditActive && primarySlot !== 'edit') {
          items.push({
            id: 'edit',
            label: editorOverlayVisible ? '退出编辑' : '编辑文档',
            icon: editIco,
            onSelect: () => runToggleEdit(),
          });
        }
        if (activeFilePath) {
          const hkDisplay = S?.formatHotkeyLabel ? S.formatHotkeyLabel(settings.tabCustomHotkey || 'Tab') : (settings.tabCustomHotkey || 'Tab');
          items.push({
            id: 'tree',
            label: '层级导览',
            hint: hkDisplay,
            icon: S.ICONS.tree,
            onSelect: () => triggerTabNavigator(),
          });
          items.push({
            id: 'links',
            label: linksLabel,
            icon: linkIco,
            onSelect: () => openBacklinksPopover(moreBtn),
          });
        }
        if (showDocPreviewBtn && primarySlot !== 'doc') {
          items.push({
            id: 'doc-preview',
            label: docPillLabel,
            icon: previewIco,
            onSelect: () => void openDocOverlay({ force: true }),
          });
        }
        if (showImageBoardBtn && primarySlot !== 'image-board') {
          items.push({
            id: 'image-board',
            label: boardFullLabel,
            icon: boardIco,
            onSelect: openFromStrip,
          });
        }
        if (showEncodingBtn && primarySlot !== 'encoding') {
          items.push({
            id: 'encoding',
            label: encodingOverlayVisible ? '恢复原生预览' : `修复乱码 (${String(activeEncodingInfo?.encoding || 'GBK').toUpperCase()})`,
            icon: warnIco,
            onSelect: () => void toggleEncodingRepairOverlay(''),
          });
        }
        if (canPinAnchor) {
          items.push({
            id: 'pin-anchor',
            label: '设为母页',
            icon: S.ICONS.anchor,
            dividerBefore: items.length > 0,
            onSelect: () => void runPinAnchor(),
          });
        } else if (canUnpinAnchor) {
          items.push({
            id: 'unpin-anchor',
            label: '解绑母页',
            icon: S.ICONS.anchor,
            dividerBefore: items.length > 0,
            onSelect: () => void runUnpinAnchor(),
          });
        }
        if (isLocalAbsolutePath(activeFilePath)) {
          items.push({
            id: 'reveal',
            label: activeIsDirectory ? expLabels.stripDir : expLabels.revealFile,
            icon: S.ICONS.folderOpen,
            dividerBefore: items.length > 0 && !canPinAnchor && !canUnpinAnchor,
            onSelect: () => void revealPathInExplorer(activeFilePath, { isDirectory: activeIsDirectory }),
          });
        }
        items.push({
          id: 'file-finder',
          label: '全局文件检索',
          icon: searchIco,
          dividerBefore: items.length > 0,
          onSelect: () => openFileFinderModal(),
        });
        const narrowTabSummary = getTabCleanupSummary();
        if (narrowTabSummary.totalTabs > 0) {
          const hkCloseAll = settings.closeAllTabsHotkey && S?.formatHotkeyLabel
            ? S.formatHotkeyLabel(settings.closeAllTabsHotkey, { compact: true })
            : (settings.closeAllTabsHotkey || '');
          items.push({
            id: 'close-all-tabs',
            label: '关闭全部标签页',
            icon: S.ICONS.closeAllTabs || S.ICONS.close,
            tone: 'danger',
            hint: hkCloseAll || `共 ${narrowTabSummary.totalTabs} 页`,
            dividerBefore: true,
            onSelect: () => closeNativeTabsBatch('all'),
          });
          if (narrowTabSummary.anchorOpenCount > 0 && narrowTabSummary.nonAnchorCount > 0) {
            items.push({
              id: 'keep-anchors-close-rest',
              label: '保留母页，关闭其余标签',
              icon: S.ICONS.anchor,
              tone: 'accent',
              hint: `关 ${narrowTabSummary.nonAnchorCount}`,
              onSelect: () => closeNativeTabsBatch('keep_anchors'),
            });
          }
        }
        if (hasUpdateNotice) {
          items.push({
            id: 'update',
            label: `发现新版 v${latestUpdateInfo.latestVersion}`,
            icon: warnIco,
            dividerBefore: true,
            onSelect: () => {
              sessionDismissedUpdateVer = latestUpdateInfo.latestVersion;
              closeUpdatePushCard();
              openSettingsModal({ initialTab: 'storage', focusUpdateSection: true });
            },
          });
        }
        if (W.AnchorWheelEntityActions?.openActionMenu) {
          closePopover();
          W.AnchorWheelEntityActions.openActionMenu({
            doc: D,
            anchorRect: moreBtn.getBoundingClientRect(),
            alignRight: true,
            roleAttr: 'strip-more-menu',
            theme: getTheme(),
            items: items.map((it) => ({ ...it, actionAttr: 'data-aw-more-act' })),
          });
        }
      });
      strip.appendChild(moreBtn);
    } else {
      if (activeFilePath) {
        if (canEditActive) {
          strip.appendChild(buildEditButton());
        }

        const treeBtn = markOwned(D.createElement('button'));
        treeBtn.className = 'aw-status-pill';
        treeBtn.setAttribute('data-aw-role', 'tree-btn');
        const hkDisplay = S?.formatHotkeyLabel ? S.formatHotkeyLabel(settings.tabCustomHotkey || 'Tab') : (settings.tabCustomHotkey || 'Tab');
        treeBtn.title = settings.tabTriggerAction === 'hold'
          ? `层级导览 (按住 ${hkDisplay} 呼出、松开确认)`
          : `常驻层级导览 (按 ${hkDisplay} 呼出与关闭)`;
        treeBtn.innerHTML = `${S.ICONS.tree}<span class="aw-strip-compact-hide">层级</span>`;
        treeBtn.addEventListener('mousedown', e => {
          if (editorOverlayVisible) e.preventDefault();
        });
        treeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerTabNavigator();
        });
        strip.appendChild(treeBtn);

        const linksBtn = markOwned(D.createElement('button'));
        linksBtn.className = 'aw-status-pill';
        linksBtn.setAttribute('data-aw-role', 'links-btn');
        if (backCount > 0) linksBtn.setAttribute('data-has-links', '1');
        linksBtn.textContent = linksLabel;
        linksBtn.title = activeIsDirectory ? '查看文件夹直属文件与反向引用' : '查看反向引用与文中本地链接';
        linksBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openBacklinksPopover(e.currentTarget);
        });
        strip.appendChild(linksBtn);
      }

      if (showDocPreviewBtn) {
        strip.appendChild(buildDocPreviewButton());
      }

      if (showImageBoardBtn) {
        strip.appendChild(buildImageBoardButton());
      }

      if (showEncodingBtn) {
        strip.appendChild(buildEncodingButton());
      }

      if (isLocalAbsolutePath(activeFilePath)) {
        const revealBtn = markOwned(D.createElement('button'));
        revealBtn.setAttribute('data-aw-role', 'reveal-btn');
        if (activeIsDirectory) {
          revealBtn.className = 'aw-status-pill';
          revealBtn.title = `${expLabels.stripTipDir}\n${activeFilePath}`;
          revealBtn.innerHTML = `${S.ICONS.folderOpen}<span class="aw-strip-reveal-label aw-strip-compact-hide">${S?.esc ? S.esc(expLabels.stripDir) : expLabels.stripDir}</span>`;
        } else {
          revealBtn.className = 'aw-tray-btn';
          revealBtn.title = `${expLabels.stripTipFile}\n${activeFilePath}`;
          revealBtn.innerHTML = S.ICONS.folderOpen;
        }
        revealBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          void revealPathInExplorer(activeFilePath, { isDirectory: activeIsDirectory });
        });
        strip.appendChild(revealBtn);
      }

      if (hasUpdateNotice) {
        const updPill = markOwned(D.createElement('button'));
        updPill.className = 'aw-update-pill';
        updPill.setAttribute('data-aw-role', 'update-pill');
        updPill.title = `发现新版本 v${latestUpdateInfo.latestVersion}（点击查看更新或忽略此版本）`;
        updPill.innerHTML = `<span class="aw-update-pill-dot"></span><span>新版 v${S?.esc ? S.esc(latestUpdateInfo.latestVersion) : latestUpdateInfo.latestVersion}</span>`;
        updPill.addEventListener('click', (e) => {
          e.stopPropagation();
          sessionDismissedUpdateVer = latestUpdateInfo.latestVersion;
          closeUpdatePushCard();
          openSettingsModal({ initialTab: 'storage', focusUpdateSection: true });
        });
        strip.appendChild(updPill);
      }

      const stripTabSummary = getTabCleanupSummary();
      const showStripCleanupBtn =
        stripTier === 'full' ? stripTabSummary.totalTabs >= 1 : stripTabSummary.totalTabs >= 2;
      if (showStripCleanupBtn) {
        const cleanBtn = markOwned(D.createElement('button'));
        cleanBtn.className = 'aw-tray-btn';
        cleanBtn.setAttribute('data-aw-role', 'tab-cleanup-btn');
        cleanBtn.setAttribute('aria-label', '批量关闭标签页');
        cleanBtn.title = `批量关闭标签页（当前已开 ${stripTabSummary.totalTabs} 个 · 支持清空全部 / 保留母页）`;
        cleanBtn.innerHTML = S.ICONS.cleanTabs || S.ICONS.closeAllTabs || S.ICONS.close;
        cleanBtn.addEventListener('mousedown', (e) => {
          if (editorOverlayVisible) e.preventDefault();
        });
        cleanBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (D.querySelector('[data-aw-role="tab-cleanup-menu"]')) {
            W.AnchorWheelEntityActions?.closeMenu?.();
            return;
          }
          openTabCleanupMenu(cleanBtn.getBoundingClientRect());
        });
        strip.appendChild(cleanBtn);
      }

      const finderBtn = markOwned(D.createElement('button'));
      finderBtn.className = 'aw-tray-btn';
      finderBtn.setAttribute('data-aw-role', 'file-finder-btn');
      finderBtn.setAttribute('aria-label', '全局文件检索');
      finderBtn.title = '全局文件检索（按格式跨对话找文件）';
      finderBtn.innerHTML = searchIco;
      finderBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openFileFinderModal();
      });
      strip.appendChild(finderBtn);
    }

    const setBtn = markOwned(D.createElement('button'));
    setBtn.className = 'aw-tray-btn';
    setBtn.setAttribute('data-aw-role', 'settings-btn');
    const conflictSum = getMergedConflictReport()?.summary || { actionableCount: 0, confirmedCount: 0 };
    if (conflictSum.actionableCount > 0) {
      setBtn.setAttribute('data-has-conflict', '1');
      setBtn.setAttribute('data-conflict-sev', conflictSum.confirmedCount > 0 ? 'confirmed' : 'potential');
    }
    if (hasUpdateNotice && conflictSum.actionableCount > 0) {
      setBtn.setAttribute('data-has-update', '1');
      setBtn.title = `锚点轮盘设置（发现新版 v${latestUpdateInfo.latestVersion} · 检测到 ${conflictSum.actionableCount} 项插件冲突）`;
    } else if (hasUpdateNotice) {
      setBtn.setAttribute('data-has-update', '1');
      setBtn.title = `锚点轮盘设置（发现新版 v${latestUpdateInfo.latestVersion}）`;
    } else if (conflictSum.actionableCount > 0) {
      setBtn.title = `锚点轮盘设置（检测到 ${conflictSum.actionableCount} 项插件冲突，点击查看）`;
    } else {
      setBtn.title = '锚点轮盘设置与交互图解';
    }
    setBtn.innerHTML = '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
    setBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openSettingsModal();
    });
    strip.appendChild(setBtn);
  }

  async function refreshState() {
    if (destroyed) return;
    const curCid = resolveConversationId();
    const switchedConv = Boolean(lastConversationId && curCid !== lastConversationId);
    if (switchedConv) {
      reportPanes.clear();
      // Isolate session state cleanly when user switches Antigravity conversations
      if (editorInstance?.isDirty?.()) void editorInstance.flushIfValid?.();
      closeEditorOverlay({ restoreSiblings: true });
      closeDocOverlay({ dismiss: false });
      docOverlayDismissedKey = '';
      docOverlayManualForceKey = '';
      stickyMdPreviewKeys.clear();
      docScrollMemory.clear();
      mdSnapshotCache.clear();
      lastRenderedDocKey = '';
      lastRenderedDocData = null;
      activeVideoCompatKey = '';
      activeVideoCompat = null;
      session = null;
      cachedNavContext = null;
      activeFilePath = '';
      activeIsDirectory = false;
      activeFileLinks = { backlinks: [], outlinks: [] };
      activeEncodingInfo = null;
      localHistory = { entries: [], index: -1 };
      closeAllNavigators();
      closePopover();
    }
    lastConversationId = curCid;

    const { browserCtx, reduxStore } = discoverHostBridge();
    promotePreviewTabsInPane(reduxStore, browserCtx);
    const { pane } = getPaneSlice(reduxStore, browserCtx);
    const activeInfo = getActiveNativeTabInfo(pane);
    const curFile = activeInfo.path;
    const curIsDir = activeInfo.isDirectory;
    const wsRoots = discoverWorkspaceRoots(reduxStore);

    if (!session) {
      const bootRes = await callRpc('getBoot');
      if (bootRes.ok) {
        settings = bootRes.settings || settings;
        session = bootRes.session;
        bootMeta = {
          version: bootRes.version || bootMeta.version,
          repoUrl: bootRes.repoUrl || bootMeta.repoUrl,
          releasesUrl: bootRes.releasesUrl || bootMeta.releasesUrl,
          compatibility: bootRes.compatibility || bootMeta.compatibility,
        };
        if (bootRes.ffmpegStatus) {
          latestFfmpegStatus = bootRes.ffmpegStatus;
        }
        if (bootRes.mediaBaseUrl) mediaBaseUrlCache = String(bootRes.mediaBaseUrl).replace(/\/+$/, '');
        if (bootRes.mediaToken) mediaTokenCache = String(bootRes.mediaToken);
        applyThemeToNativeNodes();
        if (bootRes.updateInfo) {
          latestUpdateInfo = bootRes.updateInfo;
          syncUpdatePushCard();
        }
        if (bootRes.conflictReport) {
          latestBackendConflictReport = bootRes.conflictReport;
        }
        if (!bgConflictAttempted) {
          bgConflictAttempted = true;
          clearTimeout(bgConflictTimer);
          bgConflictTimer = setTimeout(async () => {
            bgConflictTimer = null;
            if (destroyed) return;
            const cr = await callRpc('getConflicts', { force: false }, 9000);
            if (!destroyed && cr && cr.ok !== false) {
              latestBackendConflictReport = cr;
              renderStrip();
              settingsModalInstance?.updateConflictReport?.(getMergedConflictReport());
            }
          }, 1200);
        }
        if (settings.autoCheckUpdates !== false && !bgUpdateAttempted) {
          bgUpdateAttempted = true;
          clearTimeout(bgUpdateTimer);
          bgUpdateTimer = setTimeout(async () => {
            bgUpdateTimer = null;
            if (destroyed) return;
            const u = await callRpc('checkUpdate', { force: false }, 9000);
            if (!destroyed && u && (u.ok || u.error)) {
              latestUpdateInfo = u;
              renderStrip();
              syncUpdatePushCard();
            }
          }, 2200);
        }
      }
    }

    const prevPath = activeFilePath;
    const prevIsDir = activeIsDirectory;
    const curFileNormKey = normKey(curFile);
    const changedFile = !isSameFilePath(curFile, activeFilePath) || curIsDir !== activeIsDirectory;
    const staleDocOverlay = Boolean(docOverlayVisible && docOverlayTargetKey && docOverlayTargetKey !== curFileNormKey);
    if (changedFile || staleDocOverlay) {
      teardownActiveFileOverlaysForSwitch();
      activeFilePath = curFile;
      activeIsDirectory = curIsDir;
    }

    if (!D.getElementById(STRIP_ID) && getContentContainer(getRightPaneColumn())) {
      renderStrip();
    }

    if (changedFile && curFile) {
      await recordHistoryPush({ path: curFile, title: baseName(curFile), isDirectory: curIsDir });
      // Fallback lineage safety net: if user navigated directly from a folder view into one of its direct files
      if (
        prevPath &&
        prevIsDir &&
        !curIsDir &&
        normKey(parentDirPath(curFile)) === normKey(prevPath) &&
        !lookupParentLineage(session?.lineage?.parentByKey, curFile)
      ) {
        recordLocalLineageMirror(prevPath, baseName(prevPath), curFile, baseName(curFile), {
          parentIsDirectory: true,
          childIsDirectory: false,
        });
        const lRes = await callRpc('sessionOp', {
          op: 'recordLineage',
          parentPath: prevPath,
          parentTitle: baseName(prevPath),
          parentIsDirectory: true,
          childPath: curFile,
          childTitle: baseName(curFile),
          childIsDirectory: false,
        });
        if (lRes?.ok && lRes.session) session = lRes.session;
      }
    }

    // Background tab changes must not replace a mounted or loading editor.
    if (editorOverlayVisible && !changedFile) {
      renderStrip();
      applyNonDestructiveTabFolding();
      await refreshPersistentNavigatorIfOpen();
      return;
    }
    const activeDocMeta = getActiveRichDocMeta();
    // Fast-path: when user configured media to always open in plugin preview (or explicitly forced it),
    // mount & start `prepareVideo`/`prepareMedia` IMMEDIATELY in parallel with backlinks & navContext
    // instead of waiting serially behind directory/backlink RPC round-trips!
    const earlyFileKey = normKey(activeFilePath);
    const earlyMediaStrategy = isMediaMeta(activeDocMeta) ? getPreviewStrategyForMeta(activeDocMeta) : '';
    const canEarlyOpenMedia = Boolean(
      activeFilePath &&
        isMediaMeta(activeDocMeta) &&
        activeDocMeta.autoRender &&
        isPreviewEnabledForMeta(activeDocMeta) &&
        docOverlayDismissedKey !== earlyFileKey &&
        (earlyMediaStrategy === 'always_plugin' || (earlyFileKey && docOverlayManualForceKey === earlyFileKey))
    );
    if (canEarlyOpenMedia) {
      const earlyWrap = getContentContainer(getRightPaneColumn());
      const { mountParent: earlyMount } = earlyWrap ? resolveDocMountLayout(earlyWrap) : { mountParent: null };
      const curOverlay = D.getElementById(DOC_OVERLAY_ID);
      const mediaStillMounted = Boolean(
        docOverlayVisible &&
          curOverlay &&
          curOverlay.isConnected &&
          earlyWrap?.contains(curOverlay) &&
          docOverlayTargetKey === earlyFileKey
      );
      if (earlyMount && !mediaStillMounted) {
        clearTimeout(docProbeTimer);
        docProbeTimer = null;
        void openDocOverlay({ force: false });
      } else if (mediaStillMounted && curOverlay?.parentElement) {
        hideNativeContentSiblings(curOverlay.parentElement, new Set([DOC_OVERLAY_ID]));
      }
    }

    if (
      activeFilePath &&
      (changedFile || !activeFileLinks.path || !isSameFilePath(activeFileLinks.path, activeFilePath))
    ) {
      const [linksRes, encRes] = await Promise.all([
        callRpc('getBacklinks', { path: activeFilePath, workspaceRoots: wsRoots }),
        !activeIsDirectory && !activeDocMeta?.isBinaryDoc && settings.encodingAutoDetect !== false
          ? callRpc('inspectEncoding', { path: activeFilePath })
          : Promise.resolve({ ok: false }),
      ]);
      if (linksRes.ok) activeFileLinks = linksRes;
      activeEncodingInfo = encRes.ok ? encRes : null;
    } else if (!activeFilePath) {
      activeFileLinks = { backlinks: [], outlinks: [] };
      activeEncodingInfo = null;
      cachedNavContext = null;
    }

    if (activeFilePath) {
      cachedNavContext = await fetchNavContext(navScopeOverride);
      probeActiveImageBoardAvailability(activeFilePath, activeIsDirectory, wsRoots);
    } else {
      activeImageBoardInfo = null;
    }

    // Native-First Auto-Yield rich document preview:
    // Auto-render when Antigravity shows an unsupported placeholder (or raw source for .ipynb/.eml/.obj/.stl);
    // automatically yield when Antigravity natively renders a real rich preview, unless a companion video player
    // cannot decode the file's codec/container (e.g. ProRes 4444 / 12-bit / Alpha MOV / HEVC / MKV / AVI)!
    const contentWrap = getContentContainer(getRightPaneColumn());
    lastHostPreviewState = activeDocMeta && contentWrap ? inspectHostFileViewState(contentWrap) : 'none';
    const curFileKey = normKey(activeFilePath);
    let curVideoCompat = activeVideoCompatKey === curFileKey ? activeVideoCompat : null;
    if (
      isMediaMeta(activeDocMeta) &&
      lastHostPreviewState === 'companion_mounted' &&
      isPreviewEnabledForMeta(activeDocMeta) &&
      getPreviewStrategyForMeta(activeDocMeta) === 'auto_yield' &&
      !curVideoCompat &&
      activeFilePath
    ) {
      const probeAction = activeDocMeta.isAudio ? 'probeMedia' : 'probeVideo';
      let probeRes = await callRpc(probeAction, { path: activeFilePath }, 5000);
      if (destroyed || normKey(activeFilePath) !== curFileKey) return;
      if (probeRes && !probeRes.ok && /Unknown action/i.test(String(probeRes.error || ''))) {
        // Graceful hot-reload fallback when older backend has not been re-enabled yet
        const extLow = String(activeDocMeta.ext || '').toLowerCase();
        const likelyNeedsTranscode = activeDocMeta.isAudio
          ? ['wma', 'aiff', 'aif'].includes(extLow)
          : !['mp4', 'm4v', 'webm', 'ogv'].includes(extLow);
        probeRes = {
          ok: true,
          isAudio: Boolean(activeDocMeta.isAudio),
          strategy: likelyNeedsTranscode ? (activeDocMeta.isAudio ? 'transcode_audio_cached' : 'transcode_cached') : 'direct',
          needsTranscode: likelyNeedsTranscode,
        };
      }
      if (probeRes && probeRes.ok) {
        activeVideoCompatKey = curFileKey;
        activeVideoCompat = probeRes;
        curVideoCompat = probeRes;
      }
    }

    const isManuallyForced = Boolean(curFileKey && docOverlayManualForceKey === curFileKey);
    const activePreviewEnabled = isPreviewEnabledForMeta(activeDocMeta);
    const activePreviewStrategy = getPreviewStrategyForMeta(activeDocMeta);
    const companionNeedsMediaTakeover = Boolean(
      lastHostPreviewState === 'companion_mounted' &&
        ((activeDocMeta?.isVideo && curVideoCompat?.ok && curVideoCompat.needsTranscode) ||
          (activeDocMeta?.isAudio &&
            curVideoCompat?.ok &&
            (curVideoCompat.needsTranscode ||
              curVideoCompat.largeAudio ||
              Number(curVideoCompat.sizeBytes || 0) > 8 * 1024 * 1024)) ||
          (isMediaMeta(activeDocMeta) && activePreviewStrategy === 'always_plugin'))
    );

    if (
      activeDocMeta &&
      activeDocMeta.autoRender &&
      activePreviewEnabled &&
      docOverlayDismissedKey !== curFileKey
    ) {
      if (shouldAutoOpenDocOverlay(activeDocMeta, lastHostPreviewState, curVideoCompat)) {
        clearTimeout(docProbeTimer);
        docProbeTimer = null;
        const { mountParent } = resolveDocMountLayout(contentWrap);
        const curOverlay = D.getElementById(DOC_OVERLAY_ID);
        // Never destroy & remount an active media studio just because Antigravity finished hydrating an inner wrapper!
        const keepActiveMediaOverlay = Boolean(
          docOverlayVisible &&
            isMediaMeta(activeDocMeta) &&
            curOverlay &&
            curOverlay.isConnected &&
            contentWrap.contains(curOverlay) &&
            docOverlayTargetKey === curFileKey
        );
        if (keepActiveMediaOverlay) {
          hideNativeContentSiblings(curOverlay.parentElement, new Set([DOC_OVERLAY_ID]));
        } else if (
          !docOverlayVisible ||
          !curOverlay ||
          curOverlay.parentElement !== mountParent ||
          docOverlayTargetKey !== curFileKey
        ) {
          void openDocOverlay({ force: false });
        } else {
          hideNativeContentSiblings(mountParent, new Set([DOC_OVERLAY_ID]));
        }
      } else if (lastHostPreviewState === 'empty_loading' && !docOverlayVisible && docProbeCount < 4) {
        clearTimeout(docProbeTimer);
        docProbeTimer = setTimeout(() => {
          docProbeTimer = null;
          docProbeCount++;
          if (!destroyed) void refreshState();
        }, 130);
      } else if (
        docOverlayVisible &&
        !isManuallyForced &&
        !companionNeedsMediaTakeover &&
        activePreviewStrategy === 'auto_yield' &&
        (lastHostPreviewState === 'native_rich' || lastHostPreviewState === 'companion_mounted') &&
        !(lastHostPreviewState === 'raw_code_only' && activeDocMeta.preferWhenRawCode)
      ) {
        closeDocOverlay({ dismiss: false });
      }
    } else if (
      activeDocMeta &&
      activeDocMeta.optionalMarkdown && !imageBoardOverlayVisible &&
      curFileKey &&
      stickyMdPreviewKeys.has(curFileKey) &&
      docOverlayDismissedKey !== curFileKey
    ) {
      const { mountParent } = resolveDocMountLayout(contentWrap);
      const curOverlay = D.getElementById(DOC_OVERLAY_ID);
      if (
        !docOverlayVisible ||
        !curOverlay ||
        curOverlay.parentElement !== mountParent ||
        docOverlayTargetKey !== curFileKey
      ) {
        void openDocOverlay({ force: true });
      } else {
        hideNativeContentSiblings(mountParent, new Set([DOC_OVERLAY_ID]));
      }
    } else if (docOverlayVisible && (!activeDocMeta || (docOverlayTargetKey && docOverlayTargetKey !== curFileKey))) {
      closeDocOverlay({ dismiss: false });
    }

    applyNonDestructiveTabFolding();
    renderStrip();
    await refreshPersistentNavigatorIfOpen();
  }

  function scheduleSync() {
    if (destroyed || syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      void refreshState();
    }, 90);
  }

  // ── Event Interception ──────────────────────────────────────────────────
  function isInsideRightContent(target) {
    const col = getRightPaneColumn();
    const contentEl = getContentContainer(col);
    return Boolean(contentEl && contentEl.contains(target));
  }

  function isInsideNativeTabBar(target) {
    const tabBar = getNativeTabBar(getRightPaneColumn());
    return Boolean(tabBar && tabBar.contains(target));
  }

  function isOnNativeScrollbar(el, clientX, clientY) {
    if (!el || el.nodeType !== 1 || typeof el.getBoundingClientRect !== 'function') return false;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;
    if (el.scrollHeight > el.clientHeight + 2 && el.clientWidth > 0) {
      const sbW = rect.width - (el.clientLeft || 0) - el.clientWidth;
      const vEdge = rect.left + (el.clientLeft || 0) + el.clientWidth;
      if (sbW >= 4 && clientX >= vEdge - 1 && clientX <= rect.right + 1) return true;
    }
    if (el.scrollWidth > el.clientWidth + 2 && el.clientHeight > 0) {
      const sbH = rect.height - (el.clientTop || 0) - el.clientHeight;
      const hEdge = rect.top + (el.clientTop || 0) + el.clientHeight;
      if (sbH >= 4 && clientY >= hEdge - 1 && clientY <= rect.bottom + 1) return true;
    }
    return false;
  }

  function isInsideLeftSidebarRegion(target) {
    const anchor = D.querySelector('[data-testid="conversation-row-sidebar"], [data-testid="sidebar-search-button"]');
    if (!anchor) return false;
    const convo = D.querySelector('[data-testid="conversation-view"]');
    const aux = D.querySelector('[data-testid="aux-pane-split"], [data-testid="side-panel-split"]');
    let root = anchor;
    let cur = anchor.parentElement;
    while (cur && cur !== D.body && cur !== D.documentElement) {
      if ((convo && cur.contains(convo)) || (aux && cur.contains(aux))) break;
      const r = cur.getBoundingClientRect();
      if (r.width > (W.innerWidth || 1400) * 0.55) break;
      root = cur;
      cur = cur.parentElement;
    }
    return Boolean(root && root.contains(target));
  }

  function isEligibleMainChatWheelTarget(target, button = 1, clientX = 0, clientY = 999, modifier = 'none') {
    if (!settings.mainChatLayoutWheelEnabled) return false;
    if (!target || target.nodeType !== 1) return false;
    if (isInsideRightContent(target) || isInsideNativeTabBar(target)) return false;

    // Protect active text selection for bare right-click copy and Shift+Left range selection
    try {
      const sel = W.getSelection?.();
      if (sel && !sel.isCollapsed && ((button === 2 && modifier === 'none') || (button === 0 && modifier === 'shift'))) {
        return false;
      }
    } catch {}

    // Never intercept native scrollbar thumb/track clicks on scrollable containers
    if (isOnNativeScrollbar(target, clientX, clientY)) return false;

    if (
      target.closest?.(
        [
          '[data-aw-owned="1"]',
          '[role="dialog"]',
          '[role="menu"]',
          '[role="listbox"]',
          '[data-radix-popper-content-wrapper]',
          '[data-testid="overview-panel"]',
          '[data-testid="overview-panel-host-gutter"]',
          '[data-testid="title-menu-bar-item"]',
          '[data-testid="conversation-row-sidebar"]',
          '[data-testid="tab-file-tree-sidebar"]',
          'aside',
          'nav',
          'header',
          '[role="tree"]',
          '[role="toolbar"]',
          '[role="tablist"]',
          '[role="separator"]',
          '[data-panel-resize-handle-id]',
          '.xterm',
          'iframe',
          'video',
          'audio',
          'canvas',
          '[data-testid="entity-pill"]',
          '[role="link"]',
        ].join(', ')
      )
    ) {
      return false;
    }

    if (isInsideLeftSidebarRegion(target)) return false;

    const inConvoView = Boolean(target.closest?.('[data-testid="conversation-view"]'));
    let inMainPane = inConvoView;
    if (!inMainPane) {
      const aux = D.querySelector('[data-testid="aux-pane-split"], [data-testid="side-panel-split"]');
      const leftPane = aux?.firstElementChild || null;
      if (leftPane && leftPane !== getRightPaneColumn() && leftPane.contains(target) && clientY >= 72) {
        inMainPane = true;
      }
    }
    if (!inMainPane) return false;

    const blockedSel =
      button === 0
        ? '[data-testid="agent-input-box"], input, textarea, select, [contenteditable="true"], [role="textbox"], .monaco-editor, .cm-editor, .ProseMirror, button, a, [role="button"], [role="menuitem"], [role="tab"], summary, label, pre, code'
        : '[data-testid="agent-input-box"], input, textarea, select, [contenteditable="true"], [role="textbox"], .monaco-editor, .cm-editor, .ProseMirror, button, a, [role="button"], [role="menuitem"], [role="tab"], summary, label';
    if (target.closest?.(blockedSel)) return false;
    return true;
  }

  function recordLocalLineageMirror(
    parentPath,
    parentTitle,
    childPath,
    childTitle,
    { parentIsDirectory = false, childIsDirectory = false } = {}
  ) {
    if (!parentPath || !childPath) return;
    const pKey = normKey(parentPath);
    const cKey = normKey(childPath);
    if (!pKey || !cKey || pKey === cKey) return;
    if (!session) session = { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [], lineage: { parentByKey: {} } };
    if (!session.lineage) session.lineage = { parentByKey: {} };
    const map = session.lineage.parentByKey;
    // Prevent cycle locally too
    let cur = pKey;
    for (let i = 0; i < 12 && cur; i++) {
      if (cur === cKey) return;
      cur = map[cur]?.parentKey || '';
    }
    map[cKey] = {
      parentPath,
      parentKey: pKey,
      parentTitle: parentTitle || baseName(parentPath),
      parentIsDirectory: Boolean(parentIsDirectory),
      childPath,
      childKey: cKey,
      childTitle: childTitle || baseName(childPath),
      childIsDirectory: Boolean(childIsDirectory),
      openedAt: Date.now(),
    };
  }

  async function handleLinkActivation(meta, { background = false } = {}) {
    const live = readReportPane();
    const current = reportForPath(live, activeFilePath);
    const activeReport = current && current.id === live.pane.activeTabId ? current : null;
    const sourceReport = meta.skipLineage ? null : (meta.sourceReport === undefined ? activeReport : meta.sourceReport);
    const openerPath = sourceReport?.path || activeFilePath;
    const openerIsDir = !sourceReport && activeIsDirectory;
    const openerTitle = (!openerIsDir && isSameFilePath(openerPath, activeFilePath) && activeFileLinks.title) || baseName(openerPath);
    const targetIsDir = inferKnownDirectoryFlag(meta?.path, Boolean(meta?.isDirectory));
    await pushCurrentScroll();

    if (openerPath && meta?.path && !meta.skipLineage && normKey(openerPath) !== normKey(meta.path)) {
      recordLocalLineageMirror(openerPath, openerTitle, meta.path, meta.title, {
        parentIsDirectory: openerIsDir,
        childIsDirectory: targetIsDir,
      });
      void callRpc('sessionOp', {
        op: 'recordLineage',
        parentPath: openerPath,
        parentTitle: openerTitle,
        parentIsDirectory: openerIsDir,
        childPath: meta.path,
        childTitle: meta.title,
        childIsDirectory: targetIsDir,
      }).then((res) => {
        if (res?.ok && res.session) session = res.session;
      });
    }

    let targetGroupId = null;
    const role = findGroupRole(openerPath);
    if (role) {
      targetGroupId = role.group.id;
    } else if (settings.autoAnchorSummaryMd && isSameFilePath(openerPath, activeFilePath) && openerPath && !openerIsDir && /\.(md|mdx|markdown)$/i.test(openerPath) && (activeFileLinks.outlinks?.length || 0) >= 3) {
      const pinRes = await callRpc('sessionOp', { op: 'pinAnchor', path: openerPath, title: openerTitle, isDirectory: false });
      if (pinRes.ok && pinRes.session) {
        session = pinRes.session;
        targetGroupId = findGroupRole(openerPath)?.group?.id || null;
      }
    }

    if (targetGroupId) {
      const adoptRes = await callRpc('sessionOp', {
        op: 'adoptChild',
        groupId: targetGroupId,
        directParentPath: meta.skipLineage ? '' : openerPath,
        directParentTitle: meta.skipLineage ? '' : openerTitle,
        directParentIsDirectory: meta.skipLineage ? false : openerIsDir,
        childPath: meta.path,
        childTitle: meta.title,
        childIsDirectory: targetIsDir,
      });
      if (adoptRes.ok && adoptRes.session) session = adoptRes.session;
      if (adoptRes.evicted?.length) closeNativeTabsByKeys(adoptRes.evicted.map((x) => x.path));
    }

    if (!background && (!isSameFilePath(meta.path, activeFilePath) || targetIsDir !== activeIsDirectory)) {
      pendingSkipScrollRestoreKey = Number(meta?.lineStart || 0) > 0 ? normKey(meta.path) : '';
      teardownActiveFileOverlaysForSwitch();
    }

    openPathInNativeTab(meta.path, {
      sourceReport,
      background,
      lineStart: meta.lineStart,
      isDirectory: targetIsDir,
    });

    if (background) {
      showToast(`已后台收入组：${meta.title}`);
      applyNonDestructiveTabFolding();
      renderStrip();
    } else {
      activeFilePath = meta.path;
      activeIsDirectory = targetIsDir;
      await recordHistoryPush({
        path: meta.path,
        title: meta.title,
        line: meta.lineStart,
        isDirectory: targetIsDir,
      });
      await refreshState();
      // Restore native scroll position when returning to an Official Preview tab (no active doc overlay)
      if (!docOverlayVisible && !meta.lineStart) {
        const savedNativeTop = getSavedFileScrollTop(meta.path);
        if (savedNativeTop > 0) {
          const targetNorm = normKey(meta.path);
          setTimeout(() => {
            if (destroyed || docOverlayVisible || normKey(activeFilePath) !== targetNorm) return;
            const sc = findScrollContainer(getRightPaneColumn());
            if (sc) sc.scrollTop = savedNativeTop;
          }, 100);
        }
      }
    }
  }

  function onCaptureClick(ev) {
    if (destroyed) return;
    if (suppressNextClick && ev.button === 0) {
      suppressNextClick = false;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      return;
    }
    if (ev.button !== 0 || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (ev.target?.closest?.('[data-testid="more-actions-overflow"]')) {
      const col = getRightPaneColumn();
      if (col && col.contains(ev.target)) {
        scheduleOverflowMenuEnhance({ retries: true });
      }
      return;
    }
    if (!isInsideRightContent(ev.target)) {
      // Promote any transient preview tab in the right sidebar before Antigravity's chat/tree click handler runs
      promotePreviewTabsInPane();
      return;
    }
    let meta = extractLinkMetaFromTarget(ev.target);
    if (!meta && activeIsDirectory) {
      const rowMeta = extractDirectoryRowMetaFromTarget(ev.target);
      // Intercept direct file clicks inside directoryView so the parent folder tab is preserved;
      // leave subfolder clicks untouched so native folder browsing continues normally.
      if (rowMeta && !rowMeta.isDirectory) meta = rowMeta;
    }
    if (!meta) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    void handleLinkActivation(meta, { background: false });
  }

  function getWheelTriggerMeta() {
    if (S?.resolveWheelTriggerButton) return S.resolveWheelTriggerButton(settings);
    const id = settings?.wheelTriggerButton || (settings?.wheelTrigger === 'right_drag' ? 'right' : 'middle');
    const mod = settings?.wheelTriggerModifier || (id === 'left' ? 'alt' : 'none');
    if (id === 'right') return { id: 'right', button: 2, buttonsMask: 2, modifier: mod, shortLabel: '右键', holdMs: 135, dragPx: 8 };
    if (id === 'side_back') return { id: 'side_back', button: 3, buttonsMask: 8, modifier: mod, shortLabel: '后退侧键', holdMs: 65, dragPx: 5 };
    if (id === 'side_forward') return { id: 'side_forward', button: 4, buttonsMask: 16, modifier: mod, shortLabel: '前进侧键', holdMs: 65, dragPx: 5 };
    if (id === 'left') return { id: 'left', button: 0, buttonsMask: 1, modifier: mod === 'none' ? 'alt' : mod, shortLabel: 'Alt+左键', holdMs: 115, dragPx: 8 };
    return { id: 'middle', button: 1, buttonsMask: 4, modifier: mod, shortLabel: '中键', holdMs: 115, dragPx: 8 };
  }

  function matchesWheelTriggerMod(ev, trig) {
    if (S?.matchesMouseTriggerModifier) return S.matchesMouseTriggerModifier(ev, trig?.modifier || 'none');
    const mod = trig?.modifier || 'none';
    if (mod === 'alt') return Boolean(ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey);
    if (mod === 'shift') return Boolean(ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey);
    if (mod === 'ctrl') return Boolean(ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey);
    return !ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey;
  }

  function armSuppressAuxClick(ms = 220) {
    suppressNextAuxClick = true;
    clearTimeout(suppressAuxTimer);
    suppressAuxTimer = setTimeout(() => {
      suppressNextAuxClick = false;
      suppressAuxTimer = null;
    }, ms);
  }

  function armSuppressContextMenu(ms = 280) {
    suppressNextContextMenu = true;
    clearTimeout(suppressCtxTimer);
    suppressCtxTimer = setTimeout(() => {
      suppressNextContextMenu = false;
      suppressCtxTimer = null;
    }, ms);
  }

  function armSuppressClick(ms = 240) {
    suppressNextClick = true;
    clearTimeout(suppressClickTimer);
    suppressClickTimer = setTimeout(() => {
      suppressNextClick = false;
      suppressClickTimer = null;
    }, ms);
  }

  function onCaptureMouseDown(ev) {
    if (destroyed) return;
    updateRightPaneFocusTrack(ev.target);
    if (ev.button === 2) {
      armRightClickInterceptionProbe(ev);
    }
    const trig = getWheelTriggerMeta();
    if (!isInsideRightContent(ev.target)) {
      if (ev.button === 0) promotePreviewTabsInPane();
      if (
        settings.mainChatLayoutWheelEnabled &&
        ev.button === trig.button &&
        matchesWheelTriggerMod(ev, trig) &&
        isEligibleMainChatWheelTarget(ev.target, ev.button, ev.clientX, ev.clientY, trig.modifier)
      ) {
        if (ev.button !== 2) ev.preventDefault();
      }
      return;
    }
    const midMode = settings.middleMode || 'bilateral_wheel';
    const noMod = !ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey;
    if (ev.button === 1) {
      if (
        (noMod && (extractLinkMetaFromTarget(ev.target) || (activeIsDirectory && extractDirectoryRowMetaFromTarget(ev.target)))) ||
        (midMode !== 'off' && trig.button === 1 && matchesWheelTriggerMod(ev, trig))
      ) {
        ev.preventDefault();
      }
      return;
    }
    if ((ev.button === 3 || ev.button === 4) && midMode !== 'off' && trig.button === ev.button && matchesWheelTriggerMod(ev, trig)) {
      ev.preventDefault();
      return;
    }
    if (ev.button === 0 && midMode !== 'off' && trig.button === 0 && trig.modifier !== 'none' && matchesWheelTriggerMod(ev, trig)) {
      if (
        !extractLinkMetaFromTarget(ev.target) &&
        !(activeIsDirectory && extractDirectoryRowMetaFromTarget(ev.target)) &&
        !ev.target?.closest?.('button, a, input, select, textarea, summary, label, [data-aw-media-drag="1"]')
      ) {
        ev.preventDefault();
      }
    }
  }

  function onCaptureAuxClick(ev) {
    if (destroyed) return;
    if (suppressNextAuxClick && (ev.button === 1 || ev.button === 3 || ev.button === 4)) {
      suppressNextAuxClick = false;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      return;
    }
    const midMode = settings.middleMode || 'bilateral_wheel';
    const trig = getWheelTriggerMeta();
    if (
      (ev.button === 3 || ev.button === 4) &&
      trig.button === ev.button &&
      matchesWheelTriggerMod(ev, trig) &&
      ((midMode !== 'off' && isInsideRightContent(ev.target)) || isEligibleMainChatWheelTarget(ev.target, ev.button, ev.clientX, ev.clientY, trig.modifier))
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      return;
    }
    if (ev.button !== 1) return;
    if (ev.altKey || ev.ctrlKey || ev.shiftKey || ev.metaKey) return;
    if (!isInsideRightContent(ev.target)) return;
    let meta = extractLinkMetaFromTarget(ev.target);
    if (!meta && activeIsDirectory) {
      const rowMeta = extractDirectoryRowMetaFromTarget(ev.target);
      if (rowMeta && !rowMeta.isDirectory) meta = rowMeta;
    }
    if (!meta) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    void handleLinkActivation(meta, { background: true });
  }

  function onCaptureContextMenu(ev) {
    if (destroyed) return;
    markRightClickReachedAw();
    if (suppressNextContextMenu || holdWheelActiveButton === 2) {
      suppressNextContextMenu = false;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      return;
    }
    // On macOS, native contextmenu fires on mousedown and swallows pointerup;
    // cancel any pending right-click hold timer before letting a menu take focus.
    if (holdOrigin && !holdOrigin.opened && holdOrigin.button === 2) {
      cancelPendingHold();
    }
    // Shift + Right-click acts as an explicit escape hatch to always open the host's native context menu
    if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
    const selCtx = extractRightSelectionContext(ev.target);
    if (selCtx) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      openRightSelectionContextMenu(selCtx, ev.clientX, ev.clientY);
      return;
    }
    if (settings.tabContextMenuEnabled !== false) {
      const tabTarget = extractNativeTabTargetFromEvent(ev.target);
      if (tabTarget) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        openTabContextMenu(tabTarget, ev.clientX, ev.clientY);
        return;
      }
    }
    const ctxTarget = extractContextTargetFromEvent(ev.target);
    if (!ctxTarget) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    openExplorerContextMenu(ctxTarget, ev.clientX, ev.clientY);
  }

  function onCaptureDragStart(ev) {
    if (destroyed) return;
    cancelPendingHold();
    let meta = extractLinkMetaFromTarget(ev.target);
    if (!isInsideRightContent(ev.target) && !meta) return;
    activeChatDragMeta = meta || null;
    if (!meta && activeIsDirectory) {
      const rowMeta = extractDirectoryRowMetaFromTarget(ev.target);
      if (rowMeta && !rowMeta.isDirectory) meta = rowMeta;
    }
    if (!meta) return;
    dragPayload = meta;
    try {
      ev.dataTransfer?.setData('application/x-anchorwheel-local-path', meta.path);
      ev.dataTransfer?.setData('text/aw-link', meta.path);
      ev.dataTransfer?.setData('text/plain', meta.path);
    } catch {}
  }

  function onCaptureDragOver(ev) {
    if (destroyed || !dragPayload) return;
    if (activeChatDragMeta && imageBoardInstance?.isClientPointOverStage?.(ev.clientX,ev.clientY)) {
      ev.preventDefault();
      imageBoardInstance.externalDragHover(ev.clientX,ev.clientY,{count:1,label:activeChatDragMeta.title});
      if (ev.dataTransfer) ev.dataTransfer.dropEffect='copy';
      return;
    }
    if (isInsideNativeTabBar(ev.target) || ev.target?.closest?.(`#${STRIP_ID}`)) {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      getNativeTabBar(getRightPaneColumn())?.setAttribute('data-aw-tabbar-dropzone', '1');
    }
  }

  function onCaptureDragLeave(ev) {
    const tabBar = getNativeTabBar(getRightPaneColumn());
    if (tabBar && !tabBar.contains(ev.relatedTarget)) tabBar.removeAttribute('data-aw-tabbar-dropzone');
  }

  function onCaptureDrop(ev) {
    const tabBar = getNativeTabBar(getRightPaneColumn());
    tabBar?.removeAttribute('data-aw-tabbar-dropzone');
    const overButton = ev.target?.closest?.('[data-aw-role="image-board-btn"]');
    const overBoard = imageBoardInstance?.isClientPointOverStage?.(ev.clientX,ev.clientY);
    if (!destroyed && activeChatDragMeta && (overButton || overBoard)) {
      ev.preventDefault(); ev.stopImmediatePropagation();
      const p=activeChatDragMeta.path, x=ev.clientX, y=ev.clientY;
      activeChatDragMeta=null;dragPayload=null;
      if (overButton) dropIntoBoardCentre(p);
      else void imageBoardInstance?.dropPathsAt([p],x,y);
      return;
    }
    if (destroyed || !dragPayload || !isInsideNativeTabBar(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    const dropped = dragPayload;
    dragPayload = null;
    if (!isSameFilePath(dropped.path, activeFilePath) || Boolean(dropped.isDirectory) !== activeIsDirectory) {
      teardownActiveFileOverlaysForSwitch();
    }
    openPathInNativeTab(dropped.path, { background: false, lineStart: dropped.lineStart, isDirectory: Boolean(dropped.isDirectory) });
    activeFilePath = dropped.path;
    activeIsDirectory = Boolean(dropped.isDirectory);
    void recordHistoryPush({ path: dropped.path, title: dropped.title, line: dropped.lineStart, isDirectory: Boolean(dropped.isDirectory) }).then(() => refreshState());
  }

  function onCaptureDragEnd() {
    activeChatDragMeta=null;
    imageBoardInstance?.externalDragHover?.(null);
    getNativeTabBar(getRightPaneColumn())?.removeAttribute('data-aw-tabbar-dropzone');
    dragPayload = null;
  }

  let holdTimer = null;
  let holdOrigin = null;
  let holdWheelActiveButton = -1;

  function cancelPendingHold() {
    clearTimeout(holdTimer);
    holdTimer = null;
    holdOrigin = null;
  }

  function onPointerCancel() {
    cancelPendingHold();
    if (holdWheelActiveButton !== -1) {
      holdWheelActiveButton = -1;
      closeAllNavigators();
    }
  }

  function onWindowBlurCancelHold() {
    cancelPendingHold();
  }

  function onVisibilityChangeCancelHold() {
    if (D.hidden) {
      cancelPendingHold();
      if (holdWheelActiveButton !== -1) {
        holdWheelActiveButton = -1;
        closeAllNavigators();
      }
    }
  }

  function openHoldWheelAtOrigin(origin) {
    if (isVideoFullscreenActive()) return false;
    let opened = false;
    if (origin.scope === 'main_chat') {
      if (!settings.mainChatLayoutWheelEnabled) return false;
      opened = openMainChatLayoutWheel(origin.x, origin.y, {
        holdMode: true,
        holdButton: origin.button,
        target: origin.target || null,
      });
    } else {
      const midMode = settings.middleMode || 'bilateral_wheel';
      if (midMode === 'off') return false;
      if (midMode === 'classic_wheel') {
        const target = getWheelTargetGroup();
        opened = target ? openClassicWheelForTarget(target, origin.x, origin.y, { holdMode: true, holdButton: origin.button }) : false;
      } else {
        const syncCtx = getSyncNavContext(navScopeOverride);
        if (!syncCtx?.current) return false;
        const usedCache = syncCtx === cachedNavContext;
        opened = openBilateralForContext(syncCtx, origin.x, origin.y, { holdMode: true, holdButton: origin.button });
        if (opened && !usedCache) {
          void fetchNavContext(navScopeOverride).then((fresh) => {
            if (fresh && bilateralInstance?.isOpen?.()) bilateralInstance.updateContext(fresh);
          });
        }
      }
    }
    if (opened) {
      holdWheelActiveButton = origin.button;
      if (origin.button === 1 || origin.button === 3 || origin.button === 4) {
        armSuppressAuxClick(260);
      } else if (origin.button === 2) {
        suppressNextContextMenu = true;
        clearTimeout(suppressCtxTimer);
        suppressCtxTimer = null;
      } else if (origin.button === 0) {
        suppressNextClick = true;
        clearTimeout(suppressClickTimer);
        suppressClickTimer = null;
      }
    }
    return opened;
  }

  function onPointerDown(ev) {
    if (destroyed) return;
    if (isVideoFullscreenActive()) return;
    lastPointerPos = { x: ev.clientX, y: ev.clientY };
    const trig = getWheelTriggerMeta();
    if (ev.button !== trig.button || !matchesWheelTriggerMod(ev, trig)) return;

    const inRight = isInsideRightContent(ev.target);
    let scope = '';

    if (inRight) {
      if (ev.target?.closest?.('[data-aw-owned="1"]')) {
        const allowPassthrough = Boolean(
          ev.target?.closest?.('[data-aw-wheel-passthrough="1"]') &&
          !ev.target?.closest?.('button, a, input, select, textarea, summary, label, .aw-doc-toolbar, .aw-doc-findbar, .aw-doc-sheetbar, .aw-doc-outline')
        );
        if (!allowPassthrough) return;
      }
      const midMode = settings.middleMode || 'bilateral_wheel';
      if (midMode === 'off') return;
      // Middle-click on links preserves background tab opening; modified left-click avoids hijacking links/controls
      if (ev.button === 1 && trig.modifier === 'none' && extractLinkMetaFromTarget(ev.target)) return;
      if (
        ev.button === 0 &&
        (extractLinkMetaFromTarget(ev.target) ||
          (activeIsDirectory && extractDirectoryRowMetaFromTarget(ev.target)) ||
          ev.target?.closest?.('button, a, input, select, textarea, summary, label, [data-aw-media-drag="1"]'))
      ) {
        return;
      }
      scope = 'right_doc';
    } else if (isEligibleMainChatWheelTarget(ev.target, ev.button, ev.clientX, ev.clientY, trig.modifier)) {
      scope = 'main_chat';
    } else {
      return;
    }

    if (ev.button !== 2) ev.preventDefault();

    const origin = {
      x: ev.clientX,
      y: ev.clientY,
      target: ev.target,
      button: trig.button,
      modifier: trig.modifier,
      dragPx: trig.dragPx,
      scope,
      opened: false,
      inRightContent: scope === 'right_doc',
      downAt: Date.now(),
    };
    holdOrigin = origin;
    holdTimer = setTimeout(() => {
      if (holdOrigin === origin && !origin.opened) {
        origin.opened = true;
        openHoldWheelAtOrigin(origin);
      }
    }, trig.holdMs);
  }

  function onPointerMove(ev) {
    if (!destroyed) {
      lastPointerPos = { x: ev.clientX, y: ev.clientY };
    }
    if (!holdOrigin || holdOrigin.opened) return;
    const threshold = Number(holdOrigin.dragPx || 8);
    if (Math.hypot(ev.clientX - holdOrigin.x, ev.clientY - holdOrigin.y) >= threshold) {
      clearTimeout(holdTimer);
      holdOrigin.opened = true;
      openHoldWheelAtOrigin(holdOrigin);
    }
  }

  function onPointerUp(ev) {
    const prevOrigin = holdOrigin;
    const wasHoldWheel = holdWheelActiveButton === ev.button || Boolean(prevOrigin && prevOrigin.opened && prevOrigin.button === ev.button);
    clearTimeout(holdTimer);
    holdOrigin = null;
    if (destroyed) return;

    if (wasHoldWheel) {
      holdWheelActiveButton = -1;
      if (ev.button === 2) {
        armSuppressContextMenu(280);
      } else if (ev.button === 1 || ev.button === 3 || ev.button === 4) {
        armSuppressAuxClick(220);
      } else if (ev.button === 0) {
        armSuppressClick(240);
      }
      ev.preventDefault();
      return;
    }

    if (ev.button === 3 || ev.button === 4) {
      const midMode = settings.middleMode || 'bilateral_wheel';
      const trig = getWheelTriggerMeta();
      const matchedSideWheel =
        trig.button === ev.button &&
        (prevOrigin?.button === ev.button || matchesWheelTriggerMod(ev, trig)) &&
        ((midMode !== 'off' && (prevOrigin?.inRightContent || isInsideRightContent(ev.target))) ||
          prevOrigin?.scope === 'main_chat' ||
          isEligibleMainChatWheelTarget(ev.target, ev.button, ev.clientX, ev.clientY, trig.modifier));
      if (matchedSideWheel) {
        ev.preventDefault();
        return;
      }
      ev.preventDefault();
      void stepHistory(ev.button === 3 ? 'back' : 'forward');
    }
  }

  function isEditableElement(rawEl) {
    const check = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.isContentEditable) return true;
      if (el.closest?.('[contenteditable="true"], [role="textbox"], [data-testid="agent-input-box"], .monaco-editor, .cm-editor, .ProseMirror, .aw-settings-modal, .aw-finder-modal')) {
        return true;
      }
      return false;
    };
    return check(rawEl) || check(D.activeElement);
  }

  function matchesTabHotkey(ev) {
    if (settings.tabTriggerEnabled === false || settings.tabMode === 'off') return false;
    const hk = settings.tabCustomHotkey || 'Tab';
    if (S?.matchesHotkeyEvent) return S.matchesHotkeyEvent(ev, hk);
    if (hk === 'Tab') {
      return ev.key === 'Tab' && !ev.altKey && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey;
    }
    return false;
  }

  function matchesCloseAllTabsHotkey(ev) {
    const hk = typeof settings.closeAllTabsHotkey === 'string' ? settings.closeAllTabsHotkey.trim() : '';
    if (!hk) return false;
    if (S?.matchesHotkeyEvent) return S.matchesHotkeyEvent(ev, hk);
    return false;
  }

  function updateRightPaneFocusTrack(rawTarget) {
    const el = rawTarget && rawTarget.nodeType === 1 ? rawTarget : rawTarget?.parentElement;
    if (!el) return;
    if (el.closest?.('[data-testid="agent-input-box"], .aw-settings-modal, .aw-finder-modal')) {
      lastFocusInRightPane = false;
      return;
    }
    if (
      el.closest?.(`#${DOC_OVERLAY_ID}, #${OVERLAY_ID}, #${IMAGE_BOARD_OVERLAY_ID}, #${EDITOR_OVERLAY_ID}, #${STRIP_ID}`) ||
      isInsideRightContent(el) ||
      isInsideNativeTabBar(el)
    ) {
      lastFocusInRightPane = true;
      return;
    }
    const col = getRightPaneColumn();
    if (col && col.contains(el)) {
      lastFocusInRightPane = true;
      return;
    }
    lastFocusInRightPane = false;
  }

  function isFocusInRightPreviewForFind(ev) {
    const t = ev?.target && ev.target.nodeType === 1 ? ev.target : ev?.target?.parentElement;
    const active = D.activeElement && D.activeElement.nodeType === 1 ? D.activeElement : null;
    const isForeignInput = (el) => {
      if (!el) return false;
      if (el.closest?.('.aw-doc-findbar')) return false;
      if (el.closest?.('[data-testid="agent-input-box"], .aw-settings-modal, .aw-finder-modal, .monaco-editor, .cm-editor, .ProseMirror')) {
        return true;
      }
      const tag = String(el.tagName || '').toUpperCase();
      if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) && !el.closest?.(`#${DOC_OVERLAY_ID}, #${OVERLAY_ID}, #${IMAGE_BOARD_OVERLAY_ID}`)) {
        return true;
      }
      return false;
    };
    if (isForeignInput(t) || isForeignInput(active)) return false;
    const inRightNode = (el) => {
      if (!el || el === D.body || el === D.documentElement) return false;
      if (el.closest?.(`#${DOC_OVERLAY_ID}, #${OVERLAY_ID}, #${IMAGE_BOARD_OVERLAY_ID}, #${STRIP_ID}`)) return true;
      const col = getRightPaneColumn();
      return Boolean(col && col.contains(el));
    };
    if (inRightNode(t) || inRightNode(active)) return true;
    return Boolean(lastFocusInRightPane);
  }

  function extractShortSelectionIn(container) {
    try {
      const sel = W.getSelection?.();
      if (!sel || sel.isCollapsed || !container) return '';
      if (!container.contains(sel.anchorNode)) return '';
      const txt = String(sel.toString() || '').trim();
      if (!txt || txt.length > 80 || /[\r\n]/.test(txt)) return '';
      return txt;
    } catch {
      return '';
    }
  }

  function ensureOverlayFindController(hostEl) {
    if (!hostEl || !W.AnchorWheelDocViewer?.createOverlayFindController) return null;
    if (overlayFindCtrl && overlayFindCtrl._hostEl === hostEl) return overlayFindCtrl;
    try { overlayFindCtrl?.destroy?.(); } catch {}
    const ctrl = W.AnchorWheelDocViewer.createOverlayFindController({
      document: D,
      getHostEl: () => hostEl,
      getSearchRoot: () => hostEl,
    });
    ctrl._hostEl = hostEl;
    overlayFindCtrl = ctrl;
    return ctrl;
  }

  function onCaptureFocusIn(ev) {
    if (destroyed) return;
    updateRightPaneFocusTrack(ev.target);
  }

  function onCaptureKeyDown(ev) {
    if (destroyed) return;
    if (
      (ev.ctrlKey || ev.metaKey) &&
      !ev.altKey &&
      !ev.shiftKey &&
      String(ev.key || '').toLowerCase() === 'f' &&
      !settingsModalInstance?.isOpen?.() &&
      !fileFinderModalInstance?.isOpen?.() &&
      !editorOverlayVisible &&
      (docOverlayVisible || encodingOverlayVisible || imageBoardOverlayVisible) &&
      isFocusInRightPreviewForFind(ev)
    ) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
      if (docOverlayVisible && docViewerInstance?.openFind) {
        const sel = extractShortSelectionIn(D.getElementById(DOC_OVERLAY_ID));
        docViewerInstance.openFind(sel);
        return;
      }
      const fallbackHost = encodingOverlayVisible
        ? D.getElementById(OVERLAY_ID)
        : imageBoardOverlayVisible
        ? D.getElementById(IMAGE_BOARD_OVERLAY_ID)
        : docOverlayVisible
        ? D.getElementById(DOC_OVERLAY_ID)
        : null;
      if (fallbackHost) {
        const ctrl = ensureOverlayFindController(fallbackHost);
        ctrl?.open?.(extractShortSelectionIn(fallbackHost));
        return;
      }
    }
    if (ev.key === 'Escape') {
      if (docViewerInstance?.isFindOpen?.() && isFocusInRightPreviewForFind(ev)) {
        ev.preventDefault();
        ev.stopPropagation();
        docViewerInstance.closeFind();
        return;
      }
      if (overlayFindCtrl?.isOpen?.() && isFocusInRightPreviewForFind(ev)) {
        ev.preventDefault();
        ev.stopPropagation();
        overlayFindCtrl.close();
        return;
      }
      if (W.AnchorWheelEntityActions?.isMenuOpen?.()) {
        ev.preventDefault();
        ev.stopPropagation();
        W.AnchorWheelEntityActions.closeMenu();
        return;
      }
      if (activePopoverName) {
        closePopover();
        return;
      }
    }
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target?.closest?.('[data-testid="more-actions-overflow"]')) {
      scheduleOverflowMenuEnhance({ retries: true });
    }
    if (isEditableElement(ev.target)) return;

    if (!isVideoFullscreenActive() && matchesCloseAllTabsHotkey(ev)) {
      const col = getRightPaneColumn();
      const colRect = col ? col.getBoundingClientRect() : null;
      if (col && colRect && colRect.width > 80) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        if (ev.repeat) return;
        closeNativeTabsBatch('all');
        return;
      }
    }

    if (!isVideoFullscreenActive() && matchesTabHotkey(ev)) {
      const col = getRightPaneColumn();
      const colRect = col ? col.getBoundingClientRect() : null;
      const rightPaneActive = Boolean(col && colRect && colRect.width > 80 && activeFilePath);
      if (isAnyTabNavigatorOpen() || rightPaneActive) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        if (ev.repeat) return;
        const isHoldAction = (settings.tabTriggerAction || 'toggle') === 'hold';
        triggerTabNavigator('', {
          holdMode: isHoldAction,
          holdHotkey: isHoldAction ? (settings.tabCustomHotkey || 'Tab') : '',
        });
        return;
      }
    }

    // Yield Alt+seek key to active media viewer when Alt seek tier is enabled
    const mediaAltYield = (() => {
      if (!ev.altKey || ev.ctrlKey || ev.shiftKey || ev.metaKey) return false;
      if (settings.mediaShortcutsEnabled === false || settings.mediaAuxShortcutsEnabled === false) return false;
      if (!(Number(settings.mediaSeekStepAlt ?? 150) > 0)) return false;
      const inMedia = Boolean(
        D.querySelector('.aw-video-stage[data-aw-fullscreen]') ||
          ev.target?.closest?.('.aw-media-stage') ||
          D.activeElement?.closest?.('.aw-media-stage')
      );
      if (!inMedia) return false;
      const backKey = settings.mediaSeekBackHotkey !== undefined ? settings.mediaSeekBackHotkey : 'ArrowLeft';
      const fwdKey = settings.mediaSeekFwdHotkey !== undefined ? settings.mediaSeekFwdHotkey : 'ArrowRight';
      if (S?.matchesMediaSeekKeyEvent) {
        return S.matchesMediaSeekKeyEvent(ev, backKey) === 'alt' || S.matchesMediaSeekKeyEvent(ev, fwdKey) === 'alt';
      }
      return ev.key === 'ArrowLeft' || ev.key === 'ArrowRight';
    })();
    if (mediaAltYield) return;

    if ((ev.altKey && ev.key === 'ArrowLeft') || (ev.metaKey && !ev.ctrlKey && !ev.altKey && ev.key === '[')) {
      ev.preventDefault();
      void stepHistory('back');
    } else if ((ev.altKey && ev.key === 'ArrowRight') || (ev.metaKey && !ev.ctrlKey && !ev.altKey && ev.key === ']')) {
      ev.preventDefault();
      void stepHistory('forward');
    }
  }

  function onDocClickClosePopover(ev) {
    if (!activePopoverName) return;
    const portal = D.getElementById(PORTAL_ID);
    const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
    if (portal && (path.includes(portal) || portal.contains(ev.target))) return;
    if (ev.target && ev.target.isConnected === false) return;
    if (ev.target?.closest?.('.aw-popover, [data-aw-owned="1"]')) return;
    closePopover();
  }

  function ensureStoreSubscription() {
    if (storeUnsubscribe || destroyed) return;
    try {
      const { browserCtx, reduxStore } = discoverHostBridge();
      if (reduxStore && typeof reduxStore.subscribe === 'function') {
        let lastPaneSnap = '';
        storeUnsubscribe = reduxStore.subscribe(() => {
          if (destroyed) return;
          const { pane } = getPaneSlice(reduxStore, browserCtx);
          if (reportPanes.size) readReportPane();
          if (
            settings.preventPreviewTabOverwrite !== false &&
            !promotingPreviewTabs &&
            Array.isArray(pane?.tabs) &&
            pane.tabs.some((t) => t?.isPreview === true)
          ) {
            if (!previewPromoteQueued) {
              previewPromoteQueued = true;
              queueMicrotask(() => {
                previewPromoteQueued = false;
                if (!destroyed) promotePreviewTabsInPane(reduxStore, browserCtx);
              });
            }
          }
          const curTab = Array.isArray(pane?.tabs) ? pane.tabs.find((t) => t.id === pane.activeTabId) : null;
          const snap = `${pane?.activeTabId || ''}|${pane?.tabs?.length || 0}|${curTab?.content?.type || ''}|${extractUriFromTab(curTab)}`;
          if (snap !== lastPaneSnap) {
            lastPaneSnap = snap;
            scheduleSync();
          }
        });
      }
    } catch {}
  }

  function boot() {
    sweepOrphanPreviewCards();
    ensureStyleTag();
    ensureSharedInstances();

    D.addEventListener('click', onCaptureClick, true);
    D.addEventListener('mousedown', onCaptureMouseDown, true);
    D.addEventListener('auxclick', onCaptureAuxClick, true);
    D.addEventListener('contextmenu', onCaptureContextMenu, true);
    installImageBoardChatDragBridge();
  D.addEventListener('dragstart', onCaptureDragStart, true);
    D.addEventListener('dragover', onCaptureDragOver, true);
    D.addEventListener('dragleave', onCaptureDragLeave, true);
    D.addEventListener('drop', onCaptureDrop, true);
    D.addEventListener('dragend', onCaptureDragEnd, true);
    D.addEventListener('pointerdown', onPointerDown, true);
    D.addEventListener('pointermove', onPointerMove, true);
    D.addEventListener('pointerup', onPointerUp, true);
    D.addEventListener('pointercancel', onPointerCancel, true);
    D.addEventListener('focusin', onCaptureFocusIn, true);
    W.addEventListener('blur', onWindowBlurCancelHold);
    D.addEventListener('visibilitychange', onVisibilityChangeCancelHold);
    W.addEventListener('keydown', onCaptureKeyDown, true);
    D.addEventListener('click', onDocClickClosePopover, false);

    ensureStoreSubscription();

    domObserver = new MutationObserver((mutations) => {
      if (destroyed) return;
      for (const m of mutations) {
        if (!m.addedNodes || !m.addedNodes.length) continue;
        for (const node of m.addedNodes) {
          if (node.nodeType !== 1 || node.getAttribute?.('data-aw-owned') === '1') continue;
          if (node.matches?.('[role="menu"]') || node.querySelector?.('[role="menu"]')) {
            scheduleOverflowMenuEnhance({ retries: false });
            break;
          }
        }
      }
      if (obsThrottle) return;
      obsThrottle = setTimeout(() => {
        obsThrottle = null;
        if (destroyed) return;
        ensureStoreSubscription();
        const tabKey = `${W.location?.pathname}|${W.location?.search}`;
        const col = getRightPaneColumn();
        const contentEl = getContentContainer(col);
        const strip = D.getElementById(STRIP_ID);
        if (col?.querySelector?.('[data-testid="more-actions-overflow"][aria-expanded="true"]')) {
          enhanceNativeOverflowMenus();
        }
        if (tabKey !== lastObservedTabKey) {
          lastObservedTabKey = tabKey;
          scheduleSync();
          return;
        }
        if (col && contentEl && (!strip || strip.parentElement !== col)) {
          scheduleSync();
          return;
        }
        if (editorOverlayVisible && contentEl) {
          const { mountParent } = resolveDocMountLayout(contentEl);
          const edOv = D.getElementById(EDITOR_OVERLAY_ID);
          if (edOv && edOv.parentElement === mountParent) {
            hideNativeContentSiblings(mountParent, new Set([EDITOR_OVERLAY_ID]));
          }
        } else if (imageBoardOverlayVisible && contentEl) {
          const { mountParent } = resolveDocMountLayout(contentEl);
          const bdOv = D.getElementById(IMAGE_BOARD_OVERLAY_ID);
          if (bdOv && bdOv.parentElement === mountParent) {
            hideNativeContentSiblings(mountParent, new Set([IMAGE_BOARD_OVERLAY_ID]));
          }
        } else if (docOverlayVisible && contentEl) {
          const { mountParent } = resolveDocMountLayout(contentEl);
          const docOv = D.getElementById(DOC_OVERLAY_ID);
          const curMetaObs = getActiveRichDocMeta();
          const keepMediaInPlace = Boolean(
            isMediaMeta(curMetaObs) && docOv && docOv.isConnected && contentEl.contains(docOv)
          );
          if (!docOv || (!keepMediaInPlace && docOv.parentElement !== mountParent)) {
            scheduleSync();
          } else {
            hideNativeContentSiblings(docOv.parentElement || mountParent, new Set([DOC_OVERLAY_ID]));
          }
        } else if (!docOverlayVisible && contentEl && getActiveRichDocMeta()?.autoRender) {
          const nextHostState = inspectHostFileViewState(contentEl);
          if (nextHostState !== lastHostPreviewState) {
            scheduleSync();
          }
        }
      }, 150);
    });
    domObserver.observe(D.body || D.documentElement, { childList: true, subtree: true });

    void refreshState();
  }

  W.__agAnchorWheel = {
    get version() {
      return bootMeta.version || BOOT.version || '';
    },
    getDebugState() {
      const col = getRightPaneColumn();
      const contentWrap = getContentContainer(col);
      const updState = getEffectiveUpdateState();
      return {
        version: bootMeta.version || BOOT.version || '',
        conversationId: lastConversationId || resolveConversationId(),
        activeFilePath,
        activeIsDirectory,
        dirChildCount: activeIsDirectory ? (cachedNavContext?.current?.children?.length || 0) : 0,
        docOverlayVisible,
        editorOverlayVisible,
        imageBoardOverlayVisible,
        activeDocFormat: lastRenderedDocData?.format || '',
        docOutlineCount: lastRenderedDocData?.outline?.length || 0,
        hostPreviewState: contentWrap ? inspectHostFileViewState(contentWrap) : 'missing',
        richDocAutoStrategy: settings.richDocAutoStrategy || 'auto_yield',
        mediaPreviewEnabled: settings.mediaPreviewEnabled !== false,
        mediaPreviewStrategy: settings.mediaPreviewStrategy || 'auto_yield',
        mediaPreviewQuality: settings.mediaPreviewQuality || 'balanced',
        explicitThemePanelScope: settings.explicitThemePanelScope || 'controls_only',
        sidebarPreviewLimitWidth: Boolean(settings.sidebarPreviewLimitWidth),
        videoWheelZoomEnabled: settings.videoWheelZoomEnabled !== false,
        uiClickMotionEnabled: Boolean(settings.uiClickMotionEnabled),
        ffmpegAvailable: Boolean(latestFfmpegStatus?.available),
        preventPreviewTabOverwrite: settings.preventPreviewTabOverwrite !== false,
        wheelTriggerButton: settings.wheelTriggerButton || 'middle',
        wheelTriggerModifier: settings.wheelTriggerModifier || 'none',
        wheelHoldSensitivity: settings.wheelHoldSensitivity || 'balanced',
        mainChatLayoutWheelEnabled: Boolean(settings.mainChatLayoutWheelEnabled),
        mainChatLayoutSlots: settings.mainChatLayoutSlots || null,
        tabCustomHotkey: settings.tabCustomHotkey || 'Tab',
        closeAllTabsHotkey: settings.closeAllTabsHotkey || '',
        tabTriggerAction: settings.tabTriggerAction || 'toggle',
        updateShouldNotify: updState.shouldNotify,
        updateIgnored: updState.isIgnored,
        ignoredUpdateVersion: settings.ignoredUpdateVersion || '',
        updatePushVisible: Boolean(D.getElementById(UPDATE_PUSH_ID)),
        conflictNoticeVisible: Boolean(D.getElementById(CONFLICT_NOTICE_ID)),
        conflictSummary: getMergedConflictReport()?.summary || null,
        activePopoverName,
        outlinkCount: activeFileLinks.outlinks?.length || 0,
        backlinkCount: activeFileLinks.backlinks?.length || 0,
        hasContentContainer: Boolean(contentWrap),
        contentContainerIndex: col ? Array.from(col.children).indexOf(contentWrap) : -1,
        wheelOpen: Boolean(wheelInstance?.isOpen?.()),
        bilateralOpen: Boolean(bilateralInstance?.isOpen?.()),
        layoutWheelOpen: Boolean(layoutWheelInstance?.isOpen?.()),
        aeTreeOpen: Boolean(aeTreeInstance?.isOpen?.()),
        settingsOpen: Boolean(settingsModalInstance?.isOpen?.()),
        fileFinderOpen: Boolean(fileFinderModalInstance?.isOpen?.()),
        entityMenuOpen: Boolean(W.AnchorWheelEntityActions?.isMenuOpen?.()),
        stripTier: lastStripTier,
      };
    },
    probeComposerTarget(payload = {}) {
      if (destroyed) return { ok: false, ready: false, reason: 'destroyed' };
      const reqCid = typeof payload === 'object' && payload ? String(payload.conversationId || '').trim() : '';
      const curCid = lastConversationId || resolveConversationId();
      const hasSpecificCid = Boolean(reqCid && reqCid !== 'default' && reqCid !== 'standalone');
      const matchesCid = hasSpecificCid ? Boolean(curCid && curCid === reqCid) : true;
      return {
        ok: true,
        ready: Boolean(!hasSpecificCid || matchesCid),
        matchesCid: Boolean(hasSpecificCid && curCid && curCid === reqCid),
        conversationId: curCid,
        hasFocus: Boolean(D.hasFocus?.()),
        visible: D.visibilityState !== 'hidden',
        hasComposer: Boolean(findHostChatComposer()),
      };
    },
    insertIntoChatComposer(payload = {}) {
      if (destroyed) return { ok: false, inserted: false, error: 'destroyed', reason: 'destroyed' };
      const text = typeof payload === 'string' ? payload : String(payload?.text || '');
      if (!text.trim()) return { ok: false, inserted: false, error: 'empty_text', reason: 'empty_text' };
      const reqCid = typeof payload === 'object' && payload ? String(payload.conversationId || '').trim() : '';
      const curCid = lastConversationId || resolveConversationId();
      if (
        reqCid &&
        reqCid !== 'default' &&
        reqCid !== 'standalone' &&
        curCid &&
        curCid !== 'default' &&
        curCid !== reqCid
      ) {
        return {
          ok: false,
          inserted: false,
          error: 'conversation_mismatch',
          reason: 'conversation_mismatch',
          conversationId: curCid,
        };
      }
      const inserted = insertTextIntoHostChatComposer(text);
      return {
        ok: true,
        inserted: Boolean(inserted),
        reason: inserted ? 'inserted' : 'no_composer_found',
        conversationId: curCid,
      };
    },
    openFileFinderModal,
    onBackendSync(payload) {
      if (destroyed || !payload) return;
      if (payload.settings) {
        settings = payload.settings;
        applyThemeToNativeNodes();
        const mCtrlSync = docViewerInstance?.getMediaController?.();
        mCtrlSync?.setVideoWheelZoomEnabled?.(settings.videoWheelZoomEnabled !== false);
        mCtrlSync?.setFullscreenConfig?.({
          videoFullscreenControlMode: settings.videoFullscreenControlMode,
          videoFullscreenStripPinned: settings.videoFullscreenStripPinned,
          videoFullscreenStripSide: resolveFsSideSetting(settings),
          videoFullscreenStripOffset: settings.videoFullscreenStripOffset,
          videoFullscreenToolbarCollapsed: settings.videoFullscreenToolbarCollapsed,
          videoFullscreenStripOpacity: settings.videoFullscreenStripOpacity,
          videoFullscreenScrubState: settings.videoFullscreenScrubState,
          videoFullscreenAnnotPanelLayout: settings.videoFullscreenAnnotPanelLayout,
        });
        mCtrlSync?.setMediaShortcutConfig?.({
          mediaShortcutsEnabled: settings.mediaShortcutsEnabled !== false,
          mediaPlayPauseHotkey:
            settings.mediaPlayPauseHotkey !== undefined ? settings.mediaPlayPauseHotkey : 'Space',
          mediaAuxShortcutsEnabled: settings.mediaAuxShortcutsEnabled !== false,
          mediaSeekBackHotkey: settings.mediaSeekBackHotkey,
          mediaSeekFwdHotkey: settings.mediaSeekFwdHotkey,
          mediaSeekUnit: settings.mediaSeekUnit,
          mediaSeekStepBase: settings.mediaSeekStepBase,
          mediaSeekStepShift: settings.mediaSeekStepShift,
          mediaSeekStepCtrl: settings.mediaSeekStepCtrl,
          mediaSeekStepAlt: settings.mediaSeekStepAlt,
          mediaFrameBackHotkey: settings.mediaFrameBackHotkey,
          mediaFrameFwdHotkey: settings.mediaFrameFwdHotkey,
          mediaFullscreenHotkey: settings.mediaFullscreenHotkey,
          mediaSpeedDownHotkey: settings.mediaSpeedDownHotkey,
          mediaSpeedUpHotkey: settings.mediaSpeedUpHotkey,
          mediaSpeedResetHotkey: settings.mediaSpeedResetHotkey,
        });
        const activeMetaSync = getActiveRichDocMeta();
        const manuallyForcedSync = Boolean(activeFilePath && docOverlayManualForceKey === normKey(activeFilePath));
        if (
          docOverlayVisible &&
          activeMetaSync &&
          (!isPreviewEnabledForMeta(activeMetaSync) ||
            (!manuallyForcedSync && getPreviewStrategyForMeta(activeMetaSync) === 'manual_only'))
        ) {
          closeDocOverlay({ dismiss: false });
        } else if (docOverlayVisible && docViewerInstance?.setPaperMode) {
          docViewerInstance.setPaperMode(Boolean(settings.richDocPaperMode));
          docViewerInstance.setLimitPreviewWidth?.(Boolean(settings.sidebarPreviewLimitWidth));
        }
      }
      if (payload.ffmpegStatus) {
        latestFfmpegStatus = payload.ffmpegStatus;
        settingsModalInstance?.updateFfmpegStatus?.(latestFfmpegStatus);
      }
      if (payload.updateInfo !== undefined) {
        latestUpdateInfo = payload.updateInfo;
      }
      if (payload.updateApplyState) {
        settingsModalInstance?.updateApplyProgress?.(payload.updateApplyState, payload.updateInfo || null);
      }
      if (payload.conflictReport) {
        latestBackendConflictReport = payload.conflictReport;
        settingsModalInstance?.updateConflictReport?.(getMergedConflictReport());
      }
      if (payload.session && (!payload.conversationId || payload.conversationId === resolveConversationId())) {
        session = payload.session;
      }
      applyNonDestructiveTabFolding();
      renderStrip();
      syncUpdatePushCard();
      void refreshPersistentNavigatorIfOpen();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(syncTimer);
      clearTimeout(holdTimer);
      clearTimeout(obsThrottle);
      clearTimeout(bgUpdateTimer);
      clearTimeout(bgConflictTimer);
      clearTimeout(rightClickProbeTimer);
      clearTimeout(docProbeTimer);
      clearTimeout(suppressAuxTimer);
      clearTimeout(suppressCtxTimer);
      clearTimeout(suppressClickTimer);
      if (menuEnhanceRaf) {
        cancelAnimationFrame(menuEnhanceRaf);
        menuEnhanceRaf = 0;
      }
      if (stripResizeRaf && typeof W.cancelAnimationFrame === 'function') {
        try { W.cancelAnimationFrame(stripResizeRaf); } catch {}
        stripResizeRaf = 0;
      }
      try { stripResizeObserver?.disconnect?.(); } catch {}
      stripResizeObserver = null;
      stripResizeObservedEl = null;
      W.AnchorWheelEntityActions?.closeMenu?.();
      for (const tid of menuEnhanceTimers) clearTimeout(tid);
      menuEnhanceTimers = [];
      syncTimer = null;
      holdTimer = null;
      obsThrottle = null;
      bgUpdateTimer = null;
      docProbeTimer = null;
      suppressAuxTimer = null;
      suppressCtxTimer = null;
      suppressClickTimer = null;
      lastPointerPos = null;
      for (const rec of pendingRpc.values()) {
        clearTimeout(rec.timer);
        try { rec.resolve({ ok: false, destroyed: true }); } catch {}
      }
      pendingRpc.clear();
      try { delete W[_rpcResolveName]; } catch {}
      if (_rpcResolveName !== '__agAnchorWheelResolve') {
        try { delete W.__agAnchorWheelResolve; } catch {}
      }
      try { storeUnsubscribe?.(); } catch {}
      storeUnsubscribe = null;
      domObserver?.disconnect?.();
      closeEditorOverlay({ restoreSiblings: false });
      teardownImageBoardChatDragBridge();
      closeImageBoardOverlay({ restoreSiblings: false });
      for (const emptyHost of D.querySelectorAll('[data-aw-owned="1"][data-aw-empty-host]')) emptyHost.remove();
      closeDocOverlay({ dismiss: false });
      stickyMdPreviewKeys.clear();
      docScrollMemory.clear();
      mdSnapshotCache.clear();
      closeAllNavigators();
      closeUpdatePushCard();
      closeConflictNoticeCard();
      settingsModalInstance?.close?.();
      fileFinderModalInstance?.destroy?.();
      fileFinderModalInstance = null;
      closePopover();
      try { overlayFindCtrl?.destroy?.(); } catch {}
      overlayFindCtrl = null;
      D.removeEventListener('focusin', onCaptureFocusIn, true);
      D.removeEventListener('click', onCaptureClick, true);
      D.removeEventListener('mousedown', onCaptureMouseDown, true);
      D.removeEventListener('auxclick', onCaptureAuxClick, true);
      D.removeEventListener('contextmenu', onCaptureContextMenu, true);
      D.removeEventListener('dragstart', onCaptureDragStart, true);
      D.removeEventListener('dragover', onCaptureDragOver, true);
      D.removeEventListener('dragleave', onCaptureDragLeave, true);
      D.removeEventListener('drop', onCaptureDrop, true);
      D.removeEventListener('dragend', onCaptureDragEnd, true);
      D.removeEventListener('pointerdown', onPointerDown, true);
      D.removeEventListener('pointermove', onPointerMove, true);
      D.removeEventListener('pointerup', onPointerUp, true);
      D.removeEventListener('pointercancel', onPointerCancel, true);
      W.removeEventListener('blur', onWindowBlurCancelHold);
      D.removeEventListener('visibilitychange', onVisibilityChangeCancelHold);
      W.removeEventListener('keydown', onCaptureKeyDown, true);
      D.removeEventListener('click', onDocClickClosePopover, false);
      for (const el of D.querySelectorAll('[data-aw-hidden-tab="1"]')) el.removeAttribute('data-aw-hidden-tab');
      for (const el of D.querySelectorAll('[data-aw-orig-hidden="1"]')) {
        el.style.display = el.getAttribute('data-aw-orig-disp') || '';
        el.removeAttribute('data-aw-orig-hidden');
        el.removeAttribute('data-aw-orig-disp');
      }
      for (const ifr of D.querySelectorAll('iframe[data-aw-paused-src]')) {
        const origSrc = ifr.getAttribute('data-aw-paused-src');
        ifr.removeAttribute('data-aw-paused-src');
        if (origSrc) ifr.setAttribute('src', origSrc);
      }
      for (const el of D.querySelectorAll('[data-aw-owned="1"]')) {
        try { el.remove(); } catch {}
      }
      sweepOrphanPreviewCards();
      try { D.getElementById(STYLE_ID)?.remove(); } catch {}
    },
  };

  boot();
})();
