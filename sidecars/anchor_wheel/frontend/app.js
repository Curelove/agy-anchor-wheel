(function () {
  'use strict';

  const qs = new URLSearchParams(window.location.search);
  const conversationId = window.sidecar?.conversationId || qs.get('conversationId') || 'default';
  const apiFetch = (url, opts) => (window.sidecar?.fetch ? window.sidecar.fetch(url, opts) : fetch(url, opts));

  const state = {
    settings: null,
    session: null,
    status: null,
    updateInfo: null,
    workspaceRoots: [],
    tabs: [],
    activeTabPath: '',
    currentDoc: null,
    currentLinks: { backlinks: [], outlinks: [] },
    navContext: null,
    navScopeOverride: '',
    activeTabNavMode: false,
    activePopover: null,
    dragPayload: null,
    docViewerInstance: null,
    imageBoardInstance: null,
    editorInstance: null,
    editorOpen: false,
  };

  const els = {
    topbar: document.getElementById('aw-topbar'),
    tabScroll: document.getElementById('aw-tab-scroll'),
    btnBack: document.getElementById('aw-btn-back'),
    btnForward: document.getElementById('aw-btn-forward'),
    btnUpdatePill: document.getElementById('aw-btn-update-pill'),
    updatePillLabel: document.getElementById('aw-update-pill-label'),
    btnFiles: document.getElementById('aw-btn-files'),
    btnFileFinder: document.getElementById('aw-btn-file-finder'),
    btnSettings: document.getElementById('aw-btn-settings'),
    breadcrumb: document.getElementById('aw-breadcrumb'),
    crumbText: document.getElementById('aw-crumb-text'),
    btnEdit: document.getElementById('aw-btn-edit'),
    editLabel: document.getElementById('aw-edit-label'),
    btnTree: document.getElementById('aw-btn-tree'),
    btnPinAnchor: document.getElementById('aw-btn-pin-anchor'),
    pinAnchorLabel: document.getElementById('aw-pin-anchor-label'),
    btnLinks: document.getElementById('aw-btn-links'),
    linksLabel: document.getElementById('aw-links-label'),
    btnReveal: document.getElementById('aw-btn-reveal'),
    revealLabel: document.getElementById('aw-reveal-label'),
    btnEncoding: document.getElementById('aw-btn-encoding'),
    encodingLabel: document.getElementById('aw-encoding-label'),
    encodingBanner: document.getElementById('aw-encoding-banner'),
    reader: document.getElementById('aw-reader'),
    popoverRoot: document.getElementById('aw-popover-root'),
  };

  const S = window.AnchorWheelNavShared;
  const ICONS = window.AnchorWheelUI.ICONS;
  let lastHostPrismTheme = '';
  const buildRawFileUrl = (p) =>
    `/api/file/raw?path=${encodeURIComponent(p)}&token=${encodeURIComponent(state.mediaToken || '')}`;
  const getDynamicCfg = () =>
    window.AnchorWheelSoundwave?.resolveWheelDynamicConfig
      ? window.AnchorWheelSoundwave.resolveWheelDynamicConfig(state.settings)
      : {
          enabled: Boolean(state.settings?.theme === 'soundwave' || state.settings?.wheelSoundwaveEnabled),
          level: state.settings?.theme === 'soundwave' || state.settings?.wheelSoundwaveEnabled ? 'full' : 'off',
          effect: state.settings?.wheelDynamicEffect || 'soundwave',
        };
  const isSoundwaveOn = () => Boolean(getDynamicCfg().enabled);
  const getEffectStyle = () => getDynamicCfg().effect;
  const getMotionLevel = () => getDynamicCfg().level;
  const getThemeSetting = () => state.settings?.theme || 'auto';
  const previewOpts = {
    document,
    mountRoot: document.body,
    fetchPreview: (p, o = {}) =>
      apiPost('/api/preview', { path: p, animated: o.animated ?? state.settings?.videoPreviewAnimated !== false }),
    getTheme: getThemeSetting,
    isSoundwaveEnabled: isSoundwaveOn,
    getEffectStyle,
    getMotionLevel,
    getDelayMs: () => state.settings?.hoverPreviewDelayMs ?? 250,
    getAnimated: () => state.settings?.videoPreviewAnimated !== false,
    isPreviewEnabled: () => state.settings?.hoverPreviewEnabled !== false,
    getHotkey: () => state.settings?.tabCustomHotkey || 'Tab',
    standaloneRawUrl: buildRawFileUrl,
  };
  const wheel = window.AnchorWheelUI.createRadialWheel(previewOpts);
  const bilateral = window.AnchorWheelBilateral.createBilateralWheel(previewOpts);
  const aeTree = window.AnchorWheelTree.createAeTree(previewOpts);
  const settingsModal = window.AnchorWheelSettingsModal.createSettingsModal({
    document,
    mountRoot: document.body,
    resolveHostTheme: () => lastHostPrismTheme,
  });
  const fileFinderModal = window.AnchorWheelFileFinder?.createFileFinderModal
    ? window.AnchorWheelFileFinder.createFileFinderModal({
        container: document.body,
        getTheme: () => {
          const t = state.settings?.theme || 'auto';
          return t === 'auto' ? lastHostPrismTheme || 'auto' : t;
        },
        getClickMotion: () => Boolean(state.settings?.uiClickMotionEnabled),
        searchFiles: async (params = {}) => {
          const sp = new URLSearchParams();
          if (params.category) sp.set('category', params.category);
          if (params.extensions) sp.set('extensions', params.extensions);
          if (params.onlyExisting !== undefined) sp.set('onlyExisting', params.onlyExisting ? '1' : '0');
          if (params.workspace) sp.set('workspace', params.workspace);
          if (params.timeRange) sp.set('timeRange', params.timeRange);
          if (params.query) sp.set('query', params.query);
          if (params.sortBy) sp.set('sortBy', params.sortBy);
          if (params.limit) sp.set('limit', String(params.limit));
          if (params.refresh) sp.set('refresh', '1');
          return apiGet(`/api/search-conversation-files?${sp.toString()}`);
        },
        onOpenFile: async (item) => {
          if (item?.path) await openFile(item.path, { inNewTab: true });
        },
        onOpenConversation: async (item) => {
          const cid = String(item?.conversationId || '').trim();
          if (!cid) return false;
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(cid);
          } catch {}
          showToast(`当前为独立工作台模式，已复制对话 ID：${cid}`);
          return false;
        },
        onRevealFile: async (item) => {
          if (item?.path) await revealInSystemExplorerUi(item.path);
        },
        getWorkspaceRoots: () => state.workspaceRoots || [],
        onQuoteFile: async (item, formatted) => {
          const quoteText =
            formatted ||
            window.AnchorWheelEntityActions?.formatEntityForComposer?.(
              { kind: 'file', path: item?.path || '', isDirectory: false },
              state.workspaceRoots || []
            ) ||
            '';
          if (!quoteText) return false;
          const res = await sendToComposerOrClipboard(quoteText, {
            okMsg: '已将引用追加填入对话输入框',
            fallbackMsg: '未连接宿主增强，已复制引用，可直接粘贴给 AI',
          });
          return Boolean(res?.ok);
        },
        onPinAnchor: async (item) => {
          if (!item?.path) return;
          const res = await apiPost('/api/session', {
            conversationId,
            op: 'pinAnchor',
            path: item.path,
            title: item.title || baseName(item.path),
            isDirectory: Boolean(item.isDirectory),
          });
          if (res?.ok && res.session) {
            state.session = res.session;
            updateSubbar();
            renderTabsBar();
            showToast(`已固定为母页：${baseName(item.path)}`);
          }
        },
        onContextMenuItem: (ent, _item, ev) => {
          if (!ev) return;
          openUnifiedEntityMenu(ent, ev.clientX, ev.clientY, { keepPopover: true });
        },
        onNotify: (msg) => showToast(msg),
      })
    : null;

  function normKey(p) {
    return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }

  function baseName(p) {
    const parts = String(p || '').split(/[\\/]/);
    return parts[parts.length - 1] || String(p || '');
  }

  function applyThemeFromSettings() {
    const t = state.settings?.theme || 'auto';
    if (t === 'auto') {
      if (lastHostPrismTheme) document.documentElement.setAttribute('data-aw-theme', lastHostPrismTheme);
      else document.documentElement.removeAttribute('data-aw-theme');
    } else {
      document.documentElement.setAttribute('data-aw-theme', t);
    }
    if (t !== 'auto' && state.settings?.explicitThemePanelScope === 'full_panel') {
      document.documentElement.setAttribute('data-aw-panel-scope', 'full_panel');
    } else {
      document.documentElement.removeAttribute('data-aw-panel-scope');
    }
    if (state.settings?.uiClickMotionEnabled === true) {
      document.documentElement.setAttribute('data-aw-click-motion', '1');
    } else {
      document.documentElement.removeAttribute('data-aw-click-motion');
    }
    if (state.settings?.sidebarPreviewLimitWidth === true) {
      document.documentElement.setAttribute('data-aw-limit-width', '1');
    } else {
      document.documentElement.removeAttribute('data-aw-limit-width');
    }
    fileFinderModal?.setClickMotion?.(Boolean(state.settings?.uiClickMotionEnabled));
  }

  function isVideoFullscreenActive() {
    return Boolean(document.fullscreenElement || document.querySelector('.aw-video-stage[data-aw-fullscreen]'));
  }

  function resolveFsSideSetting(s) {
    const side = s?.videoFullscreenStripSide;
    if (side === 'bottom' || side === 'top' || side === 'left' || side === 'right') return side;
    if (s?.videoFullscreenControlMode === 'side_strip') return 'right';
    return 'bottom';
  }

  window.addEventListener('message', (ev) => {
    if (ev.data?.type === 'ag-prism-workbench-sync') {
      const p = ev.data;
      const mapped = p.theme === 'light'
        ? (p.lightPreset === 'alabaster' ? 'alabaster' : 'crystal')
        : (p.palette === 'warm' || p.palette === 'claude' ? 'warm' : 'obsidian');
      lastHostPrismTheme = mapped;
      if (state.settings?.theme === 'auto') {
        document.documentElement.setAttribute('data-aw-theme', mapped);
      }
    }
  });

  async function apiGet(url) {
    const res = await apiFetch(url, { method: 'GET' });
    return res.json();
  }

  async function apiPost(url, body) {
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.json();
  }

  function getActiveGroup() {
    const groups = state.session?.groups || [];
    if (!groups.length) return null;
    return groups.find((g) => g.id === state.session.activeGroupId) || groups[0];
  }

  function findGroupByChildOrAnchor(filePath) {
    const k = normKey(filePath);
    for (const g of state.session?.groups || []) {
      if (normKey(g.anchorPath) === k) return { group: g, role: 'anchor' };
      if (g.children?.some((c) => normKey(c.path) === k)) return { group: g, role: 'child' };
    }
    return null;
  }

  function resolveRelativeTarget(rawTarget, sourceFilePath) {
    const clean = String(rawTarget || '').trim();
    if (!clean) return '';
    const lineSplit = /^(.*?)(?:#L(\d+)(?:-L?(\d+))?)?$/i.exec(clean);
    const pathPart = lineSplit ? lineSplit[1] : clean;
    const lineStart = lineSplit && lineSplit[2] ? Number(lineSplit[2]) : null;

    if (/^(?:file:\/\/\/|[A-Za-z]:[\\/]|\/(?!\/))/.test(pathPart)) {
      return { target: pathPart, lineStart };
    }
    // Try matching outlinks from currentLinks first (already resolved on backend!)
    const hit = (state.currentLinks?.outlinks || []).find(
      (o) => o.rawTarget === clean || o.rawTarget === pathPart
    );
    if (hit && hit.resolvedPath) {
      return { target: hit.resolvedPath, lineStart: lineStart || hit.lineStart || null };
    }
    // Fallback combine with source dir
    const sep = sourceFilePath.includes('\\') ? '\\' : '/';
    const dir = sourceFilePath.slice(0, Math.max(sourceFilePath.lastIndexOf('/'), sourceFilePath.lastIndexOf('\\')));
    const combined = dir ? `${dir}${sep}${pathPart}` : pathPart;
    return { target: combined, lineStart };
  }

  function syncHistoryButtons() {
    const hist = state.session?.history || { entries: [], index: -1 };
    els.btnBack.disabled = hist.index <= 0;
    els.btnForward.disabled = hist.index < 0 || hist.index >= hist.entries.length - 1;
  }

  function renderTabsBar() {
    const groups = state.session?.groups || [];
    const activeKey = normKey(state.activeTabPath);
    const foldedKeys = new Set();

    els.tabScroll.innerHTML = '';

    for (const grp of groups) {
      const aKey = normKey(grp.anchorPath);
      for (const ch of grp.children || []) foldedKeys.add(normKey(ch.path));

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'aw-anchor-pill';
      markBoardDraggable(pill,grp.anchorPath);
      pill.title = `本组母页：${grp.anchorPath}\n点击名称切回母页，点击数字呼出轮盘；可拖入链接归入本组`;
      if (aKey === activeKey) pill.style.borderColor = 'var(--aw-accent)';

      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = ICONS.anchor;
      iconWrap.style.color = 'var(--aw-accent)';

      const nameSpan = document.createElement('span');
      nameSpan.className = 'aw-anchor-pill-name';
      nameSpan.textContent = baseName(grp.anchorTitle || grp.anchorPath);

      const badge = document.createElement('span');
      badge.className = 'aw-count-badge';
      badge.textContent = String(grp.children?.length || 0);
      badge.title = '打开锚点轮盘';

      pill.appendChild(iconWrap);
      pill.appendChild(nameSpan);
      pill.appendChild(badge);

      pill.addEventListener('click', (ev) => {
        if (ev.target === badge) {
          ev.stopPropagation();
          const rect = badge.getBoundingClientRect();
          openWheelForGroup(grp, rect.left + rect.width / 2, rect.bottom + 140, false);
          return;
        }
        // If already viewing anchor, clicking pill opens wheel; otherwise jump back to anchor
        if (aKey === activeKey) {
          const rect = pill.getBoundingClientRect();
          openWheelForGroup(grp, rect.left + rect.width / 2, rect.bottom + 140, false);
        } else {
          void openFile(grp.anchorPath, { inNewTab: true, isDirectory: Boolean(grp.anchorIsDirectory) });
        }
      });

      // Drag-and-drop onto Priority Anchor Pill to adopt into this group
      pill.addEventListener('dragover', (e) => {
        e.preventDefault();
        pill.setAttribute('data-dragover', '1');
      });
      pill.addEventListener('dragleave', () => pill.removeAttribute('data-dragover'));
      pill.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        pill.removeAttribute('data-dragover');
        const linkPath = e.dataTransfer?.getData('text/aw-link') || state.dragPayload;
        if (linkPath) {
          const resolved = resolveRelativeTarget(linkPath, state.activeTabPath);
          void adoptAndOpen(resolved.target, grp.id, { openInForeground: true, lineStart: resolved.lineStart });
        }
      });

      els.tabScroll.appendChild(pill);
    }

    // Standalone ungrouped tabs (not folded inside an Anchor Group)
    for (const tab of state.tabs) {
      const k = normKey(tab.path);
      if (foldedKeys.has(k)) continue;
      if (groups.some((g) => normKey(g.anchorPath) === k)) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aw-tab-btn';
      btn.setAttribute('data-active', k === activeKey ? '1' : '0');
      btn.title = tab.path;
      markBoardDraggable(btn,tab.path);

      const label = document.createElement('span');
      label.className = 'aw-tab-name';
      label.textContent = baseName(tab.title || tab.path);
      if (tab.isDirectory) {
        const ico = document.createElement('span');
        ico.innerHTML = S.ICONS.folder;
        ico.style.display = 'inline-flex';
        ico.style.color = 'var(--aw-accent)';
        btn.appendChild(ico);
      }

      const closeBtn = document.createElement('span');
      closeBtn.className = 'aw-tab-close';
      closeBtn.innerHTML = ICONS.close;
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeStandaloneTab(tab.path);
      });

      btn.appendChild(label);
      btn.appendChild(closeBtn);
      btn.addEventListener('click', () => void openFile(tab.path, { inNewTab: true, isDirectory: Boolean(tab.isDirectory) }));
      els.tabScroll.appendChild(btn);
    }

    // If current tab is a folded child of a group, show a compact active-child chip next to its group
    const activeRel = findGroupByChildOrAnchor(state.activeTabPath);
    if (activeRel && activeRel.role === 'child') {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'aw-tab-btn';
      chip.setAttribute('data-active', '1');
      chip.title = `当前在组内子页：${state.activeTabPath}`;
      chip.innerHTML = `<span class="aw-tab-name">${baseName(state.activeTabPath)}</span>`;
      chip.addEventListener('click', () => {
        const rect = chip.getBoundingClientRect();
        openWheelForGroup(activeRel.group, rect.left + rect.width / 2, rect.bottom + 140, false);
      });
      els.tabScroll.appendChild(chip);
    }

    syncHistoryButtons();
  }

  function closeStandaloneTab(filePath) {
    const k = normKey(filePath);
    state.tabs = state.tabs.filter((t) => normKey(t.path) !== k);
    if (normKey(state.activeTabPath) === k) {
      const next = state.tabs[state.tabs.length - 1] || state.session?.groups?.[0];
      if (next) {
        void openFile(next.path || next.anchorPath, { skipHistory: true });
      } else {
        state.activeTabPath = '';
        state.currentDoc = null;
        renderHomeDesk();
      }
    }
    renderTabsBar();
  }

  function buildLiveTabsGroup() {
    const tabs = Array.isArray(state.tabs) ? state.tabs : [];
    const anchorPath = state.activeTabPath || tabs[0]?.path || '';
    if (!anchorPath) return null;
    const anchorKey = normKey(anchorPath);
    const children = tabs
      .filter((t) => normKey(t.path) !== anchorKey)
      .map((t) => ({ path: t.path, title: t.title || baseName(t.path) }));
    return {
      id: '__live_tabs__',
      anchorPath,
      anchorTitle: baseName(anchorPath),
      children,
    };
  }

  function getWheelTargetGroup() {
    const grp = getActiveGroup();
    if (grp) return { group: grp, isLiveFallback: false };
    const live = buildLiveTabsGroup();
    if (live) return { group: live, isLiveFallback: true };
    return null;
  }

  function openWheelForTarget(target, x, y, holdMode = false, holdButton = 1, extra = {}) {
    if (!target || !target.group) return;
    settingsModal.close();
    closePopover();
    bilateral.close();
    aeTree.close();
    const { group, isLiveFallback } = target;
    state.activeTabNavMode = Boolean(extra.fromTabMode && !holdMode);
    wheel.open({
      group,
      x,
      y,
      holdMode,
      holdButton,
      holdHotkey: extra.holdHotkey || '',
      persistOnScroll: Boolean(extra.persistOnScroll),
      closeOnSelect: holdMode || !extra.fromTabMode || Boolean(state.settings?.tabCloseOnSelect),
      sectors: state.settings?.wheelSectors || 8,
      hubTag: isLiveFallback ? '当前页' : '母页',
      isLiveFallback,
      emptyHint: isLiveFallback
        ? (group.children?.length ? '当前已打开标签' : '点击下方设为母页或点 MD 链接')
        : '点击文档内链接即可加入本组',
      onSelect: (picked) => {
        const keepNav = Boolean(extra.fromTabMode && !holdMode && !state.settings?.tabCloseOnSelect);
        void openFile(picked.path, {
          inNewTab: true,
          isDirectory: Boolean(picked.isDirectory),
          fromGroupId: isLiveFallback ? undefined : group.id,
          skipLineage: Boolean(picked.isAnchor),
          keepNavigator: keepNav,
        });
      },
      onToggleLock: isLiveFallback
        ? null
        : async (ch) => {
            const res = await apiPost('/api/session', { conversationId, op: 'toggleLock', groupId: group.id, path: ch.path });
            if (res.ok && res.session) {
              state.session = res.session;
              renderTabsBar();
              const refreshed = state.session.groups.find((g) => g.id === group.id);
              if (refreshed) wheel.updateGroup(refreshed);
            }
          },
      onRemoveChild: isLiveFallback
        ? null
        : async (ch) => {
            const res = await apiPost('/api/session', { conversationId, op: 'removeChild', groupId: group.id, path: ch.path });
            if (res.ok && res.session) {
              state.session = res.session;
              renderTabsBar();
              const refreshed = state.session.groups.find((g) => g.id === group.id);
              if (refreshed) wheel.updateGroup(refreshed);
            }
          },
      onPinCurrent: state.activeTabPath
        ? async () => {
            const isDir = Boolean(state.currentDoc?.isDirectory);
            const res = await apiPost('/api/session', {
              conversationId,
              op: 'pinAnchor',
              path: state.activeTabPath,
              title: (!isDir && state.currentLinks?.title) || baseName(state.activeTabPath),
              isDirectory: isDir,
            });
            if (res.ok && res.session) {
              state.session = res.session;
              updateSubbar();
              renderTabsBar();
              showToast(`已固定为母页：${baseName(state.activeTabPath)}`);
            }
          }
        : null,
      onShowOutlinks: state.activeTabPath ? () => openLinksPopover(els.btnLinks, 'outlinks') : null,
      onClose: () => {
        if (!aeTree.isOpen() && !bilateral.isOpen()) state.activeTabNavMode = false;
      },
    });
  }

  function openWheelForGroup(group, x, y, holdMode = false) {
    if (!group) return;
    openWheelForTarget({ group, isLiveFallback: false }, x, y, holdMode, 1);
  }

  function getSyncNavContext(scopeOverride = '') {
    const curIsDir = Boolean(state.currentDoc?.isDirectory);
    if (
      state.navContext &&
      normKey(state.navContext.activePath) === normKey(state.activeTabPath) &&
      Boolean(state.navContext.current?.isDirectory) === curIsDir &&
      (!scopeOverride || state.navContext.childSourceScope === scopeOverride)
    ) {
      return state.navContext;
    }
    return S.buildFallbackNavContext({
      session: state.session,
      settings: state.settings,
      activePath: state.activeTabPath,
      activeIsDirectory: curIsDir,
      activeLinks: state.currentLinks,
      openTabs: state.tabs,
      scopeOverride,
    });
  }

  async function refreshNavContext(scopeOverride = '') {
    if (!state.activeTabPath) return null;
    const res = await apiPost('/api/nav-context', {
      conversationId,
      path: state.activeTabPath,
      isDirectory: Boolean(state.currentDoc?.isDirectory),
      openTabs: state.tabs,
      scope: scopeOverride || state.navScopeOverride || '',
      workspaceRoots: state.workspaceRoots,
    });
    if (res && res.ok && res.current) {
      state.navContext = res;
      return res;
    }
    state.navContext = getSyncNavContext(scopeOverride);
    return state.navContext;
  }

  function openBilateralWheel(x, y, { holdMode = false, holdButton = 1, holdHotkey = '', persistOnScroll = false, fromTabMode = false, forcedContext = null } = {}) {
    const ctx = forcedContext || getSyncNavContext(state.navScopeOverride);
    if (!ctx?.current) return false;
    settingsModal.close();
    closePopover();
    wheel.close();
    aeTree.close();
    state.activeTabNavMode = Boolean(fromTabMode && !holdMode);
    bilateral.open({
      context: ctx,
      x,
      y,
      holdMode,
      holdButton,
      holdHotkey,
      persistOnScroll,
      closeOnSelect: fromTabMode ? Boolean(state.settings?.tabCloseOnSelect) : false,
      parentDirection: state.settings?.parentDirection || 'left',
      scope: state.navScopeOverride || ctx.childSourceScope || state.settings?.childSourceScope || 'opened_and_outlinks',
      onSelect: (picked) => {
        const keepNav = Boolean(fromTabMode && !holdMode && !state.settings?.tabCloseOnSelect);
        void openFile(picked.path, {
          inNewTab: true,
          isDirectory: Boolean(picked.isDirectory),
          lineStart: picked.lineStart || null,
          skipLineage: Boolean(picked.isParent || picked.isAnchor),
          keepNavigator: keepNav,
        });
      },
      onSwitchScope: async (nextScope) => {
        state.navScopeOverride = nextScope;
        const fresh = await refreshNavContext(nextScope);
        if (fresh) bilateral.updateContext(fresh);
      },
      onClose: () => {
        if (!aeTree.isOpen() && !wheel.isOpen()) state.activeTabNavMode = false;
      },
    });
    return true;
  }

  function openAeTree({ fromTabMode = true, holdMode = false, holdHotkey = '', forcedContext = null } = {}) {
    const ctx = forcedContext || getSyncNavContext(state.navScopeOverride);
    if (!ctx?.current) return false;
    settingsModal.close();
    closePopover();
    wheel.close();
    bilateral.close();
    state.activeTabNavMode = Boolean(fromTabMode && !holdMode);
    aeTree.open({
      context: ctx,
      anchorRect: els.reader?.getBoundingClientRect?.() || null,
      scope: state.navScopeOverride || ctx.childSourceScope || state.settings?.childSourceScope || 'opened_and_outlinks',
      closeOnSelect: Boolean(state.settings?.tabCloseOnSelect),
      holdMode,
      holdHotkey,
      onSelect: (picked) => {
        const keepNav = Boolean(fromTabMode && !holdMode && !state.settings?.tabCloseOnSelect);
        void openFile(picked.path, {
          inNewTab: true,
          isDirectory: Boolean(picked.isDirectory),
          lineStart: picked.lineStart || null,
          skipLineage: Boolean(picked.isParent || picked.isAnchor),
          keepNavigator: keepNav,
        });
      },
      onSwitchScope: async (nextScope) => {
        state.navScopeOverride = nextScope;
        const fresh = await refreshNavContext(nextScope);
        if (fresh) aeTree.updateContext(fresh);
      },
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
            lineStart: node.lineStart || null,
          },
          ev.clientX,
          ev.clientY,
          { keepTree: true }
        );
      },
      onClose: () => {
        if (!bilateral.isOpen() && !wheel.isOpen()) state.activeTabNavMode = false;
      },
    });
    return true;
  }

  function isAnyTabNavigatorOpen() {
    return Boolean(state.activeTabNavMode && (aeTree.isOpen() || bilateral.isOpen() || wheel.isOpen()));
  }

  let lastPointerPos = null;

  function triggerTabNavigator({ holdMode = false, holdHotkey = '' } = {}) {
    if (holdMode) {
      if (aeTree.isOpen() || bilateral.isOpen() || wheel.isOpen()) return true;
    } else if (isAnyTabNavigatorOpen()) {
      closeOverlays();
      return true;
    }
    const mode = state.settings?.tabMode || 'ae_tree';
    if (mode === 'off') return false;
    const readerRect = els.reader?.getBoundingClientRect?.() || null;
    const usePointer =
      holdMode &&
      lastPointerPos &&
      (!readerRect ||
        (lastPointerPos.x >= readerRect.left - 16 &&
          lastPointerPos.x <= readerRect.right + 16 &&
          lastPointerPos.y >= readerRect.top - 16 &&
          lastPointerPos.y <= readerRect.bottom + 16));
    const cx = usePointer ? lastPointerPos.x : window.innerWidth / 2;
    const cy = usePointer ? lastPointerPos.y : window.innerHeight / 2;

    if (mode === 'classic_wheel') {
      const t = getWheelTargetGroup();
      if (!t) return false;
      openWheelForTarget(t, cx, cy, holdMode, 1, {
        holdHotkey,
        persistOnScroll: !holdMode,
        fromTabMode: true,
      });
      return true;
    }
    const ok =
      mode === 'bilateral_wheel'
        ? openBilateralWheel(cx, cy, { holdMode, holdHotkey, persistOnScroll: !holdMode, fromTabMode: true })
        : openAeTree({ fromTabMode: true, holdMode, holdHotkey });
    void refreshNavContext(state.navScopeOverride).then((fresh) => {
      if (!fresh) return;
      if (aeTree.isOpen()) aeTree.updateContext(fresh);
      else if (bilateral.isOpen()) bilateral.updateContext(fresh);
    });
    return ok;
  }

  async function adoptAndOpen(targetPath, groupId, { openInForeground = true, lineStart = null, isDirectory = false } = {}) {
    if (!targetPath) return;
    const openerIsDir = Boolean(state.currentDoc?.isDirectory);
    const res = await apiPost('/api/session', {
      conversationId,
      op: 'adoptChild',
      groupId,
      anchorPath: state.activeTabPath,
      anchorIsDirectory: openerIsDir,
      directParentPath: state.activeTabPath,
      directParentTitle: (!openerIsDir && state.currentLinks?.title) || baseName(state.activeTabPath),
      directParentIsDirectory: openerIsDir,
      childPath: targetPath,
      childTitle: baseName(targetPath),
      childIsDirectory: Boolean(isDirectory),
    });
    if (res.ok && res.session) {
      state.session = res.session;
    }
    if (openInForeground) {
      await openFile(targetPath, { inNewTab: true, lineStart, isDirectory: Boolean(isDirectory), skipAdopt: true });
    } else {
      renderTabsBar();
      showToast(`已静默收入轮盘组：${baseName(targetPath)}`);
    }
  }

  function showToast(msg) {
    const existing = document.getElementById('aw-toast');
    if (existing) existing.remove();
    const t = document.createElement('div');
    t.id = 'aw-toast';
    t.style.cssText =
      'position:fixed;bottom:14px;right:14px;z-index:99999;padding:7px 12px;border-radius:8px;background:var(--aw-popover);border:1px solid var(--aw-card-border);box-shadow:var(--aw-shadow);font-size:12.5px;color:var(--aw-fg);';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }

  function closePopover() {
    els.popoverRoot.innerHTML = '';
    state.activePopover = null;
    window.AnchorWheelEntityActions?.closeMenu?.();
  }

  function getEffectiveThemeForMenu() {
    const t = state.settings?.theme || 'auto';
    return t === 'auto' ? lastHostPrismTheme || 'auto' : t;
  }

  function getWorkbenchExplorerLabels() {
    const ua = String(navigator?.platform || navigator?.userAgent || '');
    const isMac = /mac/i.test(ua);
    const isWin = /win/i.test(ua);
    if (isMac) {
      return {
        openDir: '在访达中打开',
        revealFile: '在访达中显示',
        openParentDir: '在访达中打开所在文件夹',
      };
    }
    if (isWin) {
      return {
        openDir: '在文件资源管理器中打开',
        revealFile: '在文件资源管理器中显示',
        openParentDir: '在文件资源管理器中打开所在文件夹',
      };
    }
    return {
      openDir: '在文件管理器中打开',
      revealFile: '在文件管理器中显示',
      openParentDir: '打开所在文件夹',
    };
  }

  async function copyPlainTextUi(txt, msg = '') {
    const lf = String(txt ?? '').replace(/\r\n?/g, '\n');
    const val = /win/i.test(String(navigator?.platform || navigator?.userAgent || ''))
      ? lf.replace(/\n/g, '\r\n')
      : lf;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(val);
        copied = true;
      }
    } catch {}
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.style.cssText = 'position:fixed;left:-9999px;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        copied = Boolean(document.execCommand('copy'));
        ta.remove();
      } catch {}
    }
    if (msg) showToast(msg);
    return copied;
  }

  async function sendToComposerOrClipboard(
    text,
    {
      okMsg = '已将引用追加填入对话输入框',
      fallbackMsg = '未连接宿主增强，已复制引用，可直接粘贴给 AI',
      silent = false,
    } = {}
  ) {
    const clean = String(text || '');
    if (!clean.trim()) return { ok: false, mode: 'empty' };
    try {
      const res = await apiPost('/api/composer/insert', { text: clean, conversationId });
      if (res?.ok && res?.inserted) {
        if (!silent && okMsg) showToast(okMsg);
        return { ok: true, mode: 'composer' };
      }
      if (res?.uncertain) {
        if (!silent) showToast('写入宿主输入框响应超时，请核对对话输入框是否已填入');
        return { ok: false, mode: 'uncertain' };
      }
    } catch {}
    const copied = await copyPlainTextUi(clean, '');
    if (!silent && fallbackMsg) showToast(copied ? fallbackMsg : clean);
    return { ok: copied, mode: 'clipboard' };
  }

  function openBgTabForEntity(ent) {
    const target = ent?.resolvedPath || ent?.path || '';
    if (!target) return;
    const isDirectory = Boolean(ent?.isDirectory);
    const rel = findGroupByChildOrAnchor(state.activeTabPath);
    const grpId = rel ? rel.group.id : getActiveGroup()?.id;
    if (grpId) {
      void adoptAndOpen(target, grpId, { openInForeground: false, isDirectory });
    } else {
      const targetKey = normKey(target);
      if (!state.tabs.some((t) => normKey(t.path) === targetKey)) {
        state.tabs.push({ path: target, title: ent?.title || baseName(target), isDirectory });
      }
      renderTabsBar();
      showToast(`已后台新建标签：${baseName(target)}`);
    }
  }

  function openUnifiedEntityMenu(entity, x, y, { keepPopover = false, keepTree = false } = {}) {
    if (!entity || !window.AnchorWheelEntityActions?.openEntityContextMenu) return false;
    if (!keepTree) {
      wheel.close();
      bilateral.close();
      aeTree.close();
    }
    if (!keepPopover && !keepTree) {
      closePopover();
    }
    const handle = window.AnchorWheelEntityActions.openEntityContextMenu({
      doc: document,
      entity,
      x,
      y,
      workspaceRoots: state.workspaceRoots || [],
      activeFilePath: state.activeTabPath || '',
      theme: getEffectiveThemeForMenu(),
      labels: getWorkbenchExplorerLabels(),
      handlers: {
        onQuoteToComposer: async (quoteText) => {
          await sendToComposerOrClipboard(quoteText);
        },
        onReveal: (p, rOpts) => void revealInSystemExplorerUi(p, rOpts || {}),
        onOpenParent: (p) => void revealInSystemExplorerUi(p, { preferDirectory: true }),
        onCopyPath: (p, title) => void copyPlainTextUi(p, `已复制路径：${title || baseName(p)}`),
        onCopyText: (txt, msg) => void copyPlainTextUi(txt, msg || '已复制'),
        onOpenTab: async (ent) => {
          if (!keepPopover) closePopover();
          const target = ent.resolvedPath || ent.path;
          if (!target) return;
          await openFile(target, {
            inNewTab: true,
            lineStart: ent.lineStart || null,
            isDirectory: Boolean(ent.isDirectory),
            keepNavigator: Boolean(keepTree),
          });
        },
        onOpenBgTab: (ent) => {
          openBgTabForEntity(ent);
        },
        onOpenParentTab: async (dirPath) => {
          if (!keepPopover) closePopover();
          if (dirPath) await openFile(dirPath, { inNewTab: true, isDirectory: true });
        },
        onOpenExternal: async (p) => {
          const r = await apiPost('/api/file/open-external', { path: p });
          if (r?.ok) showToast('已调用系统默认应用打开');
          else showToast(`外部打开失败：${r?.error || '未知错误'}`);
        },
        onSearchFileName: (name) => {
          closePopover();
          fileFinderModal?.open?.({ query: name, category: 'all', theme: getEffectiveThemeForMenu() });
        },
        onOpenConversation: async (ent) => {
          const cid = String(ent?.conversationId || '').trim();
          if (!cid) return;
          await copyPlainTextUi(cid, `当前为独立工作台模式，已复制对话 ID：${cid}`);
        },
        onPinAnchor: async (ent) => {
          const targetP = ent.resolvedPath || ent.path;
          if (!targetP) return;
          const res = await apiPost('/api/session', {
            conversationId,
            op: 'pinAnchor',
            path: targetP,
            title: ent.title || baseName(targetP),
            isDirectory: Boolean(ent.isDirectory),
          });
          if (res?.ok && res.session) {
            state.session = res.session;
            updateSubbar();
            renderTabsBar();
            showToast(`已固定为母页：${baseName(targetP)}`);
          }
        },
      },
    });
    return Boolean(handle);
  }

  function resolveMode2SelectionLines(sel) {
    if (!sel || sel.rangeCount === 0) return { lineStart: null, lineEnd: null };
    const findLine = (node) => {
      let el = node && node.nodeType === 1 ? node : node?.parentElement;
      for (let d = 0; d < 6 && el; d++, el = el.parentElement) {
        const attr =
          el.getAttribute?.('data-aw-line') ||
          el.getAttribute?.('data-line-number') ||
          el.getAttribute?.('data-line') ||
          '';
        if (/^\d+$/.test(attr)) return Number(attr);
      }
      return null;
    };
    const r = sel.getRangeAt(0);
    const sLine = findLine(r.startContainer);
    const eLine = findLine(r.endContainer);
    if (sLine && eLine) return { lineStart: Math.min(sLine, eLine), lineEnd: Math.max(sLine, eLine) };
    if (sLine || eLine) {
      const single = sLine || eLine;
      return { lineStart: single, lineEnd: single };
    }
    return { lineStart: null, lineEnd: null };
  }

  function extractMode2SelectionContext(rawEl) {
    if (state.settings?.rightPaneSelectionMenuEnabled === false) return null;
    const el = rawEl && rawEl.nodeType === 1 ? rawEl : rawEl?.parentElement;
    if (!el || !els.reader || !els.reader.contains(el)) return null;
    if (
      el.closest?.(
        'textarea, input, select, [contenteditable="true"], .aw-editor-shell, [data-aw-link], [data-aw-ref-key], a[href], .aw-dir-row, [data-open-path]'
      )
    ) {
      return null;
    }
    let sel = null;
    let selectedText = '';
    try {
      sel = window.getSelection?.() || null;
      selectedText = String(sel?.toString?.() || '');
    } catch {}
    if (!selectedText || !selectedText.trim()) return null;
    if (sel?.anchorNode && !els.reader.contains(sel.anchorNode)) return null;
    const { lineStart, lineEnd } = resolveMode2SelectionLines(sel);
    const endNode = sel?.focusNode || (sel?.rangeCount ? sel.getRangeAt(0)?.endContainer : null) || null;
    const coord = window.AnchorWheelEntityActions?.extractDocCoordinateFromNode
      ? window.AnchorWheelEntityActions.extractDocCoordinateFromNode(sel?.anchorNode || el, {
          filePath: state.activeTabPath || '',
          format: state.currentDoc?.format || '',
          forSelection: true,
          endNode,
        })
      : null;
    return {
      selectedText,
      filePath: state.activeTabPath || '',
      title: state.activeTabPath ? baseName(state.activeTabPath) : '当前工作台内容',
      lineStart,
      lineEnd,
      coord,
      canEdit: Boolean(
        state.activeTabPath &&
        !state.currentDoc?.isDirectory &&
        !state.currentDoc?.isBinary &&
        window.AnchorWheelEditor?.isEditableTextPath?.(state.activeTabPath)
      ),
    };
  }

  function openMode2SelectionContextMenu(selCtx, x, y) {
    if (!selCtx?.selectedText || !window.AnchorWheelEntityActions?.openSelectionContextMenu) return false;
    closeOverlays({ keepTabNavigator: false });
    const handle = window.AnchorWheelEntityActions.openSelectionContextMenu({
      doc: document,
      selCtx,
      x,
      y,
      workspaceRoots: state.workspaceRoots || [],
      theme: getEffectiveThemeForMenu(),
      handlers: {
        onQuoteToComposer: async (quoteText) => {
          await sendToComposerOrClipboard(quoteText, {
            okMsg: '已将选中内容与引用追加填入对话输入框',
            fallbackMsg: '未连接宿主增强，已复制选中引用，可直接粘贴给 AI',
          });
        },
        onCopyText: (txt, msg) => void copyPlainTextUi(txt, msg || '已复制选中文本'),
        onEditLocate: (ctx) => {
          void openWorkbenchEditor({
            initialLocate: {
              selectedText: ctx.selectedText,
              lineStart: ctx.lineStart,
              lineEnd: ctx.lineEnd,
            },
          });
        },
        onSearchFileName: (name) => {
          fileFinderModal?.open?.({ query: name, category: 'all', theme: getEffectiveThemeForMenu() });
        },
        onReveal: (p, rOpts) => void revealInSystemExplorerUi(p, rOpts || {}),
      },
    });
    return Boolean(handle);
  }

  function closeOverlays({ keepTabNavigator = false } = {}) {
    closePopover();
    if (!keepTabNavigator || !state.activeTabNavMode) {
      state.activeTabNavMode = false;
      wheel.close();
      bilateral.close();
      aeTree.close();
    }
    settingsModal.close();
    fileFinderModal?.close?.();
  }

  function updateSubbar() {
    if (!state.activeTabPath || !state.currentDoc) {
      els.crumbText.textContent = '未打开文件 · 请选择下方工作区文档或报告';
      els.crumbText.title = '';
      if (els.btnEdit) els.btnEdit.hidden = true;
      if (els.btnTree) els.btnTree.hidden = true;
      els.btnPinAnchor.hidden = true;
      els.btnLinks.hidden = true;
      if (els.btnReveal) els.btnReveal.hidden = true;
      els.btnEncoding.hidden = true;
      return;
    }

    els.crumbText.textContent = state.activeTabPath;
    els.crumbText.title = state.activeTabPath;
    if (els.btnTree) els.btnTree.hidden = false;

    const rel = findGroupByChildOrAnchor(state.activeTabPath);
    const isDir = Boolean(state.currentDoc?.isDirectory);
    const canEdit = Boolean(
      !isDir &&
      !state.currentDoc?.isBinary &&
      window.AnchorWheelEditor?.isEditableTextPath?.(state.activeTabPath)
    );
    if (els.btnEdit) {
      els.btnEdit.hidden = !canEdit;
      if (canEdit) {
        if (els.editLabel) els.editLabel.textContent = state.editorOpen ? '正在编辑' : '编辑';
        if (state.editorOpen) els.btnEdit.setAttribute('data-has-links', '1');
        else els.btnEdit.removeAttribute('data-has-links');
      }
    }
    const isMd = /\.(md|mdx|txt)$/i.test(state.activeTabPath);
    els.btnPinAnchor.hidden = !isMd && !isDir && !rel;
    if (rel && rel.role === 'anchor') {
      els.pinAnchorLabel.textContent = '取消固定母页';
      els.btnPinAnchor.setAttribute('data-has-links', '1');
    } else {
      els.pinAnchorLabel.textContent = '固定为母页';
      els.btnPinAnchor.removeAttribute('data-has-links');
    }

    const backCount = state.currentLinks?.backlinks?.length || 0;
    const outCount = isDir ? (state.currentDoc?.files?.length || 0) : (state.currentLinks?.outlinks?.length || 0);
    els.btnLinks.hidden = false;
    if (isDir) {
      els.linksLabel.textContent = backCount > 0 ? `被 ${backCount} 处引用 · ${outCount} 文件` : `目录 ${outCount} 文件`;
    } else {
      els.linksLabel.textContent = backCount > 0 ? `被 ${backCount} 份引用` : `文中链接 ${outCount}`;
    }
    if (backCount > 0) els.btnLinks.setAttribute('data-has-links', '1');
    else els.btnLinks.removeAttribute('data-has-links');

    if (els.btnReveal) {
      els.btnReveal.hidden = false;
      if (els.revealLabel) els.revealLabel.textContent = isDir ? '打开目录' : '打开位置';
      els.btnReveal.title = isDir
        ? `在系统文件资源管理器中打开文件夹\n${state.activeTabPath}`
        : `在系统文件资源管理器中定位当前文件\n${state.activeTabPath}`;
    }

    const enc = state.currentDoc.encoding || 'utf-8';
    els.btnEncoding.hidden = Boolean(state.currentDoc.isBinary || isDir || state.currentDoc.isRichDoc);
    els.encodingLabel.textContent = enc.toUpperCase();
    if (state.currentDoc.isNonUtf8 || state.currentDoc.mojibakeHint) {
      els.btnEncoding.setAttribute('data-warn', '1');
    } else {
      els.btnEncoding.removeAttribute('data-warn');
    }
  }

  function renderEncodingBanner(doc) {
    if (!doc || doc.isBinary || (!doc.isNonUtf8 && !doc.mojibakeHint)) {
      els.encodingBanner.hidden = true;
      els.encodingBanner.innerHTML = '';
      return;
    }
    els.encodingBanner.hidden = false;
    els.encodingBanner.innerHTML = `
      <span>已自动识别非 UTF-8 编码（<strong>${doc.encoding.toUpperCase()}</strong>，置信度 ${Math.round((doc.confidence || 0.8) * 100)}%）并无损解码显示。</span>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button type="button" id="aw-banner-switch-enc" class="aw-ghost-btn">切换编码</button>
        <button type="button" id="aw-banner-convert-utf8" class="aw-primary-btn">转为 UTF-8 保存（保留原备份）</button>
      </div>
    `;
    document.getElementById('aw-banner-switch-enc')?.addEventListener('click', (e) => {
      openEncodingPopover(e.currentTarget);
    });
    document.getElementById('aw-banner-convert-utf8')?.addEventListener('click', async () => {
      const res = await apiPost('/api/file/convert-utf8', {
        path: state.activeTabPath,
        encoding: doc.encoding,
        confirm: true,
      });
      if (res.ok) {
        showToast(res.alreadyUtf8 ? '当前已是 UTF-8' : '已转为 UTF-8 并保留 .bak.encoding 备份');
        await openFile(state.activeTabPath, { skipHistory: true });
      } else {
        showToast(`转换失败：${res.error || '未知错误'}`);
      }
    });
  }

  function scrollToLine(lineNo) {
    if (!lineNo) return;
    const target =
      els.reader.querySelector(`[data-aw-line="${lineNo}"]`) ||
      Array.from(els.reader.querySelectorAll('[data-aw-line]')).find(
        (el) => Number(el.getAttribute('data-aw-line')) >= lineNo
      );
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('aw-line-highlight');
      setTimeout(() => target.classList.remove('aw-line-highlight'), 1800);
    }
  }

  async function closeWorkbenchEditor({ reloadDoc = false } = {}) {
    if (!state.editorOpen) return;
    try { state.editorInstance?.destroy?.(); } catch {}
    state.editorInstance = null;
    state.editorOpen = false;
    els.reader.removeAttribute('data-aw-editor-mode');
    updateSubbar();
    if (reloadDoc && state.activeTabPath) {
      await openFile(state.activeTabPath, { skipHistory: true });
    } else if (state.currentDoc) {
      renderDocumentBody(state.currentDoc);
    }
  }

  async function openWorkbenchEditor({ initialLocate = null } = {}) {
    if (!state.activeTabPath || !window.AnchorWheelEditor?.mountTextEditor) return false;
    if (!window.AnchorWheelEditor.isEditableTextPath(state.activeTabPath)) {
      showToast('当前文件类型不支持直接作为文本编辑');
      return false;
    }
    if (state.editorOpen && state.editorInstance) {
      if (initialLocate) state.editorInstance.locateSelection?.(initialLocate);
      return true;
    }
    const res = await apiPost('/api/file/edit-open', { path: state.activeTabPath });
    if (!res?.ok) {
      showToast(res?.error || '无法打开编辑视图');
      return false;
    }
    try { state.docViewerInstance?.destroy?.(); } catch {}
    state.docViewerInstance = null;
    try { state.imageBoardInstance?.destroy?.(); } catch {}
    state.imageBoardInstance = null;
    try { state.editorInstance?.destroy?.(); } catch {}
    state.editorOpen = true;
    els.reader.removeAttribute('data-aw-doc-mode');
    els.reader.setAttribute('data-aw-editor-mode', '1');
    els.encodingBanner.hidden = true;
    updateSubbar();

    state.editorInstance = window.AnchorWheelEditor.mountTextEditor(els.reader, res, {
      initialLocate,
      onSave: (payload) => apiPost('/api/file/edit-save', payload),
      onReload: (p) => apiPost('/api/file/edit-open', { path: p }),
      onNotify: (msg) => showToast(msg),
      onCopyText: (txt, msg) => void copyPlainTextUi(txt, msg || '已复制到剪贴板'),
      onSendToAi: (promptText) =>
        void sendToComposerOrClipboard(promptText, {
          okMsg: '已将修改记录追加填入对话输入框',
          fallbackMsg: '未连接宿主增强，已复制修改记录，可直接粘贴到对话输入框',
        }),
      onExit: ({ saved }) => {
        void closeWorkbenchEditor({ reloadDoc: Boolean(saved || true) });
      },
    });
    return true;
  }

  async function openFile(rawPath, opts = {}) {
    closeOverlays({ keepTabNavigator: Boolean(opts.keepNavigator) });
    if (!rawPath) return;
    if (state.editorOpen) {
      if (state.editorInstance?.isDirty?.()) await state.editorInstance.flushIfValid?.();
      try { state.editorInstance?.destroy?.(); } catch {}
      state.editorInstance = null;
      state.editorOpen = false;
      els.reader.removeAttribute('data-aw-editor-mode');
    }

    const prevPath = state.activeTabPath;
    const prevIsDir = Boolean(state.currentDoc?.isDirectory);
    const prevTitle = (!prevIsDir && state.currentLinks?.title) || baseName(prevPath);

    // Save current scrollTop before leaving
    if (prevPath && !opts.skipHistory) {
      const curScrollTop = state.docViewerInstance?.getScrollEl?.()?.scrollTop ?? els.reader.scrollTop;
      await apiPost('/api/session', {
        conversationId,
        op: 'history',
        action: 'updateScroll',
        scrollTop: curScrollTop,
      });
    }

    const wantDir = Boolean(opts.isDirectory || /[\\/]$/.test(String(rawPath || '')));
    const ext = wantDir ? '' : (rawPath.split('.').pop()?.toLowerCase() || '');
    const isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'ico', 'avif'].includes(ext);
    const richDocMeta = !wantDir ? window.AnchorWheelDocViewer?.classifyDocPathClient?.(rawPath) : null;
    const isMediaStudioFile = Boolean(richDocMeta?.isVideo || richDocMeta?.isAudio);
    const wantRichDoc = Boolean(
      richDocMeta &&
      !isMediaStudioFile &&
      !opts.forceRawText &&
      (richDocMeta.autoRender || richDocMeta.mode2Only || (richDocMeta.optionalTable && !opts.overrideEncoding))
    );

    let doc;
    if (wantDir) {
      doc = await apiPost('/api/dir/list', { path: rawPath });
    } else if (isMediaStudioFile) {
      const prepared = await apiPost('/api/media/prepare', {
        path: rawPath,
        quality: state.settings?.mediaPreviewQuality || 'balanced',
      });
      if (prepared?.ok) {
        doc = { ...prepared, isRichDoc: true, isBinary: true };
      } else {
        doc = prepared;
      }
    } else if (isImage) {
      doc = { ok: true, path: rawPath, isMedia: true, mediaKind: 'image', isBinary: true };
    } else if (wantRichDoc) {
      const rendered = await apiPost('/api/doc/render', { path: rawPath });
      if (rendered?.ok) {
        doc = { ...rendered, isRichDoc: true, isBinary: Boolean(richDocMeta.isBinaryDoc) };
      } else if (richDocMeta.optionalTable) {
        doc = await apiPost('/api/file/read', { path: rawPath, encoding: opts.overrideEncoding || '' });
      } else {
        doc = rendered;
      }
    } else {
      doc = await apiPost('/api/file/read', {
        path: rawPath,
        encoding: opts.overrideEncoding || '',
      });
      if (!doc?.ok && /not a regular file/i.test(String(doc?.error || ''))) {
        const dirTry = await apiPost('/api/dir/list', { path: rawPath });
        if (dirTry?.ok) doc = dirTry;
      }
    }

    if (!doc || !doc.ok) {
      try { state.docViewerInstance?.destroy?.(); } catch {}
      state.docViewerInstance = null;
      try { state.imageBoardInstance?.destroy?.(); } catch {}
      state.imageBoardInstance = null;
      els.reader.removeAttribute('data-aw-doc-mode');
      els.reader.innerHTML = `<div class="aw-hero-card"><h3>无法打开文件</h3><p class="aw-hero-sub">${window.AnchorWheelMarkdown.esc(doc?.error || rawPath)}</p></div>`;
      return;
    }

    const resolvedPath = doc.path || rawPath;
    const resolvedIsDir = Boolean(doc.isDirectory);
    state.activeTabPath = resolvedPath;
    state.currentDoc = doc;

    if (prevPath && !opts.skipLineage && !opts.skipHistory && normKey(prevPath) !== normKey(resolvedPath)) {
      const lRes = await apiPost('/api/session', {
        conversationId,
        op: 'recordLineage',
        parentPath: prevPath,
        parentTitle: prevTitle,
        parentIsDirectory: prevIsDir,
        childPath: resolvedPath,
        childTitle: baseName(resolvedPath),
        childIsDirectory: resolvedIsDir,
      });
      if (lRes.ok && lRes.session) state.session = lRes.session;
    }

    // Register in standalone tabs if not already present
    const k = normKey(resolvedPath);
    if (!state.tabs.some((t) => normKey(t.path) === k)) {
      state.tabs.push({ path: resolvedPath, title: baseName(resolvedPath), isDirectory: resolvedIsDir });
    }

    // Touch child if inside a group
    if (opts.fromGroupId || findGroupByChildOrAnchor(resolvedPath)) {
      const sRes = await apiPost('/api/session', {
        conversationId,
        op: 'touchChild',
        groupId: opts.fromGroupId,
        path: resolvedPath,
      });
      if (sRes.ok && sRes.session) state.session = sRes.session;
    }

    // Record history
    if (!opts.skipHistory) {
      const hRes = await apiPost('/api/session', {
        conversationId,
        op: 'history',
        action: 'push',
        entry: {
          path: resolvedPath,
          title: baseName(resolvedPath),
          scrollTop: opts.restoreScrollTop || 0,
          line: opts.lineStart || null,
          isDirectory: resolvedIsDir,
        },
      });
      if (hRes.ok && hRes.session) state.session = hRes.session;
    }

    // Fetch backlinks & outlinks
    const wsQuery = state.workspaceRoots.join('|');
    const linksRes = await apiGet(
      `/api/backlinks?path=${encodeURIComponent(resolvedPath)}${wsQuery ? `&workspace=${encodeURIComponent(wsQuery)}` : ''}`
    );
    state.currentLinks = linksRes.ok ? linksRes : { backlinks: [], outlinks: [] };

    // Auto-anchor summary MD if enabled and >= 3 outlinks and not yet in any group
    if (
      !resolvedIsDir &&
      state.settings?.autoAnchorSummaryMd &&
      /\.(md|mdx|markdown)$/i.test(resolvedPath) &&
      (state.currentLinks.outlinks?.length || 0) >= 3 &&
      !findGroupByChildOrAnchor(resolvedPath)
    ) {
      const pRes = await apiPost('/api/session', {
        conversationId,
        op: 'pinAnchor',
        path: resolvedPath,
        title: state.currentLinks.title || baseName(resolvedPath),
      });
      if (pRes.ok && pRes.session) state.session = pRes.session;
    }

    renderEncodingBanner(doc);
    renderDocumentBody(doc, opts);
    updateSubbar();
    renderTabsBar();
    const freshCtx = await refreshNavContext(state.navScopeOverride);
    if (opts.keepNavigator && freshCtx && state.activeTabNavMode) {
      if (aeTree.isOpen()) aeTree.updateContext(freshCtx);
      else if (bilateral.isOpen()) bilateral.updateContext(freshCtx);
    }
  }

  function getWorkspaceRelativeDisplayPath(p) {
    const clean = String(p || '').trim().replace(/\\/g, '/');
    for (const r of state.workspaceRoots || []) {
      const normRoot = String(r || '').replace(/\\/g, '/').replace(/\/+$/, '');
      if (normRoot && clean.toLowerCase().startsWith(normRoot.toLowerCase() + '/')) {
        return clean.slice(normRoot.length + 1);
      }
    }
    return baseName(clean) || clean;
  }

  function boardDocumentOptions() {
    const quality = () => state.settings?.mediaPreviewQuality || 'balanced';
    const media = (path, q) => apiPost('/api/media/prepare', {path, quality:q || quality()});
    return {
      getCurrentFilePath: () => state.currentDoc?.path || state.activeTabPath || '',
      onPrepareHtml: path => apiPost('/api/html/prepare', {path}),
      onCaptureHtml: payload => apiPost('/api/html/capture',payload),
      onCardPreview: (path,opts) => apiPost('/api/board/card-preview',{path,isDirectory:opts?.isDirectory === true}),
      onReadFile: path => apiPost('/api/file/read',{path}),
      onRenderDoc: path => {
        const meta = window.AnchorWheelDocViewer?.classifyDocPathClient?.(path);
        return meta?.isVideo || meta?.isAudio ? media(path) : apiPost('/api/doc/render',{path,workspaceRoots:state.workspaceRoots || []});
      },
      onSearchConversationFiles: query => apiGet('/api/search-conversation-files?' + new URLSearchParams({query,onlyExisting:'1',limit:'40'})),
      onLoadAnnotations: (path,mediaKind) => apiPost('/api/media/annotations/load',{path,mediaKind}),
      onSaveAnnotations: payload => apiPost('/api/media/annotations/save',payload),
      getWorkspaceRoots: () => state.workspaceRoots || [],
      onRequestHiRes: path => apiPost('/api/doc/render-hires',{path}),
      onResolveMdRef: payload => apiPost('/api/md/resolve-ref',{...payload,workspaceRoots:state.workspaceRoots || []}),
      onSwitchMediaQuality:media, onPollVideoReady:(p,o)=>media(p,o?.quality),
      onReadMediaBlob:(path,mode)=>apiPost('/api/media/blob',{path,mode,quality:quality()}),
      onFetchWaveform:(path,opts)=>apiPost('/api/media/waveform',{path,...opts}),
      onFetchVideoSprite:(path,opts)=>apiPost('/api/media/sprite',{path,...opts}),
      onCaptureVideoFrame: p=>apiPost('/api/media/capture-frame',p),
      onDetectCuts:p=>apiPost('/api/media/cuts/detect',p),
      onCancelCuts:path=>apiPost('/api/media/cuts/cancel',{path}),
      onFetchCutStrip:p=>apiPost('/api/media/cuts/strip',p),
      onToast:showToast,
    };
  }

  function markBoardDraggable(el,path) {
    if (!path) return;
    el.draggable = true;
    el.addEventListener('dragstart', event => {
      event.dataTransfer?.setData('text/aw-link',path);
      event.dataTransfer?.setData('text/plain',path);
    });
  }

  function openImageBoardView(sourcePath, sourceType = 'auto', initialData = null) {
    if (!window.AnchorWheelImageBoard?.mountImageBoard || (!sourcePath && sourceType !== 'board')) return false;
    try { state.docViewerInstance?.destroy?.(); } catch {}
    state.docViewerInstance = null;
    try { state.imageBoardInstance?.destroy?.(); } catch {}
    state.imageBoardInstance = null;
    els.reader.setAttribute('data-aw-doc-mode', '1');
    state.imageBoardInstance = window.AnchorWheelImageBoard.mountImageBoard(els.reader, {
      ...boardDocumentOptions(),
      doc: document,
      sourcePath,
      sourceType,
      initialData: initialData && typeof initialData === 'object' ? initialData : null,
      portalRoot: document.body,
      themeHost: document.documentElement,
      maxImportBytes: 5.5 * 1024 * 1024,
      buildRawUrl: buildRawFileUrl,
      getDisplayPath: getWorkspaceRelativeDisplayPath,
      onResolveBoard: (params = {}) =>
        apiPost('/api/board/resolve', {
          path: params.path ?? sourcePath,
          sourceType: params.sourceType || sourceType,
          workspaceRoots: state.workspaceRoots || [],
          includeSiblings: Boolean(params.includeSiblings), includeAllFiles: params.includeAllFiles === true,
        }),
      onSaveLayout: (payload) => apiPost('/api/board/layout/save', payload),
      onResetLayout: (payload) => apiPost('/api/board/layout/reset', payload),
      onResolveItem: (input,opts) => apiPost('/api/board/resolve-item', { input, asFolderCard:opts?.asFolderCard === true }),
      onImportDrop: (payload) => apiPost('/api/board/import-drop', payload),
      onFetchThumb: (p, width = 320) => apiPost('/api/board/thumb', { path: p, width }),
      onSaveCapture: (payload) => apiPost('/api/board/save-capture', payload),
      onSendToAi: async (promptText, info = {}) => {
        const sent = await sendToComposerOrClipboard(promptText, { silent: true });
        if (info.kind === 'html_annot') return sent;
        const toComposer = sent.mode === 'composer';
        const copied = sent.ok && !toComposer;
        const cnt = Number(info.itemCount || info.count || 1);
        showToast(
          toComposer
            ? `已将 ${cnt} 条画板批注与截图路径填入对话输入框`
            : copied
            ? `未连接宿主增强，已复制 ${cnt} 条画板批注说明，可直接粘贴给 AI`
            : '已整理画板批注说明'
        );
        return sent;
      },
      onOpenFile: (p) => void openFile(p, { inNewTab: true }),
      onRevealPath: (p) => void revealInSystemExplorerUi(p),
      onClose: () => {
        try { state.imageBoardInstance?.destroy?.(); } catch {}
        state.imageBoardInstance = null;
        if (state.currentDoc) renderDocumentBody(state.currentDoc);
      },
      onNotify: (msg) => showToast(msg),
    });
    return true;
  }

  function renderDocumentBody(doc, opts = {}) {
    try { state.docViewerInstance?.destroy?.(); } catch {}
    state.docViewerInstance = null;
    try { state.imageBoardInstance?.destroy?.(); } catch {}
    state.imageBoardInstance = null;
    els.reader.removeAttribute('data-aw-doc-mode');

    if (doc.isRichDoc && window.AnchorWheelDocViewer) {
      els.reader.setAttribute('data-aw-doc-mode', '1');
      const isRawSwitchable =
        doc.format === 'html' ||
        doc.format === 'csv' ||
        doc.format === 'tsv' ||
        doc.format === 'jsonl' ||
        doc.format === 'ipynb' ||
        doc.format === 'eml' ||
        Boolean(doc.optionalTable) ||
        Boolean(doc.preferWhenRawCode);
      const isMediaFormat = doc.format === 'video' || doc.format === 'audio';
      state.docViewerInstance = window.AnchorWheelDocViewer.mountDocumentViewer(els.reader, doc, {
        ...boardDocumentOptions(),
        paperMode: Boolean(state.settings?.richDocPaperMode),
        limitPreviewWidth: Boolean(state.settings?.sidebarPreviewLimitWidth),
        pdfRawUrl: doc.format === 'pdf' ? buildRawFileUrl(doc.path) : '',
        rawLabel: isRawSwitchable ? '源码视图' : '',
        getDisplayPath: (p) => {
          const clean = String(p || '').trim().replace(/\\/g, '/');
          for (const r of state.workspaceRoots || []) {
            const normRoot = String(r || '').replace(/\\/g, '/').replace(/\/+$/, '');
            if (normRoot && clean.toLowerCase().startsWith(normRoot.toLowerCase() + '/')) {
              return clean.slice(normRoot.length + 1);
            }
          }
          return baseName(clean) || clean;
        },
        getTabHotkey: () => state.settings?.tabCustomHotkey || 'Tab',
        onTogglePaperMode: (nextPaper) => {
          state.settings = { ...(state.settings || {}), richDocPaperMode: Boolean(nextPaper) };
          void apiPost('/api/settings', { settings: { richDocPaperMode: Boolean(nextPaper) } });
        },
        onRequestHiRes: (p) => apiPost('/api/doc/render-hires', { path: p || doc.path }),
        mediaPreviewQuality: state.settings?.mediaPreviewQuality || 'balanced',
        onSwitchMediaQuality: isMediaFormat
          ? (p, q) => apiPost('/api/media/prepare', { path: p || doc.path, quality: q })
          : null,
        onSaveDefaultMediaQuality: isMediaFormat
          ? (q) => {
              state.settings = { ...(state.settings || {}), mediaPreviewQuality: q };
              void apiPost('/api/settings', { settings: { mediaPreviewQuality: q } });
              const lbl = q === 'fast' ? '极速流畅' : q === 'high' ? '原画高保真' : '均衡标准';
              showToast(`已将「${lbl}」设为全局默认音视频预览画质`);
            }
          : null,
        onPollVideoReady: isMediaFormat
          ? (p, qOpts) =>
              apiPost('/api/media/prepare', {
                path: p || doc.path,
                quality: qOpts?.quality || state.settings?.mediaPreviewQuality || 'balanced',
              })
          : null,
        onReadMediaBlob: isMediaFormat
          ? (p, mode) =>
              apiPost('/api/media/blob', {
                path: p || doc.path,
                mode: mode || '',
                quality: state.settings?.mediaPreviewQuality || 'balanced',
              })
          : null,
        onFetchWaveform: isMediaFormat
          ? (p, qOpts) =>
              apiPost('/api/media/waveform', {
                path: p || doc.path,
                quality: qOpts?.quality || state.settings?.mediaPreviewQuality || 'balanced',
              })
          : null,
        onFetchVideoSprite:
          doc.format === 'video'
            ? (p, qOpts) =>
                apiPost('/api/media/sprite', {
                  path: p || doc.path,
                  quality: qOpts?.quality || state.settings?.mediaPreviewQuality || 'balanced',
                })
            : null,
        onCaptureVideoFrame: doc.format === 'video' ? (payload) => apiPost('/api/media/capture-frame', payload) : null,
        onDetectCuts: doc.format === 'video' ? (payload) => apiPost('/api/media/cuts/detect', payload) : null,
        onCancelCuts: doc.format === 'video' ? (p) => apiPost('/api/media/cuts/cancel', { path: p || doc.path }) : null,
        onFetchCutStrip: doc.format === 'video' ? (payload) => apiPost('/api/media/cuts/strip', payload) : null,
        onOpenImageBoard: (p, st) => openImageBoardView(p || doc.path, st || 'markdown'),
        onLoadAnnotations: isMediaFormat || doc.format === 'html'
          ? (p, kind) => apiPost('/api/media/annotations/load', { path: p || doc.path, mediaKind: kind || doc.format })
          : null,
        onSaveAnnotations: isMediaFormat || doc.format === 'html'
          ? (payload) => apiPost('/api/media/annotations/save', payload)
          : null,
        saveAnnotationsBeaconUrl: isMediaFormat
          ? qs.get('token')
            ? `/api/media/annotations/save?token=${encodeURIComponent(qs.get('token'))}`
            : '/api/media/annotations/save'
          : '',
        onListAnnotations: isMediaFormat ? () => apiGet('/api/media/annotations/list?checkExists=1') : null,
        onRelinkAnnotations: isMediaFormat ? (payload) => apiPost('/api/media/annotations/relink', payload) : null,
        onDeleteAnnotations: isMediaFormat ? (recordId) => apiPost('/api/media/annotations/delete', { recordId }) : null,
        onUpdateFullscreenPrefs:
          doc.format === 'video'
            ? (patch) => {
                state.settings = { ...(state.settings || {}), ...patch };
                void apiPost('/api/settings', { settings: patch });
              }
            : null,
        videoWheelZoomEnabled: state.settings?.videoWheelZoomEnabled !== false,
        videoFullscreenControlMode:
          state.settings?.videoFullscreenControlMode === 'side_strip' ? 'side_strip' : 'bottom_bar',
        videoFullscreenStripPinned: Boolean(state.settings?.videoFullscreenStripPinned),
        videoFullscreenStripSide: resolveFsSideSetting(state.settings),
        videoFullscreenStripOffset: state.settings?.videoFullscreenStripOffset ?? 0.5,
        videoFullscreenToolbarCollapsed: Boolean(state.settings?.videoFullscreenToolbarCollapsed),
        videoFullscreenStripOpacity: state.settings?.videoFullscreenStripOpacity ?? 0.92,
        videoFullscreenScrubState: state.settings?.videoFullscreenScrubState || null,
        videoFullscreenAnnotPanelLayout: state.settings?.videoFullscreenAnnotPanelLayout || null,
        mediaShortcutsEnabled: state.settings?.mediaShortcutsEnabled !== false,
        mediaPlayPauseHotkey:
          state.settings?.mediaPlayPauseHotkey !== undefined ? state.settings.mediaPlayPauseHotkey : 'Space',
        mediaAuxShortcutsEnabled: state.settings?.mediaAuxShortcutsEnabled !== false,
        mediaSeekBackHotkey:
          state.settings?.mediaSeekBackHotkey !== undefined ? state.settings.mediaSeekBackHotkey : 'ArrowLeft',
        mediaSeekFwdHotkey:
          state.settings?.mediaSeekFwdHotkey !== undefined ? state.settings.mediaSeekFwdHotkey : 'ArrowRight',
        mediaSeekUnit: state.settings?.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames',
        mediaSeekStepBase: state.settings?.mediaSeekStepBase ?? 5,
        mediaSeekStepShift: state.settings?.mediaSeekStepShift ?? 1,
        mediaSeekStepCtrl: state.settings?.mediaSeekStepCtrl ?? 30,
        mediaSeekStepAlt: state.settings?.mediaSeekStepAlt ?? 150,
        mediaFrameBackHotkey:
          state.settings?.mediaFrameBackHotkey !== undefined ? state.settings.mediaFrameBackHotkey : 'Comma',
        mediaFrameFwdHotkey:
          state.settings?.mediaFrameFwdHotkey !== undefined ? state.settings.mediaFrameFwdHotkey : 'Period',
        mediaFullscreenHotkey:
          state.settings?.mediaFullscreenHotkey !== undefined ? state.settings.mediaFullscreenHotkey : '',
        mediaSpeedDownHotkey:
          state.settings?.mediaSpeedDownHotkey !== undefined ? state.settings.mediaSpeedDownHotkey : '',
        mediaSpeedUpHotkey:
          state.settings?.mediaSpeedUpHotkey !== undefined ? state.settings.mediaSpeedUpHotkey : '',
        mediaSpeedResetHotkey:
          state.settings?.mediaSpeedResetHotkey !== undefined ? state.settings.mediaSpeedResetHotkey : '',
        onGetFfmpegStatus: (force = false) => apiGet(`/api/ffmpeg/status${force ? '?force=1' : ''}`),
        onDownloadFfmpeg: () => apiPost('/api/ffmpeg/download', {}),
        onCancelFfmpegDownload: () => apiPost('/api/ffmpeg/cancel', {}),
        getWorkspaceRoots: () => state.workspaceRoots || [],
        onRevealPath: (p, rOpts) => void revealInSystemExplorerUi(p, rOpts || {}),
        onSearchFileName: (name) =>
          fileFinderModal?.open?.({ query: name, category: 'all', theme: getEffectiveThemeForMenu() }),
        onQuoteToComposer: async (quoteText) => {
          await sendToComposerOrClipboard(quoteText);
        },
        onContextMenuEntity: (ent, ev2) => {
          const keepPop = Boolean(ev2?.target?.closest?.('.aw-md-ref-popover, .aw-popover'));
          openUnifiedEntityMenu(ent, ev2.clientX, ev2.clientY, { keepPopover: keepPop });
        },
        onSendToAi: async (promptText, info = {}) => {
          const sent = await sendToComposerOrClipboard(promptText, { silent: true });
        if (info.kind === 'html_annot') return sent;
          const toComposer = sent.mode === 'composer';
          const copied = sent.ok && !toComposer;
          if (info.kind === 'cut_strip') {
            const fc = Number(info.frameCount || info.frames?.length || 0);
            const frameTxt = fc > 0 ? `${fc} 帧` : '当前';
            showToast(
              toComposer
                ? `已将${frameTxt}接缝对比图与时间码填入对话输入框`
                : copied
                ? `未连接宿主增强，已复制${frameTxt}接缝对比说明，可直接粘贴给 AI`
                : '已保存接缝对比图'
            );
          } else if (info.kind === 'video_annot') {
            showToast(
              toComposer
                ? `已将 ${info.frameCount || 1} 帧批注说明与截帧路径填入对话输入框`
                : copied
                ? `未连接宿主增强，已复制 ${info.frameCount || 1} 帧批注说明与截帧路径，可直接粘贴给 AI`
                : `已保存 ${info.frameCount || 1} 帧批注截帧`
            );
          } else if (info.kind === 'video_frame') {
            showToast(
              toComposer
                ? info.copiedImage
                  ? '已将截帧引用填入对话输入框，并复制画面到剪贴板'
                  : '已将截帧路径与帧号引用填入对话输入框'
                : info.copiedImage
                ? '已复制截帧画面，引用文本可直接粘贴给 AI'
                : copied
                ? '已复制截帧路径与帧号引用，可直接粘贴给 AI'
                : `截帧已保存：${info.capturePath || ''}`
            );
          } else {
            showToast(
              toComposer
                ? '已将时间点引用填入对话输入框'
                : copied
                ? '未连接宿主增强，已复制时间点引用，可直接粘贴给 AI'
                : promptText
            );
          }
        },
        onNotify: (msg) => showToast(msg),
        onOpenExternal: async (p) => {
          const r = await apiPost('/api/file/open-external', { path: p || doc.path });
          if (r?.ok) showToast('已调用系统默认应用打开');
          else showToast(`外部打开失败：${r?.error || '未知错误'}`);
        },
        onSwitchToRaw: isRawSwitchable
          ? () => void openFile(doc.path, { skipHistory: true, forceRawText: true })
          : null,
      });
      if (opts.restoreScrollTop) {
        requestAnimationFrame(() => {
          const sc = state.docViewerInstance?.getScrollEl?.();
          if (sc) sc.scrollTop = opts.restoreScrollTop;
        });
      }
      return;
    }

    if (doc.isDirectory) {
      const files = Array.isArray(doc.files) ? doc.files : [];
      const esc = window.AnchorWheelMarkdown.esc;
      let activeCat = 'all';
      const catCounts = new Map();
      const catLabels = new Map();
      for (const f of files) {
        const cid = f.categoryId || 'other';
        catCounts.set(cid, (catCounts.get(cid) || 0) + 1);
        catLabels.set(cid, f.categoryLabel || '其他');
      }
      const metaBadges = [`直属 ${doc.totalFiles ?? files.length} 个文件`];
      if (doc.truncated) metaBadges.push(`仅展示前 ${doc.maxFiles} 项`);
      if (doc.skippedSubdirCount > 0) metaBadges.push(`已略过 ${doc.skippedSubdirCount} 个子文件夹`);

      const filterDefs = [{ id: 'all', label: `全部 (${files.length})` }];
      const orderedRuleIds = [
        ...(Array.isArray(state.settings?.categoryRules) ? state.settings.categoryRules.map((r) => r.id) : []),
        'other',
      ];
      const addedCats = new Set();
      for (const cid of orderedRuleIds) {
        if (catCounts.has(cid) && !addedCats.has(cid)) {
          addedCats.add(cid);
          filterDefs.push({ id: cid, label: `${catLabels.get(cid)} (${catCounts.get(cid)})` });
        }
      }
      for (const [cid, count] of catCounts.entries()) {
        if (!addedCats.has(cid)) {
          filterDefs.push({ id: cid, label: `${catLabels.get(cid)} (${count})` });
        }
      }

      const renderDirList = () => {
        const listEl = els.reader.querySelector('#aw-dir-file-rows');
        if (!listEl) return;
        const shown = activeCat === 'all' ? files : files.filter((f) => (f.categoryId || 'other') === activeCat);
        const openKeySet = new Set(state.tabs.map((t) => normKey(t.path)));
        listEl.innerHTML = shown.length
          ? shown
              .map((f) => {
                const opened = openKeySet.has(normKey(f.path));
                const sz = S.formatBytes(f.sizeBytes);
                return `
                  <button type="button" class="aw-dir-row" data-aw-dir-file="${esc(f.path)}">
                    <span class="aw-dir-row-main">
                      ${S.pickIconForItem(f)}
                      <span class="aw-dir-row-name">${esc(f.name || baseName(f.path))}</span>
                      ${opened ? '<span class="aw-bi-dot" title="已打开标签"></span>' : ''}
                    </span>
                    <span class="aw-dir-row-right">
                      <span class="aw-link-row-badge">${esc(f.categoryLabel || '其他')}</span>
                      ${sz ? `<span>${esc(sz)}</span>` : ''}
                    </span>
                  </button>`;
              })
              .join('')
          : `<div class="aw-hero-card"><p class="aw-hero-sub">${
              files.length ? '当前分类下暂无文件。' : `当前文件夹暂无直属文件${doc.skippedSubdirCount ? `（已略过 ${doc.skippedSubdirCount} 个子文件夹）` : ''}。`
            }</p></div>`;

        for (const rowBtn of listEl.querySelectorAll('[data-aw-dir-file]')) {
          markBoardDraggable(rowBtn,rowBtn.getAttribute('data-aw-dir-file'));
          rowBtn.addEventListener('click', (ev) => {
            ev.preventDefault();
            const targetPath = rowBtn.getAttribute('data-aw-dir-file');
            if (!targetPath) return;
            const rel = findGroupByChildOrAnchor(state.activeTabPath);
            if (rel) {
              void adoptAndOpen(targetPath, rel.group.id, { openInForeground: true, isDirectory: false });
            } else {
              void openFile(targetPath, { inNewTab: true, isDirectory: false });
            }
          });
          rowBtn.addEventListener('auxclick', (ev) => {
            if (ev.button !== 1) return;
            ev.preventDefault();
            ev.stopPropagation();
            const targetPath = rowBtn.getAttribute('data-aw-dir-file');
            if (!targetPath) return;
            const rel = findGroupByChildOrAnchor(state.activeTabPath);
            const grpId = rel ? rel.group.id : getActiveGroup()?.id;
            if (grpId) {
              void adoptAndOpen(targetPath, grpId, { openInForeground: false, isDirectory: false });
            } else {
              const targetKey = normKey(targetPath);
              if (!state.tabs.some((t) => normKey(t.path) === targetKey)) {
                state.tabs.push({ path: targetPath, title: baseName(targetPath), isDirectory: false });
              }
              renderTabsBar();
              showToast(`已后台新建标签：${baseName(targetPath)}`);
            }
          });
          rowBtn.addEventListener('contextmenu', (ev) => {
            if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
            const targetPath = rowBtn.getAttribute('data-aw-dir-file');
            if (!targetPath) return;
            ev.preventDefault();
            ev.stopPropagation();
            openUnifiedEntityMenu(
              {
                kind: 'file',
                path: targetPath,
                resolvedPath: targetPath,
                title: baseName(targetPath),
                isDirectory: false,
                openable: true,
              },
              ev.clientX,
              ev.clientY
            );
          });
        }
      };

      const dirImgCount = files.filter((f) => /\.(?:png|jpe?g|webp|gif|bmp|avif|ico|svg)$/i.test(f.path || f.name || '')).length;
      els.reader.innerHTML = `
        <div class="aw-dir-view">
          <div class="aw-dir-header">
            <div class="aw-dir-title-wrap">${S.ICONS.folder}<h2 title="${esc(doc.path)}">${esc(doc.title || baseName(doc.path))}</h2></div>
            <div class="aw-dir-header-actions">
              <div class="aw-dir-meta">${metaBadges.map((b) => `<span class="aw-link-row-badge">${esc(b)}</span>`).join('')}</div>
              ${dirImgCount >= 2 ? `<button type="button" class="aw-status-pill" id="aw-dir-open-board" data-has-links="1" title="在图片画板中自由排布、缩放和对比当前目录的 ${dirImgCount} 张图片"><svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></svg><span>图片画板 (${dirImgCount})</span></button>` : ''}
              <button type="button" class="aw-status-pill" id="aw-dir-open-explorer" title="在系统文件资源管理器中打开此文件夹">${S.ICONS.folderOpen}<span>在资源管理器中打开</span></button>
            </div>
          </div>
          ${
            filterDefs.length > 2
              ? `<div class="aw-dir-filter-bar">${filterDefs
                  .map(
                    (f) =>
                      `<button type="button" class="aw-dir-filter-pill" data-aw-dir-cat="${esc(f.id)}" data-active="${f.id === activeCat ? '1' : '0'}">${esc(f.label)}</button>`
                  )
                  .join('')}</div>`
              : ''
          }
          <div class="aw-file-list" id="aw-dir-file-rows"></div>
        </div>
      `;

      for (const pill of els.reader.querySelectorAll('[data-aw-dir-cat]')) {
        pill.addEventListener('click', () => {
          activeCat = pill.getAttribute('data-aw-dir-cat') || 'all';
          for (const p2 of els.reader.querySelectorAll('[data-aw-dir-cat]')) {
            p2.setAttribute('data-active', p2.getAttribute('data-aw-dir-cat') === activeCat ? '1' : '0');
          }
          renderDirList();
        });
      }
      els.reader.querySelector('#aw-dir-open-board')?.addEventListener('click', () => {
        openImageBoardView(doc.path, 'directory');
      });
      els.reader.querySelector('#aw-dir-open-explorer')?.addEventListener('click', () => {
        void revealInSystemExplorerUi(doc.path);
      });
      renderDirList();
      els.reader.scrollTop = opts.restoreScrollTop || 0;
      return;
    }

    if (doc.isMedia) {
      const rawUrl = buildRawFileUrl(doc.path);
      const targetPath = doc.path;
      const esc = window.AnchorWheelMarkdown.esc;
      let cachedBoardData = null;
      els.reader.innerHTML = `
        <div class="aw-media-img-shell">
          <div class="aw-bd-entry-bar" id="aw-img-board-bar">
            <span class="aw-bd-entry-meta" id="aw-img-board-meta">${esc(baseName(doc.path))}</span>
            <button type="button" class="aw-status-pill" data-has-links="1" id="aw-img-open-board" title="在图片画板中自由缩放、排布或圈选此图">图片画板</button>
          </div>
          <div class="aw-media-frame"><img src="${rawUrl}" alt="${esc(baseName(doc.path))}" /></div>
        </div>`;
      els.reader.querySelector('#aw-img-open-board')?.addEventListener('click', () => {
        openImageBoardView(targetPath, 'image', cachedBoardData);
      });
      void apiPost('/api/board/resolve', { path: targetPath, sourceType: 'image' })
        .then((res) => {
          if (!res?.ok || state.currentDoc?.path !== targetPath) return;
          cachedBoardData = res;
          const metaEl = els.reader.querySelector('#aw-img-board-meta');
          if (metaEl && Number(res.siblingCount || 0) >= 2) {
            metaEl.textContent = `${baseName(targetPath)} · 同目录共 ${res.siblingCount} 张图片`;
          }
        })
        .catch(() => {});
      return;
    }

    const isMd = /\.(md|mdx|markdown)$/i.test(doc.path);
    if (isMd) {
      const refMap = {};
      for (const o of state.currentLinks?.outlinks || []) {
        const k = String(o?.rawTarget || '').trim();
        if (k && (!refMap[k] || (o.openable && !refMap[k].openable))) refMap[k] = o;
      }
      const hasRefMap = Object.keys(refMap).length > 0;
      const deadSet = new Set(
        (state.currentLinks?.outlinks || []).filter((o) => !o.exists).map((o) => o.rawTarget)
      );
      els.reader.innerHTML = `<div class="aw-bd-entry-bar" id="aw-md-board-bar" hidden></div><article class="aw-md-doc">${window.AnchorWheelMarkdown.renderMarkdown(doc.text, {
        deadSet,
        refMap: hasRefMap ? refMap : null,
      })}</article>`;
      if (/\.(?:png|jpe?g|webp|gif|bmp|avif|ico|svg)\b|!\[/i.test(String(doc.text || ''))) {
        const mdTargetPath = doc.path;
        void apiPost('/api/board/resolve', {
          path: mdTargetPath,
          sourceType: 'markdown',
          workspaceRoots: state.workspaceRoots || [],
        })
          .then((res) => {
            if (!res?.ok || (res.items?.length || 0) < 2 || state.currentDoc?.path !== mdTargetPath) return;
            const bar = els.reader.querySelector('#aw-md-board-bar');
            if (!bar) return;
            bar.hidden = false;
            bar.innerHTML = `
              <span class="aw-bd-entry-meta">本文引用了 ${res.items.length} 张本地图片</span>
              <button type="button" class="aw-status-pill" data-has-links="1" id="aw-md-open-board">图片画板 (${res.items.length})</button>
            `;
            bar.querySelector('#aw-md-open-board')?.addEventListener('click', () => {
              openImageBoardView(mdTargetPath, 'markdown', res);
            });
          })
          .catch(() => {});
      }

      const openResolvedLocalRef = (refInfo, { background = false, replaceCurrent = false } = {}) => {
        const target = refInfo?.resolvedPath || '';
        if (!target) return;
        const lineStart = refInfo.lineStart || null;
        const isDirectory = Boolean(refInfo.isDirectory);
        if (replaceCurrent) {
          void openFile(target, { lineStart, isDirectory });
          return;
        }
        const rel = findGroupByChildOrAnchor(state.activeTabPath);
        if (background) {
          const grpId = rel ? rel.group.id : getActiveGroup()?.id;
          if (grpId) {
            void adoptAndOpen(target, grpId, { openInForeground: false, isDirectory });
          } else {
            const targetKey = normKey(target);
            if (!state.tabs.some((t) => normKey(t.path) === targetKey)) {
              state.tabs.push({ path: target, title: baseName(target), isDirectory });
            }
            renderTabsBar();
            showToast(`已后台新建标签：${baseName(target)}`);
          }
          return;
        }
        if (rel) {
          void adoptAndOpen(target, rel.group.id, { openInForeground: true, lineStart, isDirectory });
        } else {
          void openFile(target, { inNewTab: true, lineStart, isDirectory });
        }
      };

      const activateMdRef = async (linkEl, { background = false, replaceCurrent = false } = {}) => {
        const rawRef = linkEl.getAttribute('data-aw-ref-key') || linkEl.getAttribute('data-aw-link') || '';
        const kind = linkEl.getAttribute('data-aw-ref-kind') || 'inline_path';
        if (!rawRef) return;
        let info = refMap[rawRef] || null;
        try {
          const live = await apiPost('/api/md/resolve-ref', {
            sourcePath: state.activeTabPath,
            rawTarget: rawRef,
            kind,
            workspaceRoots: state.workspaceRoots || [],
          });
          if (live?.ok && live.ref) {
            info = live.ref;
            refMap[rawRef] = info;
          }
        } catch {}
        if (info && info.openable && info.resolvedPath) {
          openResolvedLocalRef(info, { background, replaceCurrent });
          return;
        }
        if (info && !info.openable && window.AnchorWheelDocViewer?.openRefDiagnosticPopover) {
          const sourceLine = Number(linkEl.getAttribute('data-aw-ref-line')) || null;
          window.AnchorWheelDocViewer.openRefDiagnosticPopover(document, linkEl, info, {
            sourcePath: state.activeTabPath,
            sourceLine,
            getWorkspaceRoots: () => state.workspaceRoots || [],
            onQuoteToComposer: async (quoteText) => {
              await sendToComposerOrClipboard(quoteText);
            },
            onContextMenuEntity: (ent, ev2) => {
              openUnifiedEntityMenu(ent, ev2.clientX, ev2.clientY, { keepPopover: true });
            },
            onOpenLocalRef: (ri, ao) => openResolvedLocalRef(ri, { background: Boolean(ao?.background) }),
            onOpenExternal: async (p) => {
              const r = await apiPost('/api/file/open-external', { path: p });
              if (r?.ok) showToast('已调用系统默认应用打开');
              else showToast(`外部打开失败：${r?.error || '未知错误'}`);
            },
            onRevealPath: (p, rOpts) => void revealInSystemExplorerUi(p, rOpts || {}),
            onSearchFileName: (name) =>
              fileFinderModal?.open?.({ query: name, category: 'all', theme: getEffectiveThemeForMenu() }),
            onNotify: (msg) => showToast(msg),
            themeHost: document.documentElement,
          });
          return;
        }
        const resolved = resolveRelativeTarget(rawRef, state.activeTabPath);
        if (!resolved.target) return;
        openResolvedLocalRef(
          { resolvedPath: resolved.target, lineStart: resolved.lineStart, isDirectory: false },
          { background, replaceCurrent }
        );
      };

      // Bind non-overwriting link click, middle-click background queue, right-click unified menu, and dragstart
      for (const linkEl of els.reader.querySelectorAll('[data-aw-link], [data-aw-ref-key]')) {
        const rawRef = linkEl.getAttribute('data-aw-ref-key') || linkEl.getAttribute('data-aw-link');
        linkEl.addEventListener('dragstart', (ev) => {
          state.dragPayload = rawRef;
          ev.dataTransfer?.setData('text/aw-link', rawRef);
          ev.dataTransfer?.setData('text/plain', rawRef);
        });
        linkEl.addEventListener('click', (ev) => {
          ev.preventDefault();
          void activateMdRef(linkEl, {
            background: Boolean(ev.ctrlKey || ev.metaKey),
            replaceCurrent: Boolean(ev.altKey),
          });
        });
        linkEl.addEventListener('auxclick', (ev) => {
          if (ev.button !== 1) return;
          ev.preventDefault();
          ev.stopPropagation();
          void activateMdRef(linkEl, { background: true });
        });
        linkEl.addEventListener('contextmenu', (ev) => {
          if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
          if (!rawRef) return;
          ev.preventDefault();
          ev.stopPropagation();
          const cx = ev.clientX;
          const cy = ev.clientY;
          const kind = linkEl.getAttribute('data-aw-ref-kind') || 'inline_path';
          const sourceLine = Number(linkEl.getAttribute('data-aw-ref-line')) || null;
          if (/^https?:\/\//i.test(rawRef)) {
            openUnifiedEntityMenu(
              { kind: 'external_url', path: rawRef, rawTarget: rawRef, title: rawRef, openable: true },
              cx,
              cy
            );
            return;
          }
          void (async () => {
            let info = refMap[rawRef] || null;
            try {
              const live = await apiPost('/api/md/resolve-ref', {
                sourcePath: state.activeTabPath,
                rawTarget: rawRef,
                kind,
                workspaceRoots: state.workspaceRoots || [],
              });
              if (live?.ok && live.ref) {
                info = live.ref;
                refMap[rawRef] = info;
              }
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
                  sourcePath: state.activeTabPath,
                  sourceLine,
                  title: info.label || info.rawTarget || rawRef,
                },
                cx,
                cy
              );
              return;
            }
            const resolved = resolveRelativeTarget(rawRef, state.activeTabPath);
            if (resolved?.target) {
              openUnifiedEntityMenu(
                {
                  kind: 'file',
                  path: resolved.target,
                  resolvedPath: resolved.target,
                  title: baseName(resolved.target),
                  isDirectory: false,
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

      for (const copyBtn of els.reader.querySelectorAll('[data-aw-copy-code]')) {
        copyBtn.addEventListener('click', () => {
          const pre = copyBtn.closest('.aw-md-codewrap')?.querySelector('pre');
          const rawCode = String(pre?.textContent || '').replace(/\r\n?/g, '\n');
          const plainCode = /win/i.test(String(navigator?.platform || navigator?.userAgent || ''))
            ? rawCode.replace(/\n/g, '\r\n')
            : rawCode;
          if (plainCode && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(plainCode);
            copyBtn.textContent = '已复制';
            setTimeout(() => { copyBtn.textContent = '复制'; }, 1200);
          }
        });
      }
    } else {
      els.reader.innerHTML = window.AnchorWheelMarkdown.renderCodeLines(doc.text, opts.lineStart, opts.lineEnd);
    }

    if (opts.lineStart) {
      requestAnimationFrame(() => scrollToLine(opts.lineStart));
    } else if (opts.restoreScrollTop) {
      requestAnimationFrame(() => { els.reader.scrollTop = opts.restoreScrollTop; });
    } else {
      els.reader.scrollTop = 0;
    }
  }

  async function renderHomeDesk() {
    try { state.docViewerInstance?.destroy?.(); } catch {}
    state.docViewerInstance = null;
    try { state.imageBoardInstance?.destroy?.(); } catch {}
    state.imageBoardInstance = null;
    els.reader.removeAttribute('data-aw-doc-mode');
    updateSubbar();
    renderEncodingBanner(null);
    const wsQuery = state.workspaceRoots.join('|');
    const filesRes = await apiGet(`/api/files/tree?limit=30${wsQuery ? `&root=${encodeURIComponent(wsQuery)}` : ''}`);
    const files = filesRes.ok ? filesRes.files : [];
    const cdpOk = state.status?.cdp?.connected;

    const listHtml = files.length
      ? files
          .slice(0, 18)
          .map(
            (f) => `
          <button type="button" class="aw-link-row" data-open-path="${window.AnchorWheelMarkdown.esc(f.path)}">
            <div class="aw-link-row-top">
              <span class="aw-link-row-title" style="display:inline-flex;align-items:center;gap:6px">${S.pickIconForItem(f.path)}<span style="overflow:hidden;text-overflow:ellipsis">${window.AnchorWheelMarkdown.esc(f.title || f.name)}</span></span>
              <span class="aw-link-row-badge">${f.isArtifact ? '会话报告' : '工作区'}${f.outlinkCount ? ` · ${f.outlinkCount} 链` : ''}</span>
            </div>
            <div class="aw-link-row-snippet">${window.AnchorWheelMarkdown.esc(f.path)}</div>
          </button>`
          )
          .join('')
      : '<div class="aw-link-row-snippet">暂未扫描到 Markdown 或工程文件，请在上方直接输入路径打开，或在设置中添加额外目录。</div>';

    els.reader.innerHTML = `
      <div class="aw-home-desk">
        <section class="aw-hero-card">
          <div class="aw-hero-head">
            <img src="/logo.svg" alt="AnchorWheel Logo" />
            <div>
              <h1 class="aw-hero-title">锚点轮盘 · AnchorWheel</h1>
              <p class="aw-hero-sub">点击 MD 链接默认不覆盖原页，按住${S.esc(S.resolveWheelTriggerButton(state.settings).shortLabel)}或${state.settings?.tabTriggerAction === 'hold' ? '按住 ' : '按 '}${S.esc(S.formatHotkeyLabel ? S.formatHotkeyLabel(state.settings?.tabCustomHotkey || 'Tab') : (state.settings?.tabCustomHotkey || 'Tab'))} 随时呼出导览（${cdpOk ? '原生侧栏增强已在线' : '独立工作台运行中'}）</p>
            </div>
          </div>
          <div class="aw-open-bar">
            <input type="text" id="aw-quick-path" class="aw-input" placeholder="输入或粘贴本地文件或文件夹绝对路径（如 C:\\...\\report.md 或 /Users/.../report.md）后按回车打开" />
            <button type="button" id="aw-quick-open-btn" class="aw-primary-btn">打开</button>
          </div>
        </section>
        <div class="aw-section-title">
          <span>近期文档与 AI 会话报告</span>
          <button type="button" id="aw-rescan-btn" class="aw-ghost-btn" style="height:24px;padding:0 8px">重新扫描</button>
        </div>
        <div class="aw-file-list">${listHtml}</div>
      </div>
    `;

    document.getElementById('aw-quick-open-btn')?.addEventListener('click', () => {
      const val = document.getElementById('aw-quick-path')?.value?.trim();
      if (val) void openFile(val, { inNewTab: true });
    });
    document.getElementById('aw-quick-path')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const val = e.currentTarget.value.trim();
        if (val) void openFile(val, { inNewTab: true });
      }
    });
    document.getElementById('aw-rescan-btn')?.addEventListener('click', async () => {
      await apiPost('/api/index/rescan', { force: true, workspaceRoots: state.workspaceRoots });
      await renderHomeDesk();
    });
    for (const btn of els.reader.querySelectorAll('[data-open-path]')) {
      btn.addEventListener('click', () => {
        void openFile(btn.getAttribute('data-open-path'), { inNewTab: true });
      });
      btn.addEventListener('contextmenu', (ev) => {
        if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
        const p = btn.getAttribute('data-open-path');
        if (!p) return;
        ev.preventDefault();
        ev.stopPropagation();
        openUnifiedEntityMenu(
          {
            kind: 'file',
            path: p,
            resolvedPath: p,
            title: baseName(p),
            isDirectory: false,
            openable: true,
          },
          ev.clientX,
          ev.clientY
        );
      });
    }
  }

  function positionPopover(pop, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(370, vw - 20);
    const left = Math.max(10, Math.min(vw - width - 10, rect.right - width));
    const top = Math.min(vh - 120, rect.bottom + 6);
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }

  function openLinksPopover(anchorEl, initialTab = '') {
    wheel.close();
    if (state.activePopover === 'links' && !initialTab) {
      closePopover();
      return;
    }
    closePopover();
    state.activePopover = 'links';

    const pop = document.createElement('div');
    pop.className = 'aw-popover';
    pop.addEventListener('click', (ev) => ev.stopPropagation());
    pop.addEventListener('mousedown', (ev) => ev.stopPropagation());

    const isDirMode = Boolean(state.currentDoc?.isDirectory);
    const backInit = state.currentLinks?.backlinks || [];
    const dirInit = isDirMode && Array.isArray(state.currentDoc?.files) ? state.currentDoc.files : [];
    const outInit = isDirMode ? dirInit : (state.currentLinks?.outlinks || []);
    const secondLabel = isDirMode ? '目录文件' : '文中链接';
    let currentTab = initialTab || (isDirMode ? (dirInit.length > 0 ? 'outlinks' : 'backlinks') : backInit.length > 0 ? 'backlinks' : outInit.length > 0 ? 'outlinks' : 'backlinks');
    let filterText = '';

    pop.innerHTML = `
      <div class="aw-popover-head">
        <div class="aw-tabs-seg" style="flex:1">
          <button type="button" data-ltab="backlinks" data-active="${currentTab === 'backlinks' ? '1' : '0'}">反向引用 (${backInit.length})</button>
          <button type="button" data-ltab="outlinks" data-active="${currentTab === 'outlinks' ? '1' : '0'}">${secondLabel} (${outInit.length})</button>
        </div>
        <button type="button" class="aw-tray-btn" id="aw-pop-close">${ICONS.close}</button>
      </div>
      <div class="aw-popover-filter" hidden>
        <input type="text" class="aw-input" id="aw-pop-link-filter" placeholder="筛选文件名或路径..." />
      </div>
      <div class="aw-popover-body"></div>
    `;

    const filterWrap = pop.querySelector('.aw-popover-filter');
    const filterInput = pop.querySelector('#aw-pop-link-filter');
    const bodyEl = pop.querySelector('.aw-popover-body');

    const renderBody = () => {
      const back = state.currentLinks?.backlinks || [];
      const dirFiles = isDirMode && Array.isArray(state.currentDoc?.files) ? state.currentDoc.files : [];
      const out = isDirMode ? dirFiles : (state.currentLinks?.outlinks || []);
      for (const tabBtn of pop.querySelectorAll('[data-ltab]')) {
        const key = tabBtn.getAttribute('data-ltab');
        tabBtn.setAttribute('data-active', currentTab === key ? '1' : '0');
        tabBtn.textContent = key === 'backlinks' ? `反向引用 (${back.length})` : `${secondLabel} (${out.length})`;
      }
      const list = currentTab === 'backlinks' ? back : out;
      if (filterWrap) {
        filterWrap.hidden = list.length <= 8;
      }
      const q = filterText.trim().toLowerCase();

      if (currentTab === 'backlinks') {
        const filtered = q
          ? back.filter(
              (b) =>
                String(b.sourceTitle || '').toLowerCase().includes(q) ||
                String(b.sourcePath || '').toLowerCase().includes(q) ||
                String(b.snippet || '').toLowerCase().includes(q)
            )
          : back;
        bodyEl.innerHTML = filtered.length
          ? filtered
              .map(
                (b) => `
              <button type="button" class="aw-link-row" data-jump-path="${window.AnchorWheelMarkdown.esc(b.sourcePath)}" data-jump-line="${b.line}" data-jump-dir="0">
                <div class="aw-link-row-top">
                  <span class="aw-link-row-title">${window.AnchorWheelMarkdown.esc(b.sourceTitle)}</span>
                  <span class="aw-link-row-badge">${b.isArtifact ? '报告' : '工作区'} · L${b.line}</span>
                </div>
                <div class="aw-link-row-snippet">${window.AnchorWheelMarkdown.esc(b.snippet)}</div>
              </button>`
              )
              .join('')
          : `<div class="aw-link-row-snippet">${back.length ? '无匹配的反向引用记录。' : '暂未发现其他 Markdown 文档引用当前位置。'}</div>`;
      } else if (isDirMode) {
        const filtered = q
          ? dirFiles.filter(
              (f) =>
                String(f.name || f.title || '').toLowerCase().includes(q) ||
                String(f.categoryLabel || '').toLowerCase().includes(q) ||
                String(f.path || '').toLowerCase().includes(q)
            )
          : dirFiles;
        bodyEl.innerHTML = filtered.length
          ? filtered
              .map(
                (f) => `
              <button type="button" class="aw-link-row" data-jump-path="${window.AnchorWheelMarkdown.esc(f.path)}" data-jump-line="" data-jump-dir="0">
                <div class="aw-link-row-top">
                  <span class="aw-link-row-title">${window.AnchorWheelMarkdown.esc(f.name || baseName(f.path))}</span>
                  <span class="aw-link-row-badge">${window.AnchorWheelMarkdown.esc(f.categoryLabel || '其他')}</span>
                </div>
                <div class="aw-link-row-snippet">${window.AnchorWheelMarkdown.esc(f.path)}</div>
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
                const isOpenable = o.openable !== undefined ? Boolean(o.openable) : Boolean(o.exists);
                const badgeText = isOpenable
                  ? `${o.badge && o.badge !== '文档' && o.badge !== '文本/代码' ? `${o.badge} · ` : ''}L${o.line}`
                  : o.badge || '文件不存在';
                const subText = isOpenable
                  ? o.resolvedPath || o.rawTarget
                  : o.reasonTitle || o.resolvedPath || o.rawTarget;
                return `
              <button type="button" class="aw-link-row" data-out-idx="${idx}" data-aw-openable="${isOpenable ? '1' : '0'}" title="${window.AnchorWheelMarkdown.esc(o.reasonDetail || o.resolvedPath || o.rawTarget || '')}">
                <div class="aw-link-row-top">
                  <span class="aw-link-row-title">${window.AnchorWheelMarkdown.esc(o.label || baseName(o.resolvedPath || o.rawTarget))}</span>
                  <span class="aw-link-row-badge" data-dead="${isOpenable ? '0' : '1'}">${window.AnchorWheelMarkdown.esc(badgeText)}</span>
                </div>
                <div class="aw-link-row-snippet">${window.AnchorWheelMarkdown.esc(subText)}</div>
              </button>`;
              })
              .join('')
          : `<div class="aw-link-row-snippet">${out.length ? '无匹配的链接记录。' : '当前文档内暂无本地文件链接。'}</div>`;

        for (const outBtn of bodyEl.querySelectorAll('[data-out-idx]')) {
          const idx = Number(outBtn.getAttribute('data-out-idx'));
          const o = filtered[idx];
          if (!o) continue;
          outBtn.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            const isOpenable = o.openable !== undefined ? Boolean(o.openable) : Boolean(o.exists);
            if (isOpenable && o.resolvedPath) {
              closePopover();
              const rel = findGroupByChildOrAnchor(state.activeTabPath);
              if (rel) {
                void adoptAndOpen(o.resolvedPath, rel.group.id, {
                  openInForeground: true,
                  lineStart: o.lineStart || null,
                  isDirectory: Boolean(o.isDirectory),
                });
              } else {
                void openFile(o.resolvedPath, {
                  inNewTab: true,
                  lineStart: o.lineStart || null,
                  isDirectory: Boolean(o.isDirectory),
                });
              }
              return;
            }
            let liveInfo = o;
            try {
              const live = await apiPost('/api/md/resolve-ref', {
                sourcePath: state.activeTabPath,
                rawTarget: o.rawTarget || o.resolvedPath || '',
                kind: o.kind || 'inline_path',
                workspaceRoots: state.workspaceRoots || [],
              });
              if (live?.ok && live.ref) liveInfo = live.ref;
            } catch {}
            if (liveInfo.openable && liveInfo.resolvedPath) {
              closePopover();
              void openFile(liveInfo.resolvedPath, {
                inNewTab: true,
                lineStart: liveInfo.lineStart || null,
                isDirectory: Boolean(liveInfo.isDirectory),
              });
              return;
            }
            if (window.AnchorWheelDocViewer?.openRefDiagnosticPopover) {
              window.AnchorWheelDocViewer.openRefDiagnosticPopover(document, outBtn, liveInfo, {
                sourcePath: state.activeTabPath,
                sourceLine: o.line || null,
                getWorkspaceRoots: () => state.workspaceRoots || [],
                onQuoteToComposer: async (quoteText) => {
                  await sendToComposerOrClipboard(quoteText);
                },
                onContextMenuEntity: (ent, ev2) => {
                  openUnifiedEntityMenu(ent, ev2.clientX, ev2.clientY, { keepPopover: true });
                },
                onOpenLocalRef: (ri) => {
                  closePopover();
                  void openFile(ri.resolvedPath, {
                    inNewTab: true,
                    lineStart: ri.lineStart || null,
                    isDirectory: Boolean(ri.isDirectory),
                  });
                },
                onOpenExternal: async (p) => {
                  const r = await apiPost('/api/file/open-external', { path: p });
                  if (r?.ok) showToast('已调用系统默认应用打开');
                  else showToast(`外部打开失败：${r?.error || '未知错误'}`);
                },
                onRevealPath: (p, rOpts) => void revealInSystemExplorerUi(p, rOpts || {}),
                onSearchFileName: (name) => {
                  closePopover();
                  fileFinderModal?.open?.({ query: name, category: 'all', theme: getEffectiveThemeForMenu() });
                },
                onNotify: (msg) => showToast(msg),
                themeHost: document.documentElement,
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
                    sourcePath: state.activeTabPath,
                    sourceLine: o.line || null,
                    title: o.label || o.rawTarget || baseName(o.resolvedPath || ''),
                  };
            openUnifiedEntityMenu(ent, ev.clientX, ev.clientY, { keepPopover: true });
          });
        }
      }

      for (const rowBtn of bodyEl.querySelectorAll('[data-jump-path]')) {
        rowBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const p = rowBtn.getAttribute('data-jump-path');
          const ln = Number(rowBtn.getAttribute('data-jump-line')) || null;
          const isDirectory = rowBtn.getAttribute('data-jump-dir') === '1';
          closePopover();
          const rel = findGroupByChildOrAnchor(state.activeTabPath);
          if (rel) {
            void adoptAndOpen(p, rel.group.id, { openInForeground: true, lineStart: ln, isDirectory });
          } else {
            void openFile(p, { inNewTab: true, lineStart: ln, isDirectory });
          }
        });
        rowBtn.addEventListener('contextmenu', (ev) => {
          if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
          const p = rowBtn.getAttribute('data-jump-path');
          if (!p) return;
          ev.preventDefault();
          ev.stopPropagation();
          const ln = Number(rowBtn.getAttribute('data-jump-line')) || null;
          const isDirectory = rowBtn.getAttribute('data-jump-dir') === '1';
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

    pop.querySelector('#aw-pop-close')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closePopover();
    });
    for (const tabBtn of pop.querySelectorAll('[data-ltab]')) {
      tabBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nextTab = tabBtn.getAttribute('data-ltab');
        if (nextTab && nextTab !== currentTab) {
          currentTab = nextTab;
          renderBody();
        }
      });
    }
    filterInput?.addEventListener('input', (ev) => {
      filterText = ev.currentTarget.value || '';
      renderBody();
    });

    renderBody();
    els.popoverRoot.appendChild(pop);
    positionPopover(pop, anchorEl);
  }

  function openEncodingPopover(anchorEl) {
    wheel.close();
    if (state.activePopover === 'encoding') {
      closePopover();
      return;
    }
    closePopover();
    state.activePopover = 'encoding';

    const encodings = [
      ['', '自动识别（推荐）'],
      ['utf-8', 'UTF-8'],
      ['gb18030', 'GB18030 / GBK（中文 Windows）'],
      ['utf-16le', 'UTF-16 LE'],
      ['utf-16be', 'UTF-16 BE'],
      ['shift_jis', 'Shift-JIS（日文）'],
      ['big5', 'Big5（繁体）'],
      ['windows-1252', 'Windows-1252'],
    ];

    const pop = document.createElement('div');
    pop.className = 'aw-popover';
    pop.addEventListener('click', (ev) => ev.stopPropagation());
    pop.addEventListener('mousedown', (ev) => ev.stopPropagation());
    pop.innerHTML = `
      <div class="aw-popover-head">
        <span class="aw-popover-title">编码检测与乱码修复</span>
        <button type="button" class="aw-tray-btn" id="aw-pop-close">${ICONS.close}</button>
      </div>
      <div class="aw-popover-body">
        ${encodings
          .map(
            ([val, label]) => `
          <button type="button" class="aw-link-row" data-enc="${val}">
            <div class="aw-link-row-top">
              <span class="aw-link-row-title">${label}</span>
              ${state.currentDoc?.encoding === val ? '<span class="aw-link-row-badge">当前</span>' : ''}
            </div>
          </button>`
          )
          .join('')}
      </div>
    `;
    pop.querySelector('#aw-pop-close')?.addEventListener('click', closePopover);
    for (const btn of pop.querySelectorAll('[data-enc]')) {
      btn.addEventListener('click', () => {
        const enc = btn.getAttribute('data-enc');
        closePopover();
        void openFile(state.activeTabPath, { overrideEncoding: enc, skipHistory: true });
      });
    }
    els.popoverRoot.appendChild(pop);
    positionPopover(pop, anchorEl);
  }

  async function openFilesPopover(anchorEl) {
    wheel.close();
    if (state.activePopover === 'files') {
      closePopover();
      return;
    }
    closePopover();
    state.activePopover = 'files';

    const pop = document.createElement('div');
    pop.className = 'aw-popover';
    pop.addEventListener('click', (ev) => ev.stopPropagation());
    pop.addEventListener('mousedown', (ev) => ev.stopPropagation());
    pop.innerHTML = `
      <div class="aw-popover-head">
        <input type="text" id="aw-file-search" class="aw-input" style="flex:1;min-width:0" placeholder="筛选工作区文件或 AI 报告..." />
        <button type="button" class="aw-tray-btn" id="aw-pop-close">${ICONS.close}</button>
      </div>
      <div class="aw-popover-body" id="aw-file-pop-list">正在扫描...</div>
    `;
    els.popoverRoot.appendChild(pop);
    positionPopover(pop, anchorEl);
    pop.querySelector('#aw-pop-close')?.addEventListener('click', closePopover);

    const loadList = async (q = '') => {
      const wsQuery = state.workspaceRoots.join('|');
      const res = await apiGet(`/api/files/tree?limit=60&q=${encodeURIComponent(q)}${wsQuery ? `&root=${encodeURIComponent(wsQuery)}` : ''}`);
      const listEl = pop.querySelector('#aw-file-pop-list');
      if (!listEl) return;
      const items = res.ok ? res.files : [];
      listEl.innerHTML = items.length
        ? items
            .map(
              (f) => `
          <button type="button" class="aw-link-row" data-fpath="${window.AnchorWheelMarkdown.esc(f.path)}">
            <div class="aw-link-row-top">
              <span class="aw-link-row-title">${window.AnchorWheelMarkdown.esc(f.title || f.name)}</span>
              <span class="aw-link-row-badge">${f.isArtifact ? '报告' : '文件'}</span>
            </div>
            <div class="aw-link-row-snippet">${window.AnchorWheelMarkdown.esc(f.path)}</div>
          </button>`
            )
            .join('')
        : '<div class="aw-link-row-snippet">未匹配到文件。</div>';
      for (const b of listEl.querySelectorAll('[data-fpath]')) {
        markBoardDraggable(b,b.getAttribute('data-fpath'));
        b.addEventListener('click', () => {
          const p = b.getAttribute('data-fpath');
          closePopover();
          void openFile(p, { inNewTab: true });
        });
        b.addEventListener('contextmenu', (ev) => {
          if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
          const p = b.getAttribute('data-fpath');
          if (!p) return;
          ev.preventDefault();
          ev.stopPropagation();
          openUnifiedEntityMenu(
            {
              kind: 'file',
              path: p,
              resolvedPath: p,
              title: baseName(p),
              isDirectory: false,
              openable: true,
            },
            ev.clientX,
            ev.clientY,
            { keepPopover: true }
          );
        });
      }
    };

    await loadList('');
    pop.querySelector('#aw-file-search')?.addEventListener('input', (e) => {
      void loadList(e.currentTarget.value);
    });
  }

  const UPDATE_PUSH_ID = 'aw-wb-update-push';
  let sessionDismissedUpdateVer = '';

  function getEffectiveUpdateState() {
    const ignored = state.settings?.ignoredUpdateVersion || '';
    if (S?.computeUpdateStateClient) {
      return S.computeUpdateStateClient(state.updateInfo, ignored);
    }
    const avail = Boolean(state.updateInfo?.ok && state.updateInfo?.updateAvailable);
    const isIgnored = Boolean(avail && state.updateInfo?.isIgnored);
    return { updateAvailable: avail, ignoredVersion: ignored, isIgnored, shouldNotify: Boolean(avail && !isIgnored) };
  }

  function closeUpdatePushCard() {
    document.getElementById(UPDATE_PUSH_ID)?.remove();
  }

  async function ignoreUpdateVersionUi(version) {
    const cleanVer = String(version || '').trim().replace(/^v/i, '');
    const res = await apiPost('/api/update/ignore', { version: cleanVer });
    if (res?.ok) {
      if (res.settings) state.settings = res.settings;
      if (res.update) state.updateInfo = res.update;
    } else {
      state.settings = { ...(state.settings || {}), ignoredUpdateVersion: cleanVer };
    }
    if (cleanVer) {
      closeUpdatePushCard();
      showToast(`已忽略 v${cleanVer}，下个新版本发布时将再次提醒`);
    } else {
      showToast('已恢复新版本更新提醒');
    }
    syncUpdateBadge();
    return { ok: true, settings: state.settings, update: state.updateInfo };
  }

  function syncUpdatePushCard() {
    const updState = getEffectiveUpdateState();
    const latestVer = String(state.updateInfo?.latestVersion || '');
    if (!updState.shouldNotify || !latestVer || latestVer === sessionDismissedUpdateVer || settingsModal.isOpen()) {
      closeUpdatePushCard();
      return;
    }
    const existing = document.getElementById(UPDATE_PUSH_ID);
    if (existing && existing.getAttribute('data-aw-ver') === latestVer) return;
    closeUpdatePushCard();

    const curVer = state.updateInfo.currentVersion || state.status?.version || '';
    const rawNotes = String(state.updateInfo.bodySnippet || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    const summaryText = rawNotes || `当前 v${curVer} → 最新 v${latestVer}，可按需升级或跳过此版本。`;

    const card = document.createElement('div');
    card.id = UPDATE_PUSH_ID;
    card.className = 'aw-update-push-card';
    card.setAttribute('data-aw-ver', latestVer);
    card.innerHTML = `
      <div class="aw-update-push-head">
        <div class="aw-update-push-title">
          <span class="aw-update-pill-dot"></span>
          <span>锚点轮盘发现新版本</span>
          <span class="aw-update-push-ver">v${S.esc(latestVer)}</span>
        </div>
        <button type="button" class="aw-tray-btn" data-aw-upd-act="later" title="稍后提醒">${S.ICONS.close}</button>
      </div>
      <div class="aw-update-push-body">${S.esc(summaryText)}</div>
      <div class="aw-update-push-actions">
        <button type="button" class="aw-ghost-btn" data-aw-upd-act="ignore">忽略此版本</button>
        <button type="button" class="aw-ghost-btn" data-aw-upd-act="later">稍后</button>
        <button type="button" class="aw-primary-btn" data-aw-upd-act="view">查看更新</button>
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
    card.querySelector('[data-aw-upd-act="view"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      sessionDismissedUpdateVer = latestVer;
      closeUpdatePushCard();
      void openSettingsModalView('storage', { focusUpdateSection: true });
    });
    document.body.appendChild(card);
  }

  function syncUpdateBadge({ skipPushCard = false } = {}) {
    const updState = getEffectiveUpdateState();
    const show = Boolean(updState.shouldNotify && state.updateInfo?.latestVersion);
    if (els.btnSettings) {
      if (show) {
        els.btnSettings.setAttribute('data-has-update', '1');
        els.btnSettings.title = `锚点轮盘设置（发现新版 v${state.updateInfo.latestVersion}）`;
      } else {
        els.btnSettings.removeAttribute('data-has-update');
        els.btnSettings.title = '锚点轮盘设置';
      }
    }
    if (els.btnUpdatePill) {
      els.btnUpdatePill.hidden = !show;
      if (show && els.updatePillLabel) {
        els.updatePillLabel.textContent = `新版 v${state.updateInfo.latestVersion}`;
      }
    }
    if (!skipPushCard) syncUpdatePushCard();
  }

  async function openSettingsModalView(initialTab = 'modes', opts = {}) {
    closeOverlays();
    closeUpdatePushCard();
    const statusRes = await apiGet('/api/status');
    if (statusRes.ok) {
      state.status = statusRes;
      state.settings = statusRes.settings;
      if (statusRes.update) state.updateInfo = statusRes.update;
      syncUpdateBadge({ skipPushCard: true });
    }
    settingsModal.open({
      settings: state.settings,
      evicted: state.session?.recentlyEvicted || [],
      cdpStatus: state.status?.cdp || { connected: false },
      versionInfo: {
        version: state.status?.version || '',
        repoUrl: state.status?.repoUrl || 'https://github.com/Curelove/agy-anchor-wheel',
        releasesUrl: state.status?.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases',
      },
      compatInfo: state.status?.compatibility || null,
      updateInfo: state.updateInfo,
      ffmpegStatus: state.status?.ffmpegStatus || null,
      conflictReport: state.status?.conflicts || null,
      initialTab,
      focusUpdateSection: Boolean(opts.focusUpdateSection),
      onGetFfmpegStatus: async (force = false) => {
        const res = await apiGet(`/api/ffmpeg/status${force ? '?force=1' : ''}`);
        if (res?.ok && state.status) state.status.ffmpegStatus = res;
        return res;
      },
      onDownloadFfmpeg: async () => {
        const res = await apiPost('/api/ffmpeg/download', {});
        if (res?.ok && state.status) state.status.ffmpegStatus = res;
        return res;
      },
      onCancelFfmpegDownload: async () => {
        const res = await apiPost('/api/ffmpeg/cancel', {});
        if (res?.ok && state.status) state.status.ffmpegStatus = res;
        return res;
      },
      onRemoveFfmpeg: async () => {
        const res = await apiPost('/api/ffmpeg/remove', {});
        if (res?.ok && state.status) state.status.ffmpegStatus = res;
        return res;
      },
      onCheckUpdate: async (force = true) => {
        const res = await apiGet(`/api/update/check${force ? '?force=1' : ''}`);
        if (res && (res.ok || res.error)) {
          state.updateInfo = res;
          syncUpdateBadge();
        }
        return res;
      },
      onIgnoreUpdate: (ver) => ignoreUpdateVersionUi(ver),
      onApplyUpdate: async (payload = {}) => {
        const res = await apiPost('/api/update/apply', {
          confirm: payload.confirm !== false,
          force: Boolean(payload.force),
        });
        if (res?.updateInfo) {
          state.updateInfo = res.updateInfo;
          syncUpdateBadge();
        }
        return res;
      },
      onGetUpdateApplyStatus: () => apiGet('/api/update/status'),
      onReloadFrontend: () => {
        window.location.reload();
      },
      onOpenFileFinder: () => {
        settingsModal.close();
        fileFinderModal?.open?.();
      },
      onListAnnotations: () => apiGet('/api/media/annotations/list?checkExists=1'),
      onPruneMissingAnnotations: () => apiPost('/api/media/annotations/prune-missing', {}),
      onScanConflicts: async (force = false) => {
        const res = await apiGet(`/api/conflicts${force ? '?force=1' : ''}`);
        if (res?.ok && state.status) {
          state.status.conflicts = res;
          const cnt = Number(res?.summary?.actionableCount || 0);
          if (els.btnSettings) {
            if (cnt > 0) {
              els.btnSettings.setAttribute('data-has-conflict', '1');
              els.btnSettings.setAttribute('data-conflict-sev', res.summary.confirmedCount > 0 ? 'confirmed' : 'potential');
            } else {
              els.btnSettings.removeAttribute('data-has-conflict');
              els.btnSettings.removeAttribute('data-conflict-sev');
            }
          }
        }
        return res;
      },
      onIgnoreConflict: async (payload = {}) => {
        const res = await apiPost('/api/conflicts/ignore', payload);
        if (res?.ok && res.settings) state.settings = res.settings;
        if (res?.conflictReport && state.status) {
          state.status.conflicts = res.conflictReport;
          const cnt = Number(res.conflictReport?.summary?.actionableCount || 0);
          if (els.btnSettings) {
            if (cnt > 0) {
              els.btnSettings.setAttribute('data-has-conflict', '1');
              els.btnSettings.setAttribute('data-conflict-sev', res.conflictReport.summary.confirmedCount > 0 ? 'confirmed' : 'potential');
            } else {
              els.btnSettings.removeAttribute('data-has-conflict');
              els.btnSettings.removeAttribute('data-conflict-sev');
            }
          }
        }
        return res;
      },
      onDisableOwnRightClick: async () => {
        const nextSettings = {
          ...(state.settings || {}),
          tabContextMenuEnabled: false,
          rightPaneSelectionMenuEnabled: false,
        };
        const res = await apiPost('/api/settings', { settings: nextSettings });
        if (res?.ok && res.settings) state.settings = res.settings;
        const cr = await apiGet('/api/conflicts?force=1');
        if (cr?.ok && state.status) state.status.conflicts = cr;
        showToast('已停用本插件的右键菜单接管（可随时在设置中重新开启）');
        return { ok: true, settings: state.settings, conflictReport: cr };
      },
      onGenerateLauncher: async () => {
        const res = await apiPost('/api/launcher/generate', {});
        if (res.ok) showToast(`已生成调试启动器：${res.launcherPath}`);
      },
      onSave: async (next) => {
        const res = await apiPost('/api/settings', { settings: next });
        if (res.ok) {
          state.settings = res.settings;
          state.navScopeOverride = '';
          applyThemeFromSettings();
          if (state.docViewerInstance?.setPaperMode) {
            state.docViewerInstance.setPaperMode(Boolean(state.settings?.richDocPaperMode));
          }
          state.docViewerInstance?.setLimitPreviewWidth?.(Boolean(state.settings?.sidebarPreviewLimitWidth));
          const mCtrl = state.docViewerInstance?.getMediaController?.();
          mCtrl?.setVideoWheelZoomEnabled?.(state.settings?.videoWheelZoomEnabled !== false);
          mCtrl?.setFullscreenConfig?.({
            videoFullscreenControlMode: state.settings?.videoFullscreenControlMode,
            videoFullscreenStripPinned: state.settings?.videoFullscreenStripPinned,
            videoFullscreenStripSide: resolveFsSideSetting(state.settings),
            videoFullscreenStripOffset: state.settings?.videoFullscreenStripOffset,
            videoFullscreenToolbarCollapsed: state.settings?.videoFullscreenToolbarCollapsed,
            videoFullscreenStripOpacity: state.settings?.videoFullscreenStripOpacity,
            videoFullscreenScrubState: state.settings?.videoFullscreenScrubState,
            videoFullscreenAnnotPanelLayout: state.settings?.videoFullscreenAnnotPanelLayout,
          });
          mCtrl?.setMediaShortcutConfig?.({
            mediaShortcutsEnabled: state.settings?.mediaShortcutsEnabled !== false,
            mediaPlayPauseHotkey:
              state.settings?.mediaPlayPauseHotkey !== undefined ? state.settings.mediaPlayPauseHotkey : 'Space',
            mediaAuxShortcutsEnabled: state.settings?.mediaAuxShortcutsEnabled !== false,
            mediaSeekBackHotkey: state.settings?.mediaSeekBackHotkey,
            mediaSeekFwdHotkey: state.settings?.mediaSeekFwdHotkey,
            mediaSeekUnit: state.settings?.mediaSeekUnit,
            mediaSeekStepBase: state.settings?.mediaSeekStepBase,
            mediaSeekStepShift: state.settings?.mediaSeekStepShift,
            mediaSeekStepCtrl: state.settings?.mediaSeekStepCtrl,
            mediaSeekStepAlt: state.settings?.mediaSeekStepAlt,
            mediaFrameBackHotkey: state.settings?.mediaFrameBackHotkey,
            mediaFrameFwdHotkey: state.settings?.mediaFrameFwdHotkey,
            mediaFullscreenHotkey: state.settings?.mediaFullscreenHotkey,
            mediaSpeedDownHotkey: state.settings?.mediaSpeedDownHotkey,
            mediaSpeedUpHotkey: state.settings?.mediaSpeedUpHotkey,
            mediaSpeedResetHotkey: state.settings?.mediaSpeedResetHotkey,
          });
          fileFinderModal?.setTheme?.(
            state.settings?.theme === 'auto' ? lastHostPrismTheme || 'auto' : state.settings?.theme || 'auto'
          );
          await refreshNavContext();
          showToast('设置已保存并刷新索引');
        }
      },
      onRestoreEvicted: async (p, gid) => {
        const res = await apiPost('/api/session', {
          conversationId,
          op: 'restoreEvicted',
          groupId: gid,
          path: p,
        });
        if (res.ok && res.session) {
          state.session = res.session;
          await openFile(p, { inNewTab: true, fromGroupId: gid });
        }
      },
    });
  }

  async function stepHistoryNav(direction) {
    await apiPost('/api/session', {
      conversationId,
      op: 'history',
      action: 'updateScroll',
      scrollTop: state.docViewerInstance?.getScrollEl?.()?.scrollTop ?? els.reader.scrollTop,
    });
    const res = await apiPost('/api/session', {
      conversationId,
      op: 'history',
      action: direction,
    });
    if (res.ok && res.session) {
      state.session = res.session;
      if (res.targetEntry?.path) {
        const keepNav = Boolean(state.activeTabNavMode && !state.settings?.tabCloseOnSelect);
        await openFile(res.targetEntry.path, {
          skipHistory: true,
          isDirectory: Boolean(res.targetEntry.isDirectory),
          restoreScrollTop: res.targetEntry.scrollTop || 0,
          keepNavigator: keepNav,
        });
      } else {
        syncHistoryButtons();
      }
    }
  }

  async function revealInSystemExplorerUi(targetPath, { preferDirectory = false } = {}) {
    if (!targetPath) return;
    const res = await apiPost('/api/file/reveal', { path: targetPath, preferDirectory: Boolean(preferDirectory) });
    if (res?.ok) {
      showToast(`已在系统资源管理器中打开：${baseName(res.targetPath || targetPath)}`);
    } else {
      showToast(`打开系统文件夹失败：${res?.error || '未知错误'}`);
    }
  }

  function bindGlobalInteractions() {
    els.btnBack.addEventListener('click', () => void stepHistoryNav('back'));
    els.btnForward.addEventListener('click', () => void stepHistoryNav('forward'));
    els.btnUpdatePill?.addEventListener('click', () => {
      if (state.updateInfo?.latestVersion) sessionDismissedUpdateVer = state.updateInfo.latestVersion;
      closeUpdatePushCard();
      void openSettingsModalView('storage', { focusUpdateSection: true });
    });
    els.btnFiles.addEventListener('click', (e) => void openFilesPopover(e.currentTarget));
    document.getElementById('aw-btn-board')?.addEventListener('click', () => openImageBoardView('', 'board'));
  els.btnFileFinder?.addEventListener('click', () => {
      closeOverlays();
      fileFinderModal?.open?.();
    });
    els.btnSettings.addEventListener('click', () => void openSettingsModalView('modes'));
    els.btnEdit?.addEventListener('click', () => {
      if (state.editorOpen) {
        const exitBtn = els.reader.querySelector('#aw-ed-exit');
        if (exitBtn) exitBtn.click();
        else void closeWorkbenchEditor({ reloadDoc: true });
      } else {
        void openWorkbenchEditor();
      }
    });
    els.btnTree?.addEventListener('click', () => triggerTabNavigator());
    els.btnLinks.addEventListener('click', (e) => {
      e.stopPropagation();
      openLinksPopover(e.currentTarget, '');
    });
    els.btnReveal?.addEventListener('click', () => {
      if (state.activeTabPath) void revealInSystemExplorerUi(state.activeTabPath);
    });
    els.btnEncoding.addEventListener('click', (e) => openEncodingPopover(e.currentTarget));
    els.breadcrumb?.addEventListener('contextmenu', (ev) => {
      if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
      if (!state.activeTabPath) return;
      ev.preventDefault();
      ev.stopPropagation();
      const isDir = Boolean(state.currentDoc?.isDirectory);
      openUnifiedEntityMenu(
        {
          kind: isDir ? 'directory' : 'file',
          path: state.activeTabPath,
          resolvedPath: state.activeTabPath,
          title: baseName(state.activeTabPath),
          isDirectory: isDir,
          openable: true,
        },
        ev.clientX,
        ev.clientY
      );
    });

    els.btnPinAnchor.addEventListener('click', async () => {
      if (!state.activeTabPath) return;
      const rel = findGroupByChildOrAnchor(state.activeTabPath);
      const op = rel && rel.role === 'anchor' ? 'unpinGroup' : 'pinAnchor';
      const isDir = Boolean(state.currentDoc?.isDirectory);
      const res = await apiPost('/api/session', {
        conversationId,
        op,
        groupId: rel?.group?.id,
        path: state.activeTabPath,
        title: (!isDir && state.currentLinks?.title) || baseName(state.activeTabPath),
        isDirectory: isDir,
      });
      if (res.ok && res.session) {
        state.session = res.session;
        updateSubbar();
        renderTabsBar();
      }
    });

    // Drop link onto top Tab Bar to open new independent tab
    els.tabScroll.addEventListener('dragover', (e) => {
      e.preventDefault();
      els.tabScroll.setAttribute('data-aw-tabbar-dropzone', '1');
    });
    els.tabScroll.addEventListener('dragleave', () => {
      els.tabScroll.removeAttribute('data-aw-tabbar-dropzone');
    });
    els.tabScroll.addEventListener('drop', (e) => {
      e.preventDefault();
      els.tabScroll.removeAttribute('data-aw-tabbar-dropzone');
      const linkPath = e.dataTransfer?.getData('text/aw-link') || state.dragPayload;
      if (linkPath) {
        const resolved = resolveRelativeTarget(linkPath, state.activeTabPath);
        if (resolved.target) void openFile(resolved.target, { inNewTab: true, lineStart: resolved.lineStart });
      }
    });

    // Keyboard shortcuts: Ctrl+F universal in-page find, configurable custom hotkey (toggle or hold-release) & Alt+Left/Right history
    let workbenchFindCtrl = null;
    window.addEventListener(
      'keydown',
      (ev) => {
        if (ev.key === 'Escape' && window.AnchorWheelEntityActions?.isMenuOpen?.()) {
          ev.preventDefault();
          ev.stopPropagation();
          window.AnchorWheelEntityActions.closeMenu();
          return;
        }
        if (
          (ev.ctrlKey || ev.metaKey) &&
          !ev.altKey &&
          !ev.shiftKey &&
          String(ev.key || '').toLowerCase() === 'f' &&
          !state.editorOpen &&
          !settingsModal.isOpen() &&
          !fileFinderModal?.isOpen?.() &&
          !ev.target?.closest?.('.aw-settings-modal, .aw-finder-modal')
        ) {
          ev.preventDefault();
          ev.stopPropagation();
          let selTxt = '';
          try {
            const sel = window.getSelection?.();
            if (sel && !sel.isCollapsed) {
              const s = String(sel.toString() || '').trim();
              if (s && s.length <= 80 && !/[\r\n]/.test(s)) selTxt = s;
            }
          } catch {}
          if (state.docViewerInstance?.openFind) {
            state.docViewerInstance.openFind(selTxt);
          } else if (els.reader && window.AnchorWheelDocViewer?.createOverlayFindController) {
            if (!workbenchFindCtrl) {
              workbenchFindCtrl = window.AnchorWheelDocViewer.createOverlayFindController({
                document,
                getHostEl: () => els.reader,
                getSearchRoot: () => els.reader,
              });
            }
            workbenchFindCtrl.open(selTxt);
          }
          return;
        }
        const tag = String(ev.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target?.isContentEditable || ev.target?.closest?.('.aw-settings-modal, .aw-finder-modal')) {
          return;
        }
        const tabEn = state.settings?.tabTriggerEnabled !== false && state.settings?.tabMode !== 'off';
        const hk = state.settings?.tabCustomHotkey || 'Tab';
        const matchedTabKey = S.matchesHotkeyEvent ? S.matchesHotkeyEvent(ev, hk) : (hk === 'Tab' && ev.key === 'Tab');

        if (tabEn && matchedTabKey && state.activeTabPath && !isVideoFullscreenActive()) {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.repeat) return;
          const isHoldAction = (state.settings?.tabTriggerAction || 'toggle') === 'hold';
          triggerTabNavigator({
            holdMode: isHoldAction,
            holdHotkey: isHoldAction ? hk : '',
          });
          return;
        }

        // Yield Alt+seek key to active media viewer when Alt seek tier is enabled
        const mediaAltYield = (() => {
          if (!ev.altKey || ev.ctrlKey || ev.shiftKey || ev.metaKey) return false;
          if (!state.docViewerInstance?.getMediaController?.()) return false;
          if (state.settings?.mediaShortcutsEnabled === false || state.settings?.mediaAuxShortcutsEnabled === false) return false;
          if (!(Number(state.settings?.mediaSeekStepAlt ?? 150) > 0)) return false;
          const backKey = state.settings?.mediaSeekBackHotkey !== undefined ? state.settings.mediaSeekBackHotkey : 'ArrowLeft';
          const fwdKey = state.settings?.mediaSeekFwdHotkey !== undefined ? state.settings.mediaSeekFwdHotkey : 'ArrowRight';
          if (S?.matchesMediaSeekKeyEvent) {
            return S.matchesMediaSeekKeyEvent(ev, backKey) === 'alt' || S.matchesMediaSeekKeyEvent(ev, fwdKey) === 'alt';
          }
          return ev.key === 'ArrowLeft' || ev.key === 'ArrowRight';
        })();
        if (mediaAltYield) return;

        if ((ev.altKey && ev.key === 'ArrowLeft') || (ev.metaKey && !ev.ctrlKey && !ev.altKey && ev.key === '[')) {
          ev.preventDefault();
          void stepHistoryNav('back');
        } else if ((ev.altKey && ev.key === 'ArrowRight') || (ev.metaKey && !ev.ctrlKey && !ev.altKey && ev.key === ']')) {
          ev.preventDefault();
          void stepHistoryNav('forward');
        }
      },
      true
    );

    // Hold-Trigger Mouse Channel (supports Middle / Right / Side Back / Side Forward / Modified Left + Sensitivity)
    let holdTimer = null;
    let downInfo = null;
    let holdWheelActiveButton = -1;
    let suppressNextAuxClick = false;
    let suppressNextContextMenu = false;
    let suppressNextClick = false;
    let suppressAuxTimer = null;
    let suppressCtxTimer = null;
    let suppressClickTimer = null;

    const getTriggerMeta = () => S.resolveWheelTriggerButton(state.settings);
    const matchesTriggerMod = (ev, trig) =>
      S.matchesMouseTriggerModifier ? S.matchesMouseTriggerModifier(ev, trig?.modifier || 'none') : true;
    const armSuppressAux = (ms = 220) => {
      suppressNextAuxClick = true;
      clearTimeout(suppressAuxTimer);
      suppressAuxTimer = setTimeout(() => { suppressNextAuxClick = false; suppressAuxTimer = null; }, ms);
    };
    const armSuppressCtx = (ms = 280) => {
      suppressNextContextMenu = true;
      clearTimeout(suppressCtxTimer);
      suppressCtxTimer = setTimeout(() => { suppressNextContextMenu = false; suppressCtxTimer = null; }, ms);
    };
    const armSuppressClick = (ms = 240) => {
      suppressNextClick = true;
      clearTimeout(suppressClickTimer);
      suppressClickTimer = setTimeout(() => { suppressNextClick = false; suppressClickTimer = null; }, ms);
    };

    const openMouseHoldWheel = (info) => {
      if (isVideoFullscreenActive()) return false;
      const midMode = state.settings?.middleMode || 'bilateral_wheel';
      if (midMode === 'off') return false;
      let opened = false;
      if (midMode === 'classic_wheel') {
        const target = getWheelTargetGroup();
        if (target) {
          openWheelForTarget(target, info.x, info.y, true, info.button);
          opened = true;
        }
      } else {
        opened = openBilateralWheel(info.x, info.y, { holdMode: true, holdButton: info.button });
      }
      if (opened) {
        holdWheelActiveButton = info.button;
        if (info.button === 1 || info.button === 3 || info.button === 4) {
          armSuppressAux(260);
        } else if (info.button === 2) {
          suppressNextContextMenu = true;
          clearTimeout(suppressCtxTimer);
          suppressCtxTimer = null;
        } else if (info.button === 0) {
          suppressNextClick = true;
          clearTimeout(suppressClickTimer);
          suppressClickTimer = null;
        }
      }
      return opened;
    };

    document.addEventListener(
      'click',
      (ev) => {
        if (suppressNextClick && ev.button === 0) {
          suppressNextClick = false;
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
      true
    );

    els.reader.addEventListener(
      'mousedown',
      (ev) => {
        if (isVideoFullscreenActive()) return;
        const midMode = state.settings?.middleMode || 'bilateral_wheel';
        const trig = getTriggerMeta();
        const noMod = !ev.altKey && !ev.ctrlKey && !ev.shiftKey && !ev.metaKey;
        if (ev.button === 1) {
          if ((noMod && ev.target.closest('[data-aw-link]')) || (midMode !== 'off' && trig.button === 1 && matchesTriggerMod(ev, trig))) {
            ev.preventDefault();
          }
        } else if ((ev.button === 3 || ev.button === 4) && midMode !== 'off' && trig.button === ev.button && matchesTriggerMod(ev, trig)) {
          ev.preventDefault();
        } else if (ev.button === 0 && midMode !== 'off' && trig.button === 0 && trig.modifier !== 'none' && matchesTriggerMod(ev, trig)) {
          if (!ev.target.closest('[data-aw-link], a, input, select, textarea, summary, label, button, .aw-doc-toolbar, .aw-doc-findbar, .aw-doc-sheetbar, .aw-doc-outline')) {
            ev.preventDefault();
          }
        }
      },
      true
    );

    document.addEventListener(
      'auxclick',
      (ev) => {
        if (suppressNextAuxClick && (ev.button === 1 || ev.button === 3 || ev.button === 4)) {
          suppressNextAuxClick = false;
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        const midMode = state.settings?.middleMode || 'bilateral_wheel';
        const trig = getTriggerMeta();
        if ((ev.button === 3 || ev.button === 4) && midMode !== 'off' && trig.button === ev.button && matchesTriggerMod(ev, trig) && els.reader.contains(ev.target)) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      },
      true
    );

    document.addEventListener(
      'contextmenu',
      (ev) => {
        if (suppressNextContextMenu || holdWheelActiveButton === 2) {
          suppressNextContextMenu = false;
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
          return;
        }
        if (downInfo && !downInfo.opened && downInfo.button === 2) {
          clearTimeout(holdTimer);
          holdTimer = null;
          downInfo = null;
        }
        if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
        const selCtx = extractMode2SelectionContext(ev.target);
        if (selCtx) {
          ev.preventDefault();
          ev.stopPropagation();
          ev.stopImmediatePropagation();
          openMode2SelectionContextMenu(selCtx, ev.clientX, ev.clientY);
        }
      },
      true
    );

    els.reader.addEventListener('pointerdown', (ev) => {
      if (isVideoFullscreenActive()) return;
      lastPointerPos = { x: ev.clientX, y: ev.clientY };
      const midMode = state.settings?.middleMode || 'bilateral_wheel';
      const trig = getTriggerMeta();
      if (midMode === 'off' || ev.button !== trig.button || !matchesTriggerMod(ev, trig)) return;
      const skipSel =
        ev.button === 1 && trig.modifier === 'none'
          ? '[data-aw-link], a, input, select, textarea, summary, label, button:not([data-aw-dir-file]), .aw-doc-toolbar, .aw-doc-findbar, .aw-doc-sheetbar, .aw-doc-outline'
          : ev.button === 0
          ? '[data-aw-link], a, input, select, textarea, summary, label, button, .aw-doc-toolbar, .aw-doc-findbar, .aw-doc-sheetbar, .aw-doc-outline'
          : 'input, select, textarea, summary, label, button:not([data-aw-dir-file]), .aw-doc-toolbar, .aw-doc-findbar, .aw-doc-sheetbar, .aw-doc-outline';
      if (ev.target.closest(skipSel)) return;
      if (ev.button !== 2) ev.preventDefault();
      const info = {
        x: ev.clientX,
        y: ev.clientY,
        button: trig.button,
        modifier: trig.modifier,
        dragPx: trig.dragPx,
        opened: false,
        inReader: true,
        downAt: Date.now(),
      };
      downInfo = info;
      holdTimer = setTimeout(() => {
        if (downInfo === info && !info.opened) {
          info.opened = true;
          openMouseHoldWheel(info);
        }
      }, trig.holdMs);
    });
    document.addEventListener('pointermove', (ev) => {
      lastPointerPos = { x: ev.clientX, y: ev.clientY };
      if (!downInfo || downInfo.opened) return;
      if (Math.hypot(ev.clientX - downInfo.x, ev.clientY - downInfo.y) >= Number(downInfo.dragPx || 8)) {
        clearTimeout(holdTimer);
        downInfo.opened = true;
        openMouseHoldWheel(downInfo);
      }
    });
    document.addEventListener('pointerup', (ev) => {
      const prev = downInfo;
      const wasHold = holdWheelActiveButton === ev.button || Boolean(prev && prev.opened && prev.button === ev.button);
      clearTimeout(holdTimer);
      downInfo = null;
      if (wasHold) {
        holdWheelActiveButton = -1;
        if (ev.button === 2) armSuppressCtx(280);
        else if (ev.button === 1 || ev.button === 3 || ev.button === 4) armSuppressAux(220);
        else if (ev.button === 0) armSuppressClick(240);
        ev.preventDefault();
        return;
      }
      if (ev.button === 3 || ev.button === 4) {
        const midMode = state.settings?.middleMode || 'bilateral_wheel';
        const trig = getTriggerMeta();
        if (
          midMode !== 'off' &&
          trig.button === ev.button &&
          (prev?.button === ev.button || matchesTriggerMod(ev, trig)) &&
          (prev?.inReader || els.reader.contains(ev.target))
        ) {
          ev.preventDefault();
          return;
        }
        ev.preventDefault();
        void stepHistoryNav(ev.button === 3 ? 'back' : 'forward');
      }
    });

    document.addEventListener('click', (ev) => {
      if (!state.activePopover) return;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
      if (els.popoverRoot && (path.includes(els.popoverRoot) || els.popoverRoot.contains(ev.target))) return;
      if (ev.target && ev.target.isConnected === false) return;
      if (!ev.target.closest('.aw-popover, .aw-ctx-menu, #aw-btn-links, #aw-btn-encoding, #aw-btn-files, #aw-btn-settings')) {
        closePopover();
      }
    });
  }

  async function boot() {
    bindGlobalInteractions();

    // Resolve workspaces if hosted inside Antigravity Sidecar
    try {
      const uris = await Promise.race([
        window.sidecar?.getWorkspaceUris?.() || Promise.resolve([]),
        new Promise((r) => setTimeout(() => r([]), 500)),
      ]);
      const parseWorkspaceUri = (u) => {
        let s = String(u || '').trim();
        if (/^file:\/\//i.test(s)) {
          s = s.replace(/^file:\/\//i, '');
          if (/^localhost\//i.test(s)) s = s.slice('localhost'.length);
          try { s = decodeURIComponent(s); } catch {}
          if (/^\/[A-Za-z]:[\\/]/.test(s)) s = s.slice(1);
        }
        return s;
      };
      if (Array.isArray(uris) && uris.length) {
        state.workspaceRoots = uris.map(parseWorkspaceUri).filter(Boolean);
      }
      window.sidecar?.onWorkspaceChange?.((nextUris) => {
        state.workspaceRoots = (nextUris || []).map(parseWorkspaceUri).filter(Boolean);
        void apiPost('/api/index/rescan', { workspaceRoots: state.workspaceRoots });
      });
    } catch {}

    const [stRes, sessRes] = await Promise.all([
      apiGet('/api/status'),
      apiGet(`/api/session?conversationId=${encodeURIComponent(conversationId)}`),
    ]);
    if (stRes.ok) {
      state.status = stRes;
      state.mediaToken = stRes.mediaToken || '';
      state.settings = stRes.settings;
      if (stRes.update) state.updateInfo = stRes.update;
      syncUpdateBadge();
      if (!state.workspaceRoots.length && Array.isArray(stRes.index?.workspaceRoots)) {
        state.workspaceRoots = stRes.index.workspaceRoots;
      }
      if (state.settings?.autoCheckUpdates !== false) {
        setTimeout(() => {
          void apiGet('/api/update/check').then((res) => {
            if (res && (res.ok || res.error)) {
              state.updateInfo = res;
              syncUpdateBadge();
            }
          }).catch(() => {});
        }, 2000);
      }
    }
    if (sessRes.ok) {
      state.session = sessRes.session;
    }

    applyThemeFromSettings();
    renderTabsBar();

    const initialPath = qs.get('file');
    if (initialPath) {
      await openFile(initialPath, { inNewTab: true });
    } else if (state.session?.groups?.[0]?.anchorPath) {
      await openFile(state.session.groups[0].anchorPath, { skipHistory: true });
    } else {
      await renderHomeDesk();
    }

    // Expose safe test & debug handle
    window.__awWorkbench = {
      openFile,
      openWheelForGroup,
      openBilateralWheel,
      openAeTree,
      openLinksPopover,
      openEncodingPopover,
      openSettingsPopover: () => openSettingsModalView('modes'),
      openSettingsModal: openSettingsModalView,
      openFileFinderModal: (opts) => {
        closeOverlays();
        fileFinderModal?.open?.(opts);
      },
      openWorkbenchEditor,
      closeWorkbenchEditor,
      triggerTabNavigator,
      syncUpdateBadge,
      sendToComposerOrClipboard,
      openUnifiedEntityMenu,
      getDocViewer: () => state.docViewerInstance,
      getState: () => state,
    };
  }

  void boot();
})();
