// Cross-conversation Global File Finder Modal (shared by Mode 1 & Mode 2)
(function (root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./nav_shared.js') : root.AnchorWheelNavShared
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelFileFinder = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const ICONS = (Shared && Shared.ICONS) || {};
  const escapeHtml =
    (Shared && Shared.escapeHtml) ||
    function (s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    };

  const CATEGORIES = Object.freeze([
    { id: 'all', label: '全部' },
    { id: 'video', label: '视频' },
    { id: 'audio', label: '音频' },
    { id: 'image', label: '图片' },
    { id: 'doc', label: '文档' },
    { id: 'cad3d', label: '工程三维' },
    { id: 'archive', label: '压缩包' },
  ]);

  const ICON_REFRESH =
    '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>';
  const ICON_CHAT =
    '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  const ICON_CHECK =
    '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

  function formatFileSize(bytes) {
    if (bytes === null || bytes === undefined || !Number.isFinite(Number(bytes)) || Number(bytes) < 0) {
      return '';
    }
    const n = Number(bytes);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n < 100 * 1024 * 1024 ? 1 : 0)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatRelativeTime(tsMs) {
    const ms = Number(tsMs || 0);
    if (!Number.isFinite(ms) || ms <= 0) return '';
    const diff = Date.now() - ms;
    const min = 60 * 1000;
    const hour = 60 * min;
    const day = 24 * hour;
    if (diff >= 0 && diff < min) return '刚刚';
    if (diff >= 0 && diff < hour) return `${Math.max(1, Math.floor(diff / min))} 分钟前`;
    if (diff >= 0 && diff < day) return `${Math.max(1, Math.floor(diff / hour))} 小时前`;
    if (diff >= 0 && diff < 7 * day) return `${Math.max(1, Math.floor(diff / day))} 天前`;
    try {
      const d = new Date(ms);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${dd}`;
    } catch {
      return '';
    }
  }

  async function copyPlainText(text) {
    const str = String(text || '');
    if (!str) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function createFileFinderModal(options = {}) {
    const container = options.container || document.body;
    const searchFiles = typeof options.searchFiles === 'function' ? options.searchFiles : async () => ({ ok: false, error: '检索接口未就绪' });
    const onOpenFile = typeof options.onOpenFile === 'function' ? options.onOpenFile : null;
    const onOpenConversation = typeof options.onOpenConversation === 'function' ? options.onOpenConversation : null;
    const onRevealFile = typeof options.onRevealFile === 'function' ? options.onRevealFile : null;
    const onQuoteFile = typeof options.onQuoteFile === 'function' ? options.onQuoteFile : null;
    const onPinAnchor = typeof options.onPinAnchor === 'function' ? options.onPinAnchor : null;
    const onContextMenuItem = typeof options.onContextMenuItem === 'function' ? options.onContextMenuItem : null;
    const getWorkspaceRoots = typeof options.getWorkspaceRoots === 'function' ? options.getWorkspaceRoots : () => [];
    const onNotify = typeof options.onNotify === 'function' ? options.onNotify : () => {};
    const getTheme = typeof options.getTheme === 'function' ? options.getTheme : () => 'auto';
    const getClickMotion =
      typeof options.getClickMotion === 'function'
        ? options.getClickMotion
        : () => document.documentElement?.getAttribute?.('data-aw-click-motion') === '1';

    let backdropEl = null;
    let isOpen = false;
    let reqSeq = 0;
    let debounceTimer = null;
    let openCloseToken = 0;
    let closeAnimTimer = null;
    let customSelectCtrls = [];

    const state = {
      category: 'all',
      extensions: '',
      onlyExisting: true,
      workspace: '',
      timeRange: 'all',
      query: '',
      sortBy: 'recent',
      limit: 120,
      loading: false,
      error: '',
      warning: '',
      source: '',
      totalMatched: 0,
      truncated: false,
      conversationsScanned: 0,
      workspaces: [],
      items: [],
    };

    const itemsByIdx = new Map();

    function applyThemeAttr(explicitTheme) {
      if (!backdropEl) return;
      const t = explicitTheme || getTheme() || 'auto';
      if (t && t !== 'auto') backdropEl.setAttribute('data-aw-theme', t);
      else backdropEl.removeAttribute('data-aw-theme');
    }

    function applyClickMotionAttr(explicitMotion) {
      if (!backdropEl) return;
      const on = typeof explicitMotion === 'boolean' ? explicitMotion : Boolean(getClickMotion());
      if (on) backdropEl.setAttribute('data-aw-click-motion', '1');
      else backdropEl.removeAttribute('data-aw-click-motion');
    }

    function isMotionActive() {
      if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
        return false;
      }
      return Boolean(
        backdropEl?.getAttribute?.('data-aw-click-motion') === '1' ||
          document.documentElement?.getAttribute?.('data-aw-click-motion') === '1'
      );
    }

    function triggerFxAttr(el, attr, val, ms = 360) {
      if (!el || !isMotionActive()) return;
      el.removeAttribute(attr);
      try { void el.offsetWidth; } catch {}
      el.setAttribute(attr, val);
      clearTimeout(el[`__aw_${attr}`]);
      el[`__aw_${attr}`] = setTimeout(() => {
        try { el.removeAttribute(attr); } catch {}
      }, ms);
    }

    function triggerCopyCheckBounce(btn) {
      if (!btn) return;
      clearTimeout(btn.__awCopyTimer);
      if (!btn.__awOrigCopyHtml) btn.__awOrigCopyHtml = btn.innerHTML;
      btn.innerHTML = ICON_CHECK;
      if (isMotionActive()) {
        btn.removeAttribute('data-aw-checked-fx');
        try { void btn.offsetWidth; } catch {}
        btn.setAttribute('data-aw-checked-fx', '1');
      }
      btn.__awCopyTimer = setTimeout(() => {
        btn.__awCopyTimer = null;
        if (!btn.isConnected) return;
        btn.removeAttribute('data-aw-checked-fx');
        if (btn.__awOrigCopyHtml) {
          btn.innerHTML = btn.__awOrigCopyHtml;
          delete btn.__awOrigCopyHtml;
        }
      }, 480);
    }

    function onKeyDown(e) {
      if (!isOpen) return;
      if (e.key === 'Escape') {
        if (globalThis.AnchorWheelEntityActions?.isMenuOpen?.()) return;
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }

    function ensureDom() {
      if (backdropEl) return backdropEl;
      backdropEl = document.createElement('div');
      backdropEl.className = 'aw-finder-backdrop';
      backdropEl.setAttribute('data-aw-owned', '1');
      backdropEl.setAttribute('role', 'dialog');
      backdropEl.setAttribute('aria-modal', 'true');
      backdropEl.setAttribute('aria-label', '全局文件检索');
      backdropEl.innerHTML = `
        <div class="aw-finder-modal">
          <div class="aw-finder-head">
            <div class="aw-finder-title-wrap">
              <span class="aw-finder-title-icon">${ICONS.search || ''}</span>
              <div class="aw-finder-title-col">
                <div class="aw-finder-title">全局文件检索</div>
                <div class="aw-finder-subtitle" data-aw-ff-role="stats">按格式跨历史对话快速定位本机文件</div>
              </div>
            </div>
            <div class="aw-finder-head-actions">
              <button type="button" class="aw-finder-icon-btn" data-aw-ff-act="refresh" title="强制刷新索引">
                ${ICON_REFRESH}<span>刷新</span>
              </button>
              <button type="button" class="aw-finder-close-btn" data-aw-ff-act="close" title="关闭 (Esc)" aria-label="关闭">
                ${ICONS.close || '×'}
              </button>
            </div>
          </div>

          <div class="aw-finder-filters">
            <div class="aw-finder-search-row">
              <div class="aw-finder-input-wrap aw-finder-input-main">
                <span class="aw-finder-input-icon">${ICONS.search || ''}</span>
                <input type="text" id="aw-ff-query" class="aw-finder-input" placeholder="按文件名、路径或所在对话标题搜索…" autocomplete="off" spellcheck="false" />
                <button type="button" class="aw-finder-clear-btn" data-aw-ff-act="clear-query" title="清空关键词" hidden>×</button>
              </div>
              <div class="aw-finder-input-wrap aw-finder-input-ext">
                <input type="text" id="aw-ff-ext" class="aw-finder-input" placeholder="指定后缀，如 mp4, mov, wav" autocomplete="off" spellcheck="false" />
              </div>
            </div>

            <div class="aw-finder-cats" role="tablist" aria-label="文件格式分类">
              ${CATEGORIES.map(
                (c) =>
                  `<button type="button" class="aw-finder-cat-pill" data-aw-ff-cat="${c.id}" data-active="${c.id === state.category ? '1' : '0'}">${escapeHtml(c.label)}</button>`
              ).join('')}
            </div>

            <div class="aw-finder-subfilters">
              <select id="aw-ff-workspace" class="aw-finder-select" aria-label="按工作区筛选" title="按工作区筛选">
                <option value="">全部工作区</option>
              </select>
              <select id="aw-ff-time" class="aw-finder-select" aria-label="按时间范围筛选" title="按时间范围筛选">
                <option value="all">全部时间</option>
                <option value="7d">近 7 天</option>
                <option value="30d">近 30 天</option>
              </select>
              <select id="aw-ff-sort" class="aw-finder-select" aria-label="排序方式" title="排序方式">
                <option value="recent">最近活跃</option>
                <option value="size">文件大小</option>
                <option value="name">文件名</option>
              </select>
              <label class="aw-finder-check">
                <input type="checkbox" id="aw-ff-existing" checked />
                <span>仅看本机仍存在的文件</span>
              </label>
            </div>
          </div>

          <div class="aw-finder-notice" data-aw-ff-role="notice" hidden></div>

          <div class="aw-finder-body" data-aw-ff-role="body"></div>
        </div>
      `;

      // Backdrop click to close
      backdropEl.addEventListener('click', (e) => {
        if (e.target === backdropEl) close();
      });

      const queryEl = backdropEl.querySelector('#aw-ff-query');
      const clearQueryBtn = backdropEl.querySelector('[data-aw-ff-act="clear-query"]');
      const extEl = backdropEl.querySelector('#aw-ff-ext');
      const wsEl = backdropEl.querySelector('#aw-ff-workspace');
      const timeEl = backdropEl.querySelector('#aw-ff-time');
      const sortEl = backdropEl.querySelector('#aw-ff-sort');
      const existingEl = backdropEl.querySelector('#aw-ff-existing');

      const scheduleSearch = () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          void runSearch({ refresh: false });
        }, 200);
      };

      queryEl.addEventListener('input', () => {
        state.query = queryEl.value;
        clearQueryBtn.hidden = !state.query;
        scheduleSearch();
      });
      queryEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(debounceTimer);
          void runSearch({ refresh: false });
        }
      });

      extEl.addEventListener('input', () => {
        state.extensions = extEl.value;
        syncCategoryPills();
        scheduleSearch();
      });
      extEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          clearTimeout(debounceTimer);
          void runSearch({ refresh: false });
        }
      });

      wsEl.addEventListener('change', () => {
        state.workspace = wsEl.value;
        void runSearch({ refresh: false });
      });

      timeEl.addEventListener('change', () => {
        state.timeRange = timeEl.value;
        void runSearch({ refresh: false });
      });

      sortEl.addEventListener('change', () => {
        state.sortBy = sortEl.value;
        void runSearch({ refresh: false });
      });

      existingEl.addEventListener('change', () => {
        state.onlyExisting = existingEl.checked;
        void runSearch({ refresh: false });
      });

      backdropEl.addEventListener('click', async (e) => {
        const catBtn = e.target.closest?.('[data-aw-ff-cat]');
        if (catBtn) {
          const nextCat = catBtn.getAttribute('data-aw-ff-cat') || 'all';
          state.category = nextCat;
          if (state.extensions.trim()) {
            state.extensions = '';
            extEl.value = '';
          }
          syncCategoryPills();
          triggerFxAttr(catBtn, 'data-aw-pill-fx', '1', 280);
          void runSearch({ refresh: false });
          return;
        }

        const actBtn = e.target.closest?.('[data-aw-ff-act]');
        if (actBtn) {
          const act = actBtn.getAttribute('data-aw-ff-act');
          if (act === 'close') {
            close();
          } else if (act === 'refresh') {
            if (!state.loading) {
              triggerFxAttr(actBtn, 'data-aw-spin-fx', '1', 520);
              void runSearch({ refresh: true });
            }
          } else if (act === 'clear-query') {
            state.query = '';
            queryEl.value = '';
            clearQueryBtn.hidden = true;
            queryEl.focus();
            void runSearch({ refresh: false });
          } else if (act === 'retry') {
            void runSearch({ refresh: true });
          } else if (act === 'reset-filters') {
            state.category = 'all';
            state.extensions = '';
            state.workspace = '';
            state.timeRange = 'all';
            state.query = '';
            state.sortBy = 'recent';
            state.onlyExisting = true;
            syncInputsFromState();
            void runSearch({ refresh: false });
          } else if (act === 'show-missing') {
            state.onlyExisting = false;
            existingEl.checked = false;
            void runSearch({ refresh: false });
          }
          return;
        }

        const itemBtn = e.target.closest?.('[data-aw-ff-item-act]');
        if (itemBtn) {
          const card = itemBtn.closest('[data-aw-ff-idx]');
          const idx = Number(card?.getAttribute('data-aw-ff-idx'));
          const item = itemsByIdx.get(idx);
          if (!item) return;
          const act = itemBtn.getAttribute('data-aw-ff-item-act');
          if (act === 'open') {
            if (!item.exists) {
              onNotify('该文件已不在原路径，无法直接打开');
              return;
            }
            if (onOpenFile) {
              close();
              await onOpenFile(item);
            }
          } else if (act === 'open-conv') {
            if (onOpenConversation) {
              const res = await onOpenConversation(item);
              if (res !== false) close();
            } else {
              const ok = await copyPlainText(item.conversationId);
              onNotify(ok ? `已复制对话 ID：${item.conversationId}` : '无法复制对话 ID');
            }
          } else if (act === 'reveal') {
            if (!item.exists) {
              onNotify('该文件已不在原路径，无法定位文件夹');
              return;
            }
            if (onRevealFile) {
              await onRevealFile(item);
            }
          } else if (act === 'quote') {
            if (!item.exists) {
              onNotify('该文件已不在原路径，无法直接引用');
              return;
            }
            const EA = globalThis.AnchorWheelEntityActions;
            const roots = getWorkspaceRoots() || [];
            const formatted = EA?.formatEntityForComposer
              ? EA.formatEntityForComposer({ kind: 'file', path: item.path, isDirectory: false }, roots)
              : `@${String(item.path || '').replace(/\\/g, '/')} `;
            if (!formatted) {
              onNotify('该路径受安全策略保护，未插入输入框');
              return;
            }
            if (onQuoteFile) {
              const res = await onQuoteFile(item, formatted);
              if (res !== false) triggerCopyCheckBounce(itemBtn);
            } else {
              const ok = await copyPlainText(formatted);
              if (ok) triggerCopyCheckBounce(itemBtn);
              onNotify(ok ? '已复制文件引用，可直接粘贴到对话框' : '复制文件引用失败');
            }
          } else if (act === 'copy') {
            const ok = await copyPlainText(item.path);
            if (ok) triggerCopyCheckBounce(itemBtn);
            onNotify(ok ? '已复制文件完整路径' : '复制路径失败');
          }
        }
      });

      backdropEl.addEventListener('contextmenu', (e) => {
        if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) return;
        const card = e.target?.closest?.('.aw-finder-card[data-aw-ff-idx]');
        if (!card) return;
        const idx = Number(card.getAttribute('data-aw-ff-idx'));
        const item = itemsByIdx.get(idx);
        if (!item) return;
        e.preventDefault();
        e.stopPropagation();
        const entity = {
          kind: item.exists ? 'file' : 'unresolved_ref',
          category: item.exists ? 'local_file_previewable' : 'missing_file',
          openable: Boolean(item.exists),
          path: item.path,
          resolvedPath: item.exists ? item.path : '',
          rawTarget: item.name || item.path,
          title: item.name || item.path,
          isDirectory: false,
          conversationId: item.conversationId || '',
        };
        if (onContextMenuItem) {
          onContextMenuItem(entity, item, e);
          return;
        }
        const EA = globalThis.AnchorWheelEntityActions;
        if (!EA?.openEntityContextMenu) return;
        EA.openEntityContextMenu({
          doc: backdropEl.ownerDocument || document,
          entity,
          x: e.clientX,
          y: e.clientY,
          workspaceRoots: getWorkspaceRoots() || [],
          theme: backdropEl.getAttribute('data-aw-theme') || getTheme() || 'auto',
          handlers: {
            onQuoteToComposer: async (quoteText) => {
              if (onQuoteFile) {
                await onQuoteFile(item, quoteText);
              } else {
                const ok = await copyPlainText(quoteText);
                onNotify(ok ? '已复制文件引用' : '复制文件引用失败');
              }
            },
            onOpenTab: onOpenFile
              ? async () => {
                  close();
                  await onOpenFile(item);
                }
              : null,
            onOpenConversation: onOpenConversation
              ? async () => {
                  const res = await onOpenConversation(item);
                  if (res !== false) close();
                }
              : null,
            onReveal: onRevealFile
              ? async () => {
                  await onRevealFile(item);
                }
              : null,
            onOpenParent: onRevealFile
              ? async () => {
                  await onRevealFile({ ...item, preferDirectory: true });
                }
              : null,
            onCopyPath: async (p) => {
              const ok = await copyPlainText(p);
              onNotify(ok ? '已复制文件完整路径' : '复制路径失败');
            },
            onCopyText: async (txt, msg) => {
              const ok = await copyPlainText(txt);
              onNotify(ok ? (msg || '已复制到剪贴板') : '复制失败');
            },
            onPinAnchor: onPinAnchor
              ? async () => {
                  await onPinAnchor(item);
                }
              : null,
          },
        });
      });

      container.appendChild(backdropEl);
      applyThemeAttr();
      applyClickMotionAttr();
      const enhancer = globalThis.AnchorWheelSettingsModal?.enhanceSelect;
      if (typeof enhancer === 'function') {
        customSelectCtrls = [wsEl, timeEl, sortEl]
          .filter(Boolean)
          .map((sel) => enhancer(sel, { themeHost: backdropEl, portalRoot: container || document.body }))
          .filter(Boolean);
      }
      return backdropEl;
    }

    function syncCategoryPills() {
      if (!backdropEl) return;
      const hasCustomExt = Boolean(state.extensions.trim());
      backdropEl.querySelectorAll('[data-aw-ff-cat]').forEach((btn) => {
        const cat = btn.getAttribute('data-aw-ff-cat');
        btn.setAttribute('data-active', !hasCustomExt && cat === state.category ? '1' : '0');
        btn.setAttribute('data-dimmed', hasCustomExt ? '1' : '0');
      });
    }

    function syncInputsFromState() {
      if (!backdropEl) return;
      const queryEl = backdropEl.querySelector('#aw-ff-query');
      const clearQueryBtn = backdropEl.querySelector('[data-aw-ff-act="clear-query"]');
      const extEl = backdropEl.querySelector('#aw-ff-ext');
      const wsEl = backdropEl.querySelector('#aw-ff-workspace');
      const timeEl = backdropEl.querySelector('#aw-ff-time');
      const sortEl = backdropEl.querySelector('#aw-ff-sort');
      const existingEl = backdropEl.querySelector('#aw-ff-existing');
      if (queryEl) queryEl.value = state.query;
      if (clearQueryBtn) clearQueryBtn.hidden = !state.query;
      if (extEl) extEl.value = state.extensions;
      if (wsEl) wsEl.value = state.workspace;
      if (timeEl) timeEl.value = state.timeRange;
      if (sortEl) sortEl.value = state.sortBy;
      if (existingEl) existingEl.checked = state.onlyExisting;
      customSelectCtrls.forEach((c) => c?.refresh?.());
      syncCategoryPills();
    }

    function syncWorkspacesSelect(workspaces) {
      if (!backdropEl) return;
      const wsEl = backdropEl.querySelector('#aw-ff-workspace');
      if (!wsEl) return;
      const list = Array.isArray(workspaces) ? workspaces : [];
      const prevVal = state.workspace;
      const opts = ['<option value="">全部工作区</option>'];
      let hasSelected = !prevVal;
      for (const ws of list) {
        const val = String(ws.path || '');
        if (!val) continue;
        if (val === prevVal) hasSelected = true;
        const label = ws.label || val;
        const countSuffix = ws.count ? ` (${ws.count})` : '';
        opts.push(`<option value="${escapeHtml(val)}" title="${escapeHtml(val)}">${escapeHtml(label + countSuffix)}</option>`);
      }
      if (!hasSelected && prevVal) {
        opts.push(`<option value="${escapeHtml(prevVal)}">${escapeHtml(prevVal)}</option>`);
      }
      wsEl.innerHTML = opts.join('');
      wsEl.value = prevVal;
      wsEl.__awCselect?.refresh?.();
    }

    function renderBody() {
      if (!backdropEl) return;
      const statsEl = backdropEl.querySelector('[data-aw-ff-role="stats"]');
      const noticeEl = backdropEl.querySelector('[data-aw-ff-role="notice"]');
      const bodyEl = backdropEl.querySelector('[data-aw-ff-role="body"]');
      const refreshBtn = backdropEl.querySelector('[data-aw-ff-act="refresh"]');

      if (refreshBtn) {
        refreshBtn.disabled = state.loading;
        refreshBtn.setAttribute('data-loading', state.loading ? '1' : '0');
      }

      if (noticeEl) {
        if (state.warning && !state.error) {
          noticeEl.hidden = false;
          noticeEl.textContent = state.warning;
        } else {
          noticeEl.hidden = true;
          noticeEl.textContent = '';
        }
      }

      if (state.loading) {
        if (statsEl) statsEl.textContent = '正在扫描历史对话文件索引…';
        bodyEl.innerHTML = `
          <div class="aw-finder-state aw-finder-state-loading" data-aw-ff-state="loading">
            <div class="aw-finder-spinner" aria-hidden="true"></div>
            <div class="aw-finder-state-title">正在检索跨对话文件记录…</div>
            <div class="aw-finder-state-sub">只读扫描对话索引与本地产物，不会修改任何原始文件</div>
          </div>
        `;
        return;
      }

      if (state.error) {
        if (statsEl) statsEl.textContent = '检索未能完成';
        bodyEl.innerHTML = `
          <div class="aw-finder-state aw-finder-state-error" data-aw-ff-state="error">
            <div class="aw-finder-state-title">检索失败</div>
            <div class="aw-finder-state-sub">${escapeHtml(state.error)}</div>
            <div class="aw-finder-state-actions">
              <button type="button" class="aw-finder-btn aw-finder-btn-primary" data-aw-ff-act="retry">重试检索</button>
            </div>
          </div>
        `;
        return;
      }

      const convText = state.conversationsScanned > 0 ? ` · 覆盖 ${state.conversationsScanned} 段对话` : '';
      if (statsEl) {
        statsEl.textContent = `匹配 ${state.totalMatched} 项${convText}`;
      }

      if (!state.items.length) {
        const hasFilter =
          state.category !== 'all' ||
          Boolean(state.extensions.trim()) ||
          Boolean(state.workspace) ||
          state.timeRange !== 'all' ||
          Boolean(state.query.trim());
        bodyEl.innerHTML = `
          <div class="aw-finder-state aw-finder-state-empty" data-aw-ff-state="empty">
            <div class="aw-finder-state-title">没有找到符合条件的文件</div>
            <div class="aw-finder-state-sub">${
              hasFilter
                ? '可尝试放宽关键词、时间范围或文件格式筛选。'
                : '暂未从本地对话索引中发现仍存在于磁盘的文件记录。'
            }</div>
            <div class="aw-finder-state-actions">
              ${
                hasFilter
                  ? '<button type="button" class="aw-finder-btn aw-finder-btn-primary" data-aw-ff-act="reset-filters">重置筛选</button>'
                  : ''
              }
              ${
                state.onlyExisting
                  ? '<button type="button" class="aw-finder-btn" data-aw-ff-act="show-missing">也查看已移动或删除的记录</button>'
                  : ''
              }
            </div>
          </div>
        `;
        return;
      }

      itemsByIdx.clear();
      const cardsHtml = state.items
        .map((item, idx) => {
          itemsByIdx.set(idx, item);
          const extLabel = (item.ext || 'FILE').toUpperCase();
          const sizeLabel = item.exists ? formatFileSize(item.sizeBytes) : '原路径已不存在';
          const timeLabel = formatRelativeTime(item.conversationUpdatedAtMs || item.mtimeMs);
          const convTitle = item.conversationTitle || `对话 ${String(item.conversationId || '').slice(0, 8)}`;
          const wsPill = item.workspaceLabel
            ? `<span class="aw-finder-meta-pill" title="${escapeHtml(item.workspacePath || '')}">${escapeHtml(item.workspaceLabel)}</span>`
            : '';
          const multiConvBadge =
            item.conversationCount > 1
              ? `<span class="aw-finder-meta-muted">等 ${item.conversationCount} 段对话</span>`
              : '';
          return `
            <div class="aw-finder-card" data-aw-ff-idx="${idx}" data-exists="${item.exists ? '1' : '0'}">
              <div class="aw-finder-card-main">
                <div class="aw-finder-card-top">
                  <span class="aw-finder-ext-badge" data-cat="${escapeHtml(item.category || 'other')}">${escapeHtml(extLabel)}</span>
                  <span class="aw-finder-filename" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
                  <span class="aw-finder-size" data-missing="${item.exists ? '0' : '1'}">${escapeHtml(sizeLabel)}</span>
                </div>
                <div class="aw-finder-card-meta">
                  <span class="aw-finder-conv-ref" title="${escapeHtml(convTitle)}">${ICON_CHAT}<span>${escapeHtml(convTitle)}</span></span>
                  ${multiConvBadge}
                  ${wsPill}
                  ${timeLabel ? `<span class="aw-finder-meta-time">${escapeHtml(timeLabel)}</span>` : ''}
                </div>
                <div class="aw-finder-card-path" title="${escapeHtml(item.path)}">${escapeHtml(item.dir || item.path)}</div>
              </div>
              <div class="aw-finder-card-actions">
                <button type="button" class="aw-finder-btn aw-finder-btn-primary" data-aw-ff-item-act="open" ${item.exists ? '' : 'disabled'} title="${item.exists ? '在右侧预览区打开此文件' : '文件已不在原路径'}">在右侧打开</button>
                <button type="button" class="aw-finder-btn aw-finder-btn-quote" data-aw-ff-item-act="quote" ${item.exists ? '' : 'disabled'} title="${item.exists ? '将此文件引用（@路径）填入对话输入框' : '文件已不在原路径'}">@ 引用</button>
                <button type="button" class="aw-finder-btn" data-aw-ff-item-act="open-conv" title="切换到记录该文件的对话">打开所在对话</button>
                <button type="button" class="aw-finder-icon-act" data-aw-ff-item-act="reveal" ${item.exists ? '' : 'disabled'} title="定位文件夹" aria-label="定位文件夹">${ICONS.folderOpen || ''}</button>
                <button type="button" class="aw-finder-icon-act" data-aw-ff-item-act="copy" title="复制完整路径" aria-label="复制路径">${ICONS.copy || ''}</button>
              </div>
            </div>
          `;
        })
        .join('');

      const footerHtml = state.truncated
        ? `<div class="aw-finder-foot-note">已显示前 ${state.items.length} 条结果（共匹配 ${state.totalMatched} 条），输入关键词或缩小格式分类可查看其余文件。</div>`
        : '';

      bodyEl.innerHTML = `<div class="aw-finder-list" data-aw-ff-state="results">${cardsHtml}</div>${footerHtml}`;
    }

    async function runSearch({ refresh = false } = {}) {
      const seq = ++reqSeq;
      state.loading = true;
      state.error = '';
      renderBody();

      try {
        const res = await searchFiles({
          category: state.category,
          extensions: state.extensions.trim(),
          onlyExisting: state.onlyExisting,
          workspace: state.workspace,
          timeRange: state.timeRange,
          query: state.query.trim(),
          sortBy: state.sortBy,
          limit: state.limit,
          refresh: Boolean(refresh),
        });
        if (seq !== reqSeq) return;
        state.loading = false;
        if (!res || res.ok === false) {
          state.error = String(res?.error || '未能获取检索结果');
          state.items = [];
          renderBody();
          return;
        }
        state.source = String(res.source || '');
        state.warning = String(res.warning || '');
        state.totalMatched = Number(res.totalMatched || 0);
        state.truncated = Boolean(res.truncated);
        state.conversationsScanned = Number(res.conversationsScanned || 0);
        state.workspaces = Array.isArray(res.workspaces) ? res.workspaces : [];
        state.items = Array.isArray(res.items) ? res.items : [];
        syncWorkspacesSelect(state.workspaces);
        renderBody();
      } catch (err) {
        if (seq !== reqSeq) return;
        state.loading = false;
        state.error = String(err?.message || err || '网络或进程通信异常');
        state.items = [];
        renderBody();
      }
    }

    function open(openOpts = {}) {
      ensureDom();
      applyThemeAttr(openOpts.theme);
      applyClickMotionAttr(openOpts.clickMotion);
      if (openOpts.category) state.category = String(openOpts.category);
      if (typeof openOpts.query === 'string') state.query = openOpts.query;
      syncInputsFromState();
      openCloseToken += 1;
      clearTimeout(closeAnimTimer);
      closeAnimTimer = null;
      backdropEl.removeAttribute('data-aw-closing');
      backdropEl.setAttribute('data-open', '1');
      if (isMotionActive()) {
        backdropEl.removeAttribute('data-aw-opening');
        try { void backdropEl.offsetWidth; } catch {}
        backdropEl.setAttribute('data-aw-opening', '1');
        const myToken = openCloseToken;
        setTimeout(() => {
          if (openCloseToken === myToken && backdropEl) {
            backdropEl.removeAttribute('data-aw-opening');
          }
        }, 210);
      } else {
        backdropEl.removeAttribute('data-aw-opening');
      }
      if (!isOpen) {
        isOpen = true;
        window.addEventListener('keydown', onKeyDown, true);
      }
      void runSearch({ refresh: Boolean(openOpts.refresh) });
      setTimeout(() => {
        const q = backdropEl?.querySelector('#aw-ff-query');
        if (q) {
          try { q.focus(); } catch {}
        }
      }, 30);
    }

    function close({ immediate = false } = {}) {
      if (!isOpen) return;
      isOpen = false;
      clearTimeout(debounceTimer);
      clearTimeout(closeAnimTimer);
      closeAnimTimer = null;
      window.removeEventListener('keydown', onKeyDown, true);
      try { globalThis.AnchorWheelSettingsModal?.closeAllCustomSelects?.(); } catch {}
      try { globalThis.AnchorWheelEntityActions?.closeMenu?.(); } catch {}
      if (!backdropEl) return;
      const myToken = ++openCloseToken;
      backdropEl.removeAttribute('data-aw-opening');
      if (!immediate && isMotionActive()) {
        backdropEl.setAttribute('data-aw-closing', '1');
        closeAnimTimer = setTimeout(() => {
          closeAnimTimer = null;
          if (openCloseToken !== myToken || isOpen || !backdropEl) return;
          backdropEl.removeAttribute('data-aw-closing');
          backdropEl.removeAttribute('data-open');
        }, 160);
      } else {
        backdropEl.removeAttribute('data-aw-closing');
        backdropEl.removeAttribute('data-open');
      }
    }

    function destroy() {
      close({ immediate: true });
      customSelectCtrls.forEach((c) => {
        try { c?.destroy?.(); } catch {}
      });
      customSelectCtrls = [];
      if (backdropEl) {
        backdropEl.remove();
        backdropEl = null;
      }
      itemsByIdx.clear();
    }

    return {
      open,
      close,
      destroy,
      isOpen: () => isOpen,
      refresh: () => runSearch({ refresh: true }),
      setTheme: (t) => applyThemeAttr(t),
      setClickMotion: (enabled) => applyClickMotionAttr(Boolean(enabled)),
    };
  }

  return {
    createFileFinderModal,
    formatFileSize,
    formatRelativeTime,
    CATEGORIES,
  };
});
