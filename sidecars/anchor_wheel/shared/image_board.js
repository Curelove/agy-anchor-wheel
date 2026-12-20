// AnchorWheel Image Board · GPU light table (Mode 1 + Mode 2 shared)
// Rendering model: ONE stage canvas drawn by WebGL2 (mipmapped NPOT textures + anisotropic filtering),
// automatic Canvas 2D fallback (software / headless / context loss). There are no per-image DOM layers,
// so Chromium can never show a stale low-resolution compositor tile while zooming back in.
// Zero third-party dependencies · Zero backdrop-filter · Theme-isolated (--aw-* + explicit dark stage)
// UMD (Node CommonJS + window.AnchorWheelImageBoard)
(function (root, factory) {
  const core =
    typeof module !== 'undefined' && module.exports
      ? require('./review_annot_core.js')
      : root.AnchorWheelReviewAnnotCore;
  const api = factory(core);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelImageBoard = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (AnnotCore) {
  'use strict';

  const ANNOT_COLORS = AnnotCore?.ANNOT_COLORS || ['#FF4D3D', '#2AD6C6', '#FFB800', '#52E085'];
  const MIN_ZOOM = 0.05;
  const MAX_ZOOM = 12;
  const MIN_TILE_W = 60;
  const MAX_TILE_W = 8192;
  const SAVE_DEBOUNCE_MS = 450;
  const LOD_DIRECT_LIMIT = 24;
  const SERVER_THUMB_PX = 320;
  const LOCAL_THUMB_PX = 384;
  const MAX_DECODE_CONCURRENCY = 3;
  const GPU_BUDGET_BYTES = 768 * 1024 * 1024;
  const CPU_BUDGET_BYTES = 512 * 1024 * 1024;
  const MAX_SOURCE_PIXELS = 64 * 1024 * 1024;
  const DEFAULT_MAX_IMPORT_BYTES = 24 * 1024 * 1024;
  const BG_STYLES = Object.freeze(['none', 'dots', 'grid']);
  const BG_LABELS = Object.freeze({ none: '纯色', dots: '点阵', grid: '参考网格线' });
  const BG_DEFAULT_STORAGE_KEY = 'aw-bd-bg-style-default';
  const STAGE_BG_CSS = '#161920';
  const STAGE_BG_RGB = [22 / 255, 25 / 255, 32 / 255];
  const CARD_BASE_RGB = [15 / 255, 18 / 255, 24 / 255];
  const CARD_BASE_CSS = '#0f1218';
  const SELECT_CSS = '#f4b740';
  const GRID_BASE = 32;
  const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif|ico|svg)$/i;

  const ic = (body, extra = '') =>
    `<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"${extra}>${body}</svg>`;

  const BOARD_ICONS = Object.freeze({
    back: ic('<polyline points="15 18 9 12 15 6"/>'),
    arrange: ic('<rect x="3" y="3" width="7" height="9" rx="1.2"/><rect x="14" y="3" width="7" height="5" rx="1.2"/><rect x="14" y="12" width="7" height="9" rx="1.2"/><rect x="3" y="16" width="7" height="5" rx="1.2"/>'),
    fit: ic('<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>'),
    reset: ic('<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>'),
    refresh: ic('<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>'),
    folderPlus: ic('<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/>'),
    annot: ic('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
    more: '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    lock: ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
    unlock: ic('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/>'),
    openFile: ic('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>'),
    folder: ic('<path d="M5 19a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4l2 3h9a2 2 0 0 1 2 2v1"/><path d="M3 17l2.5-7h15.5l-2.2 7.4A2 2 0 0 1 16.9 19H5z"/>'),
    aspect: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 9h2v2"/><path d="M16 15h-2v-2"/>'),
    front: ic('<rect x="9" y="9" width="12" height="12" rx="1.5"/><path d="M5 15H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 3h9A1.5 1.5 0 0 1 14.5 4.5V5"/>'),
    focus: ic('<circle cx="12" cy="12" r="3"/><path d="M3 9V5a2 2 0 0 1 2-2h4"/><path d="M15 3h4a2 2 0 0 1 2 2v4"/><path d="M21 15v4a2 2 0 0 1-2 2h-4"/><path d="M9 21H5a2 2 0 0 1-2-2v-4"/>'),
    rect: ic('<rect x="4" y="5" width="16" height="14" rx="2"/>'),
    lasso: ic('<path d="M7 18c-3-1.2-4.5-4-4-7 .6-3.8 4.4-6.5 9-6.5 5 0 9 3 9 6.8 0 3.7-3.7 6.7-8.5 6.7-1.7 0-3.2-.3-4.5-.8"/><circle cx="7" cy="18" r="2"/>'),
    arrow: ic('<line x1="5" y1="19" x2="19" y2="5"/><polyline points="10 5 19 5 19 14"/>'),
    undo: ic('<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>'),
    redo: ic('<polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/>'),
    send: ic('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>'),
    close: ic('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
    broken: ic('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="15" x2="9" y2="9"/><line x1="9" y1="9" x2="14" y2="14"/><line x1="14" y1="14" x2="17" y2="11"/><line x1="17" y1="11" x2="21" y2="15"/>'),
    chevron: ic('<polyline points="6 9 12 15 18 9"/>'),
    trash: ic('<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>'),
    grid: ic('<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/><line x1="15" y1="3" x2="15" y2="21"/>'),
    dots: '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor"><circle cx="6" cy="6" r="1.5"/><circle cx="12" cy="6" r="1.5"/><circle cx="18" cy="6" r="1.5"/><circle cx="6" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="18" cy="12" r="1.5"/><circle cx="6" cy="18" r="1.5"/><circle cx="12" cy="18" r="1.5"/><circle cx="18" cy="18" r="1.5"/></svg>',
    plain: ic('<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/>'),
    enter: ic('<polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>'),
    contrast: ic('<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>'),
    actual: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 10v5"/><path d="M16 10v5"/><path d="M12 11.2v.1"/><path d="M12 13.8v.1"/>'),
    remove: ic('<rect x="4" y="4" width="16" height="16" rx="2"/><line x1="9" y1="12" x2="15" y2="12"/>'),
    copy: ic('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>'),
    alignH: ic('<rect x="3" y="6" width="5" height="12" rx="1"/><rect x="10" y="6" width="5" height="12" rx="1"/><rect x="17" y="6" width="4" height="12" rx="1"/>'),
    alignW: ic('<rect x="6" y="3" width="12" height="5" rx="1"/><rect x="6" y="10" width="12" height="5" rx="1"/><rect x="6" y="17" width="12" height="4" rx="1"/>'),
    help: ic('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 1.7-2.5 2-2.5 3.5"/><path d="M12 17v.1"/>'),
    image: ic('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="M21 15l-5-5L5 21"/>'),
  });

  // ── Pure helpers (exported for Node unit tests) ─────────────────────────────
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normPathKey(p) {
    return String(p || '').trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }

  function baseName(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/);
    return parts[parts.length - 1] || clean;
  }

  function clamp(v, lo, hi) {
    const n = Number(v);
    if (!Number.isFinite(n)) return lo;
    return Math.max(lo, Math.min(hi, n));
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function indexToLetters(idx) {
    if (AnnotCore?.indexToLetters) return AnnotCore.indexToLetters(idx);
    let n = Math.max(0, Math.floor(Number(idx) || 0));
    let out = '';
    do {
      out = String.fromCharCode(65 + (n % 26)) + out;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return out;
  }

  function shapeChineseName(type) {
    if (type === 'lasso' || type === 'lasso_curve') return '圈画';
    if (type === 'arrow') return '箭头';
    if (type === 'ellipse') return '椭圆框';
    return '框选';
  }

  function normalizeBgStyle(value, fallback = 'dots') {
    const s = String(value ?? '').trim().toLowerCase();
    if (BG_STYLES.includes(s)) return s;
    return BG_STYLES.includes(fallback) ? fallback : 'dots';
  }

  function stripWrappingQuotes(s) {
    const t = String(s ?? '').trim();
    if (t.length >= 2) {
      const a = t[0];
      const b = t[t.length - 1];
      if ((a === '"' && b === '"') || (a === "'" && b === "'") || (a === '`' && b === '`')) return t.slice(1, -1).trim();
    }
    return t;
  }

  /** Normalize a pasted/typed local path (quotes, file:///, vscode-file://vscode-app/, antigravity-ide://file). */
  function parsePathInput(raw) {
    let s = stripWrappingQuotes(raw);
    if (!s) return '';
    if (/^antigravity-ide:\/\/file/i.test(s)) s = 'file://' + s.replace(/^antigravity-ide:\/\/file/i, '');
    else if (/^vscode-file:\/\/vscode-app/i.test(s)) s = 'file://' + s.replace(/^vscode-file:\/\/vscode-app/i, '');
    if (/^file:\/\//i.test(s)) {
      try {
        const u = new URL(s);
        let p = decodeURIComponent(u.pathname || '');
        if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
        else if (u.host) p = `\\\\${u.host}${p.replace(/\//g, '\\')}`;
        s = p;
      } catch {
        s = s.replace(/^file:\/+/i, '');
      }
    }
    return s.trim();
  }

  function isPathLikeInput(raw) {
    const s = stripWrappingQuotes(raw);
    if (!s) return false;
    if (/^[A-Za-z]:[\\/]/.test(s)) return true;
    if (/^\\\\[^\\\s]/.test(s)) return true;
    if (/^(?:file|vscode-file|antigravity-ide):\/\//i.test(s)) return true;
    if (/^~[\\/]/.test(s)) return true;
    if (/^\/[^/\s]+\/\S/.test(s)) return true;
    return false;
  }

  /** Split multi-path text (newline or " ; " separated, Windows "Copy as path" friendly). */
  function splitPathList(raw) {
    const text = String(raw ?? '');
    const pieces = text
      .split(/\r?\n|\s*;\s*(?=["'`]?(?:[A-Za-z]:[\\/]|\\\\|file:|vscode-file:|\/))/)
      .map((x) => x.trim())
      .filter(Boolean);
    return pieces.filter(isPathLikeInput);
  }

  const BOARD_COMMAND_SPECS = Object.freeze([
    { id: 'bg-grid', slash: '/grid', title: '背景：参考网格线', keywords: ['网格', '格线', '参考线', 'grid', 'bg', '背景'], icon: 'grid' },
    { id: 'bg-dots', slash: '/dots', title: '背景：点阵', keywords: ['点阵', '圆点', 'dots', 'bg', '背景'], icon: 'dots' },
    { id: 'bg-none', slash: '/none', title: '背景：纯色无网格', keywords: ['纯色', '无网格', '干净', 'none', 'bg', '背景'], icon: 'plain' },
    { id: 'arrange', slash: '/arrange', title: '一键排齐全部卡片', keywords: ['排齐', '整理', '排列', '瀑布流', 'arrange'], icon: 'arrange' },
    { id: 'fit', slash: '/fit', title: '适应窗口（看全部）', keywords: ['适应', '全部', '总览', 'fit'], icon: 'fit', hint: '0' },
    { id: 'actual', slash: '/1:1', title: '选中卡片按实际像素显示', keywords: ['实际像素', '原始尺寸', '100', '1:1', 'actual'], icon: 'actual', hint: '1' },
    { id: 'align-h', slash: '/h', title: '选中卡片等高排成一行', keywords: ['等高', '一行', '横排', 'row', 'height'], icon: 'alignH' },
    { id: 'align-w', slash: '/w', title: '选中卡片等宽排成一列', keywords: ['等宽', '一列', '竖排', 'col', 'width'], icon: 'alignW' },
    { id: 'gray', slash: '/gray', title: '黑白明暗检查（开/关）', keywords: ['黑白', '灰度', '明暗', 'gray'], icon: 'contrast', hint: 'G' },
    { id: 'annot', slash: '/ai', title: '开关「圈选发 AI」', keywords: ['圈选', '批注', '标注', '发ai', 'annot'], icon: 'annot' },
    { id: 'select-all', slash: '/all', title: '全选卡片', keywords: ['全选', 'all'], icon: 'focus', hint: 'Ctrl+A' },
    { id: 'remove', slash: '/rm', title: '从画板移出选中卡片（不删原文件）', keywords: ['移出', '移除', '删除', 'remove'], icon: 'remove', hint: 'Del' },
    { id: 'lock', slash: '/lock', title: '锁定或解锁选中卡片', keywords: ['锁定', '解锁', 'lock'], icon: 'lock' },
    { id: 'copy-paths', slash: '/copy', title: '复制选中卡片的路径', keywords: ['复制路径', '路径', 'copy'], icon: 'copy', hint: 'Ctrl+C' },
    { id: 'siblings', slash: '/siblings', title: '载入同目录全部文件', keywords: ['同目录', '文件夹', 'siblings'], icon: 'folderPlus' },
    { id: 'refresh', slash: '/refresh', title: '重新扫描并刷新文件', keywords: ['刷新', '重新扫描', 'refresh'], icon: 'refresh' },
    { id: 'reset', slash: '/reset', title: '重置排版（清除保存的位置）', keywords: ['重置', '恢复默认', 'reset'], icon: 'reset' },
    { id: 'undo', slash: '/undo', title: '撤销上一步画板操作', keywords: ['撤销', 'undo'], icon: 'undo', hint: 'Ctrl+Z' },
    { id: 'help', slash: '/?', title: '快捷键一览', keywords: ['帮助', '快捷键', 'help', '?'], icon: 'help' },
  ]);

  function matchBoardCommands(query, specs = BOARD_COMMAND_SPECS, { isAvailable } = {}) {
    const list = (Array.isArray(specs) ? specs : BOARD_COMMAND_SPECS).filter(
      (s) => s && (!isAvailable || isAvailable(s.id))
    );
    const q = String(query ?? '').trim().toLowerCase();
    if (!q || q === '/') return list.slice();
    const body = q.startsWith('/') ? q.slice(1) : q;
    const scored = [];
    list.forEach((s, order) => {
      const slash = String(s.slash || '').replace(/^\//, '').toLowerCase();
      const kws = (s.keywords || []).map((k) => String(k).toLowerCase());
      let score = -1;
      if (slash === body) score = 100;
      else if (slash.startsWith(body)) score = 80;
      else if (kws.includes(body)) score = 70;
      else if (kws.some((k) => k.startsWith(body))) score = 60;
      else if (String(s.title || '').toLowerCase().includes(body)) score = 50;
      else if (kws.some((k) => k.includes(body))) score = 40;
      if (score >= 0) scored.push({ s, score, order });
    });
    scored.sort((a, b) => b.score - a.score || a.order - b.order);
    return scored.map((x) => x.s);
  }

  function computeMasonryLayout(items, { defaultTileWidth = 340, gap = 24, maxCols = 4 } = {}) {
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    const out = {};
    if (!list.length) return out;

    const tileW = Math.max(MIN_TILE_W, Math.round(Number(defaultTileWidth) || 340));
    const spacing = Math.max(0, Math.round(Number(gap) ?? 24));
    const cols = Math.max(1, Math.min(Math.max(1, Math.floor(Number(maxCols) || 4)), list.length));
    const colHeights = new Array(cols).fill(0);

    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const key = String(it.key || it.name || it.path || `item_${i}`);
      let bestCol = 0;
      for (let c = 1; c < cols; c++) {
        if (colHeights[c] < colHeights[bestCol]) bestCol = c;
      }

      const nw = Number(it.naturalWidth || 0);
      const nh = Number(it.naturalHeight || 0);
      const rawRatio = nw > 0 && nh > 0 ? nw / nh : 4 / 3;
      const clampedRatio = clamp(rawRatio, 0.35, 3.2);
      const h = Math.max(60, Math.round(tileW / clampedRatio));
      const x = bestCol * (tileW + spacing);
      const y = colHeights[bestCol];
      colHeights[bestCol] = y + h + spacing;

      out[key] = {
        path: String(it.path || ''),
        x,
        y,
        w: tileW,
        h,
        z: i + 1,
        locked: false,
      };
    }

    return out;
  }

  function mergeLayoutWithItems(items, savedLayout, opts = {}) {
    const list = Array.isArray(items) ? items.filter(Boolean) : [];
    if (!list.length) return {};

    const savedMap =
      savedLayout && typeof savedLayout === 'object'
        ? savedLayout.items && typeof savedLayout.items === 'object'
          ? savedLayout.items
          : savedLayout
        : null;

    if (!savedMap || typeof savedMap !== 'object') {
      return computeMasonryLayout(list, opts);
    }

    const restored = {};
    const newItems = [];
    let maxX = -Infinity;
    let minY = Infinity;
    let maxZ = 0;
    let restoredCount = 0;

    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const key = String(it.key || it.name || it.path || `item_${i}`);
      const rec = savedMap[key];
      if (
        rec &&
        typeof rec === 'object' &&
        Number.isFinite(Number(rec.x)) &&
        Number.isFinite(Number(rec.y)) &&
        Number.isFinite(Number(rec.w)) &&
        Number.isFinite(Number(rec.h)) &&
        Number(rec.w) >= 20 &&
        Number(rec.h) >= 20
      ) {
        const x = Math.round(Number(rec.x) * 100) / 100;
        const y = Math.round(Number(rec.y) * 100) / 100;
        const w = clamp(Number(rec.w), MIN_TILE_W, MAX_TILE_W);
        const h = clamp(Number(rec.h), 24, MAX_TILE_W);
        const z = Number.isFinite(Number(rec.z)) && Number(rec.z) > 0 ? Math.round(Number(rec.z)) : i + 1;
        restored[key] = {
          path: String(it.path || rec.path || ''),
          x,
          y,
          w,
          h,
          z,
          locked: Boolean(rec.locked),
        };
        restoredCount += 1;
        if (x + w > maxX) maxX = x + w;
        if (y < minY) minY = y;
        if (z > maxZ) maxZ = z;
      } else {
        newItems.push(it);
      }
    }

    if (restoredCount === 0) {
      return computeMasonryLayout(list, opts);
    }

    if (newItems.length > 0) {
      const packCols = Math.min(Math.max(1, Number(opts.maxCols) || 4), Math.min(3, newItems.length));
      const newLayout = computeMasonryLayout(newItems, { ...opts, maxCols: packCols });
      const offsetX = Number.isFinite(maxX) ? Math.round(maxX + 48) : 0;
      const offsetY = Number.isFinite(minY) ? Math.round(minY) : 0;
      for (const it of newItems) {
        const key = String(it.key || it.name || it.path);
        const nl = newLayout[key];
        if (!nl) continue;
        maxZ += 1;
        restored[key] = {
          ...nl,
          x: nl.x + offsetX,
          y: nl.y + offsetY,
          z: maxZ,
        };
      }
    }

    return restored;
  }

  /**
   * Place freshly dropped/pasted items around a world point.
   * Single item: centred on the point (optionally never wider than its natural pixel width).
   * Several items: compact masonry block whose bounding box is centred on the point.
   */
  function computeDropPlacement(items, { centerX = 0, centerY = 0, tileWidth = 340, gap = 24, maxCols = 4, capToNatural = true } = {}) {
    const list = (Array.isArray(items) ? items : []).filter((it) => it && (it.key || it.path));
    const out = {};
    if (!list.length) return out;
    const baseW = clamp(Number(tileWidth) || 340, MIN_TILE_W, MAX_TILE_W);
    const ratioOf = (it) => {
      const nw = Number(it.naturalWidth || 0);
      const nh = Number(it.naturalHeight || 0);
      return nw > 0 && nh > 0 ? clamp(nw / nh, 0.02, 50) : 4 / 3;
    };
    if (list.length === 1) {
      const it = list[0];
      const nw = Number(it.naturalWidth || 0);
      const w = capToNatural && nw > 0 ? clamp(Math.min(baseW, nw), MIN_TILE_W, MAX_TILE_W) : baseW;
      const h = clamp(w / ratioOf(it), 24, MAX_TILE_W);
      out[String(it.key || it.path)] = {
        x: Math.round((centerX - w / 2) * 100) / 100,
        y: Math.round((centerY - h / 2) * 100) / 100,
        w: Math.round(w * 100) / 100,
        h: Math.round(h * 100) / 100,
      };
      return out;
    }
    const spacing = Math.max(0, Number(gap) || 0);
    const cols = Math.max(1, Math.min(Math.max(1, Number(maxCols) || 4), list.length, Math.ceil(Math.sqrt(list.length * 1.4))));
    const colH = new Array(cols).fill(0);
    const tmp = [];
    for (const it of list) {
      let best = 0;
      for (let c = 1; c < cols; c++) if (colH[c] < colH[best]) best = c;
      const h = clamp(baseW / ratioOf(it), 24, MAX_TILE_W);
      tmp.push({ key: String(it.key || it.path), x: best * (baseW + spacing), y: colH[best], w: baseW, h });
      colH[best] += h + spacing;
    }
    const totalW = cols * baseW + (cols - 1) * spacing;
    const totalH = Math.max(...colH) - spacing;
    const ox = centerX - totalW / 2;
    const oy = centerY - totalH / 2;
    for (const t of tmp) {
      out[t.key] = {
        x: Math.round((t.x + ox) * 100) / 100,
        y: Math.round((t.y + oy) * 100) / 100,
        w: Math.round(t.w * 100) / 100,
        h: Math.round(t.h * 100) / 100,
      };
    }
    return out;
  }

  function getWorldShapeBounds(shape) {
    if (!shape || typeof shape !== 'object') return null;
    if (shape.type === 'lasso' || shape.type === 'lasso_curve') {
      const pts = Array.isArray(shape.points) ? shape.points : [];
      if (!pts.length) return null;
      let x1 = Infinity;
      let y1 = Infinity;
      let x2 = -Infinity;
      let y2 = -Infinity;
      for (const pt of pts) {
        const px = Number(pt?.x);
        const py = Number(pt?.y);
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        if (px < x1) x1 = px;
        if (py < y1) y1 = py;
        if (px > x2) x2 = px;
        if (py > y2) y2 = py;
      }
      if (!Number.isFinite(x1)) return null;
      return { x1, y1, x2, y2 };
    }
    const rx1 = Number(shape.x1);
    const ry1 = Number(shape.y1);
    const rx2 = Number(shape.x2);
    const ry2 = Number(shape.y2);
    if (![rx1, ry1, rx2, ry2].every(Number.isFinite)) return null;
    return {
      x1: Math.min(rx1, rx2),
      y1: Math.min(ry1, ry2),
      x2: Math.max(rx1, rx2),
      y2: Math.max(ry1, ry2),
    };
  }

  function rectsIntersect(a, b, pad = 0) {
    return !(
      a.x2 + pad < b.x1 ||
      a.x1 - pad > b.x2 ||
      a.y2 + pad < b.y1 ||
      a.y1 - pad > b.y2
    );
  }

  function buildBoardAnnotationPrompt({
    title = '',
    sourcePath = '',
    sourceType = '',
    items = [],
    annotations = [],
  } = {}) {
    const pending = (Array.isArray(annotations) ? annotations : []).filter((a) => a && a.status !== 'sent');
    const lines = [];
    const hasCaptures = pending.some((a) => Boolean(a.capturePath));

    if (hasCaptures) {
      lines.push(
        '请先使用 read_file 读取下方画板圈选标注图查看具体位置；图中彩色编号（如 [1-A]、[1-B]）与下方说明一一对应。'
      );
      lines.push('');
    }

    const cleanTitle = String(title || '').trim();
    const cleanSource = String(sourcePath || '').trim();
    const typeLabel =
      sourceType === 'directory' ? '目录画板' : sourceType === 'markdown' ? '文档文件画板' : '文件画板';
    if (cleanSource || cleanTitle) {
      if (cleanTitle && cleanSource && cleanTitle !== cleanSource) {
        lines.push(`- 画板来源（${typeLabel}）：${cleanTitle}（\`${cleanSource}\`）`);
      } else {
        lines.push(`- 画板来源（${typeLabel}）：\`${cleanSource || cleanTitle}\``);
      }
    }

    const captureEntries = pending.filter((a) => a.capturePath);
    if (captureEntries.length) {
      lines.push('- 标注截图列表：');
      captureEntries.forEach((ann, idx) => {
        const seq = Number(ann.seq) || idx + 1;
        lines.push(`  - [批注 ${seq}] \`${ann.capturePath}\``);
      });
    }

    if (!pending.length) {
      lines.push('');
      lines.push('（当前未附带具体批注条目）');
      return lines.join('\n');
    }

    const itemByKey = new Map();
    for (const it of Array.isArray(items) ? items : []) {
      if (it?.key) itemByKey.set(it.key, it);
    }

    pending.forEach((ann, idx) => {
      const seq = Number(ann.seq) || idx + 1;
      const note = String(ann.note || '').trim() || '（未填写文字说明，请结合标注截图位置核查）';
      lines.push('');
      if (note.includes('\n')) {
        lines.push(`### 批注 ${seq}`);
        lines.push(note);
      } else {
        lines.push(`### 批注 ${seq}：${note}`);
      }
      if (ann.capturePath) {
        lines.push(`- 标注截图：\`${ann.capturePath}\``);
      }

      const rawOverlaps = Array.isArray(ann.overlappingItems) ? ann.overlappingItems : [];
      const resolvedOverlaps = [];
      const seenPaths = new Set();
      for (const ov of rawOverlaps) {
        const p = String(ov?.path || itemByKey.get(ov?.key)?.path || '').trim();
        const name = String(ov?.name || itemByKey.get(ov?.key)?.name || baseName(p)).trim();
        if (!p) continue;
        const k = normPathKey(p);
        if (seenPaths.has(k)) continue;
        seenPaths.add(k);
        resolvedOverlaps.push({ path: p, name, kind: ov?.itemKind || itemByKey.get(ov?.key)?.itemKind || (IMAGE_EXT_RE.test(p) ? "image" : "file") });
      }

      if (resolvedOverlaps.length === 1) {
        lines.push(`- 涉及文件（${resolvedOverlaps[0].kind}）：\`${resolvedOverlaps[0].path}\``);
      } else if (resolvedOverlaps.length > 1) {
        lines.push(`- 涉及文件（共 ${resolvedOverlaps.length} 项）：`);
        for (const ov of resolvedOverlaps) {
          lines.push(`  - ${ov.name} [${ov.kind}]：\`${ov.path}\``);
        }
      }

      const shapes = Array.isArray(ann.shapes) ? ann.shapes : [];
      if (shapes.length) {
        shapes.forEach((sh, si) => {
          const badge = sh.badgeLabel || `[${seq}-${indexToLetters(si)}]`;
          const touched = Array.isArray(sh.touchedNames) && sh.touchedNames.length
            ? ` · 覆盖：${sh.touchedNames.join('、')}`
            : '';
          lines.push(`- ${badge} ${shapeChineseName(sh.type)}${touched}`);
        });
      }
    });

    return lines.join('\n');
  }

  // ── Easing ─────────────────────────────────────────────────────────────────
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  /** Small damped spring used when an image lands on the board (scale 0.92 -> ~1.015 -> 1). */
  const landingScale = (t) => 1 - 0.08 * Math.exp(-7 * t) * Math.cos(10.5 * t);

  // ── GPU renderer (WebGL2) ──────────────────────────────────────────────────
  const VS_QUAD = `#version 300 es
in vec2 a_pos;
uniform vec4 u_rect;
uniform vec2 u_res;
uniform vec4 u_uv;
out vec2 v_uv;
out vec2 v_css;
void main() {
  vec2 css = u_rect.xy + a_pos * u_rect.zw;
  v_css = css;
  v_uv = mix(u_uv.xy, u_uv.zw, a_pos);
  vec2 clip = css / u_res * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

  const FS_IMAGE = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_css;
uniform sampler2D u_tex;
uniform float u_alpha;
uniform float u_gray;
out vec4 outColor;
void main() {
  vec4 c = texture(u_tex, v_uv);
  float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  c.rgb = mix(c.rgb, vec3(l), u_gray);
  outColor = c * u_alpha;
}`;

  const FS_BOX = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_css;
uniform vec4 u_box;
uniform float u_radius;
uniform float u_soft;
uniform vec4 u_color;
out vec4 outColor;
float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
void main() {
  vec2 c = u_box.xy + u_box.zw * 0.5;
  float d = sdBox(v_css - c, u_box.zw * 0.5, u_radius);
  float a = 1.0 - smoothstep(-u_soft, u_soft, d);
  outColor = u_color * a;
}`;

  // Multi-level world grid: every power-of-two level fades in by its on-screen spacing,
  // so zooming never pops and coarse lines naturally read stronger (reference-grid hierarchy).
  const FS_BG = `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_css;
uniform vec3 u_view;
uniform vec3 u_bg;
uniform float u_style;
uniform float u_dpr;
out vec4 outColor;
void main() {
  vec3 col = u_bg;
  if (u_style > 0.5) {
    vec2 world = (v_css - u_view.xy) / u_view.z;
    float k0 = ceil(log2(12.0 / (${GRID_BASE.toFixed(1)} * u_view.z)));
    float inten = 0.0;
    for (int i = 0; i < 6; i++) {
      float S = ${GRID_BASE.toFixed(1)} * exp2(k0 + float(i));
      float sp = S * u_view.z;
      float a = clamp(log2(sp / 12.0) / 4.4, 0.0, 1.0);
      if (a <= 0.0) continue;
      vec2 f = abs(fract(world / S + 0.5) - 0.5) * sp;
      if (u_style > 1.5) {
        float dpx = min(f.x, f.y) * u_dpr;
        inten = max(inten, clamp(1.0 - dpx, 0.0, 1.0) * a * 0.17);
      } else {
        float r = mix(0.6, 1.6, a);
        float m = clamp((r - length(f)) * u_dpr + 0.5, 0.0, 1.0);
        inten = max(inten, m * a * 0.30);
      }
    }
    col = mix(col, vec3(1.0), inten);
  }
  outColor = vec4(col, 1.0);
}`;

  function createGlRenderer(canvas, { allowSoftware = false, onLost = null } = {}) {
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
        failIfMajorPerformanceCaveat: !allowSoftware,
      });
    } catch {
      gl = null;
    }
    if (!gl) return null;

    const makeProgram = (vsSrc, fsSrc, uniformNames) => {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(sh);
          gl.deleteShader(sh);
          throw new Error(log || 'shader compile failed');
        }
        return sh;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.bindAttribLocation(prog, 0, 'a_pos');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link failed');
      const u = {};
      for (const n of uniformNames) u[n] = gl.getUniformLocation(prog, n);
      return { prog, u };
    };

    let progImg;
    let progBox;
    let progBg;
    try {
      const common = ['u_rect', 'u_res', 'u_uv'];
      progImg = makeProgram(VS_QUAD, FS_IMAGE, [...common, 'u_tex', 'u_alpha', 'u_gray']);
      progBox = makeProgram(VS_QUAD, FS_BOX, [...common, 'u_box', 'u_radius', 'u_soft', 'u_color']);
      progBg = makeProgram(VS_QUAD, FS_BG, [...common, 'u_view', 'u_bg', 'u_style', 'u_dpr']);
    } catch {
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
      return null;
    }

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const aniso =
      gl.getExtension('EXT_texture_filter_anisotropic') || gl.getExtension('WEBKIT_EXT_texture_filter_anisotropic');
    const maxAniso = aniso ? Math.max(1, Math.min(8, Number(gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) || 1)) : 1;
    const maxTex = Math.max(1024, Math.min(16384, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096));
    const store = new Map();
    let bytesUsed = 0;
    let lost = false;
    let destroyed = false;

    const onCtxLost = (ev) => {
      try { ev.preventDefault(); } catch {}
      if (destroyed) return;
      lost = true;
      store.clear();
      bytesUsed = 0;
      try { onLost?.(); } catch {}
    };
    canvas.addEventListener('webglcontextlost', onCtxLost, false);

    const makeTexture = (src) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
      return tex;
    };

    function release(key, level) {
      const ent = store.get(key);
      if (!ent) return;
      const levels = level ? [level] : Object.keys(ent);
      for (const lv of levels) {
        const rec = ent[lv];
        if (!rec) continue;
        if (!lost) for (const t of rec.tiles) gl.deleteTexture(t.tex);
        bytesUsed -= rec.bytes;
        delete ent[lv];
      }
      if (!Object.keys(ent).length) store.delete(key);
    }

    async function upload(key, level, source, w, h) {
      if (lost || destroyed) throw new Error('context unavailable');
      const tiles = [];
      try {
        while (gl.getError() !== gl.NO_ERROR) { /* drain stale errors */ }
        if (w <= maxTex && h <= maxTex) {
          tiles.push({ tex: makeTexture(source), sx: 0, sy: 0, sw: w, sh: h });
        } else {
          for (let sy = 0; sy < h; sy += maxTex) {
            for (let sx = 0; sx < w; sx += maxTex) {
              const sw = Math.min(maxTex, w - sx);
              const sh = Math.min(maxTex, h - sy);
              const bmp = await createImageBitmap(source, sx, sy, sw, sh, { premultiplyAlpha: 'premultiply' });
              if (lost || destroyed) {
                try { bmp.close(); } catch {}
                throw new Error('context unavailable');
              }
              tiles.push({ tex: makeTexture(bmp), sx, sy, sw, sh });
              try { bmp.close(); } catch {}
            }
          }
        }
        const err = gl.getError();
        if (err === gl.OUT_OF_MEMORY || err === gl.INVALID_VALUE || err === gl.INVALID_OPERATION) {
          throw new Error(`texture upload failed (${err})`);
        }
      } catch (e) {
        if (!lost) for (const t of tiles) gl.deleteTexture(t.tex);
        throw e;
      }
      release(key, level);
      const bytes = Math.round((w * h * 4 * 4) / 3);
      const ent = store.get(key) || {};
      ent[level] = { w, h, bytes, tiles };
      store.set(key, ent);
      bytesUsed += bytes;
      return bytes;
    }

    function render(frame) {
      if (lost || destroyed) return false;
      const { cssW, cssH, dpr } = frame;
      const pw = Math.max(1, Math.round(cssW * dpr));
      const ph = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      gl.viewport(0, 0, pw, ph);
      gl.bindVertexArray(vao);

      gl.disable(gl.BLEND);
      gl.useProgram(progBg.prog);
      gl.uniform4f(progBg.u.u_rect, 0, 0, cssW, cssH);
      gl.uniform2f(progBg.u.u_res, cssW, cssH);
      gl.uniform4f(progBg.u.u_uv, 0, 0, 1, 1);
      gl.uniform3f(progBg.u.u_view, frame.panX, frame.panY, frame.zoom);
      gl.uniform3f(progBg.u.u_bg, STAGE_BG_RGB[0], STAGE_BG_RGB[1], STAGE_BG_RGB[2]);
      gl.uniform1f(progBg.u.u_style, frame.bgStyle === 'grid' ? 2 : frame.bgStyle === 'dots' ? 1 : 0);
      gl.uniform1f(progBg.u.u_dpr, dpr);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.activeTexture(gl.TEXTURE0);
      const shadows = frame.draws.length <= 400;
      for (const d of frame.draws) {
        const a = clamp(d.alpha, 0, 1);
        if (a <= 0.002) continue;
        gl.useProgram(progBox.prog);
        gl.uniform2f(progBox.u.u_res, cssW, cssH);
        gl.uniform4f(progBox.u.u_uv, 0, 0, 1, 1);
        if (shadows) {
          const soft = 10;
          gl.uniform4f(progBox.u.u_rect, d.x - soft * 2, d.y - soft * 2 + 4, d.w + soft * 4, d.h + soft * 4);
          gl.uniform4f(progBox.u.u_box, d.x, d.y + 4, d.w, d.h);
          gl.uniform1f(progBox.u.u_radius, 3);
          gl.uniform1f(progBox.u.u_soft, soft);
          gl.uniform4f(progBox.u.u_color, 0, 0, 0, 0.42 * a);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
        gl.uniform4f(progBox.u.u_rect, d.x, d.y, d.w, d.h);
        gl.uniform4f(progBox.u.u_box, d.x, d.y, d.w, d.h);
        gl.uniform1f(progBox.u.u_radius, 0);
        gl.uniform1f(progBox.u.u_soft, 0.5);
        gl.uniform4f(progBox.u.u_color, CARD_BASE_RGB[0] * a, CARD_BASE_RGB[1] * a, CARD_BASE_RGB[2] * a, a);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        const ent = store.get(d.key);
        const lvl = ent?.full || ent?.thumb;
        if (!lvl) continue;
        const fit = Math.min(d.w / lvl.w, d.h / lvl.h);
        const rw = lvl.w * fit;
        const rh = lvl.h * fit;
        const rx = d.x + (d.w - rw) / 2;
        const ry = d.y + (d.h - rh) / 2;
        gl.useProgram(progImg.prog);
        gl.uniform2f(progImg.u.u_res, cssW, cssH);
        gl.uniform4f(progImg.u.u_uv, 0, 0, 1, 1);
        gl.uniform1i(progImg.u.u_tex, 0);
        gl.uniform1f(progImg.u.u_alpha, a);
        gl.uniform1f(progImg.u.u_gray, frame.gray ? 1 : 0);
        for (const t of lvl.tiles) {
          gl.bindTexture(gl.TEXTURE_2D, t.tex);
          gl.uniform4f(progImg.u.u_rect, rx + t.sx * fit, ry + t.sy * fit, t.sw * fit, t.sh * fit);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
      }
      return true;
    }

    return {
      kind: 'webgl2',
      maxTextureSize: maxTex,
      budgetBytes: GPU_BUDGET_BYTES,
      upload,
      release,
      render,
      has: (key, level) => Boolean(store.get(key)?.[level]),
      levelInfo: (key) => {
        const ent = store.get(key);
        const lvl = ent?.full || ent?.thumb;
        return lvl ? { w: lvl.w, h: lvl.h, level: ent?.full ? 'full' : 'thumb' } : null;
      },
      getCaptureSource: () => null,
      bytesUsed: () => bytesUsed,
      isLost: () => lost,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        canvas.removeEventListener('webglcontextlost', onCtxLost, false);
        if (!lost) {
          for (const key of Array.from(store.keys())) release(key);
          try { gl.deleteBuffer(vbo); gl.deleteVertexArray(vao); } catch {}
          try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
        }
        store.clear();
      },
    };
  }

  // ── Canvas 2D fallback renderer ────────────────────────────────────────────
  function draw2dBackground(ctx, cssW, cssH, view, style, dpr) {
    ctx.fillStyle = STAGE_BG_CSS;
    ctx.fillRect(0, 0, cssW, cssH);
    if (style !== 'dots' && style !== 'grid') return;
    const k0 = Math.ceil(Math.log2(12 / (GRID_BASE * view.zoom)));
    const px = 1 / dpr;
    for (let i = 0; i < 5; i++) {
      const S = GRID_BASE * Math.pow(2, k0 + i);
      const sp = S * view.zoom;
      const a = clamp(Math.log2(sp / 12) / 4.4, 0, 1);
      if (a <= 0) continue;
      const wx0 = -view.panX / view.zoom;
      const wy0 = -view.panY / view.zoom;
      const startX = Math.ceil(wx0 / S) * S;
      const startY = Math.ceil(wy0 / S) * S;
      if (style === 'grid') {
        ctx.fillStyle = `rgba(255,255,255,${(0.17 * a).toFixed(3)})`;
        for (let wx = startX; wx * view.zoom + view.panX <= cssW; wx += S) {
          const sx = Math.round((wx * view.zoom + view.panX) * dpr) / dpr;
          ctx.fillRect(sx, 0, px, cssH);
        }
        for (let wy = startY; wy * view.zoom + view.panY <= cssH; wy += S) {
          const sy = Math.round((wy * view.zoom + view.panY) * dpr) / dpr;
          ctx.fillRect(0, sy, cssW, px);
        }
      } else {
        const count = (cssW / sp) * (cssH / sp);
        if (count > 9000) continue;
        const r = 0.6 + a;
        ctx.fillStyle = `rgba(255,255,255,${(0.3 * a).toFixed(3)})`;
        for (let wx = startX; wx * view.zoom + view.panX <= cssW + r; wx += S) {
          const sx = wx * view.zoom + view.panX;
          for (let wy = startY; wy * view.zoom + view.panY <= cssH + r; wy += S) {
            const sy = wy * view.zoom + view.panY;
            ctx.fillRect(sx - r, sy - r, r * 2, r * 2);
          }
        }
      }
    }
  }

  function createCanvas2dRenderer(canvas, { onAsyncReady = null } = {}) {
    let ctx = null;
    try {
      ctx = canvas.getContext('2d', { alpha: false });
    } catch {
      ctx = null;
    }
    if (!ctx) return null;
    const store = new Map();
    let bytesUsed = 0;
    let destroyed = false;

    const closeSrc = (src) => {
      try { if (src && typeof src.close === 'function') src.close(); } catch {}
    };

    function release(key, level) {
      const ent = store.get(key);
      if (!ent) return;
      const levels = level ? [level] : Object.keys(ent);
      for (const lv of levels) {
        const rec = ent[lv];
        if (!rec) continue;
        rec.dead = true;
        for (const s of rec.levels) closeSrc(s);
        bytesUsed -= rec.bytes;
        delete ent[lv];
      }
      if (!Object.keys(ent).length) store.delete(key);
    }

    async function upload(key, level, source, w, h, meta = {}) {
      release(key, level);
      const bytes = Math.round(w * h * 4);
      const ent = store.get(key) || {};
      ent[level] = { w, h, bytes, levels: [source], pending: new Set(), failed: new Set(), tainted: Boolean(meta.tainted), dead: false };
      store.set(key, ent);
      bytesUsed += bytes;
      return bytes;
    }

    function pickSource(rec, needPx) {
      let idx = needPx > 0 ? Math.max(0, Math.floor(Math.log2(rec.w / needPx))) : 0;
      while (idx > 0 && rec.w / Math.pow(2, idx) < 24) idx -= 1;
      if (
        idx > 0 &&
        !rec.levels[idx] &&
        !rec.pending.has(idx) &&
        !rec.failed.has(idx) &&
        typeof createImageBitmap === 'function'
      ) {
        rec.pending.add(idx);
        const tw = Math.max(1, Math.round(rec.w / Math.pow(2, idx)));
        const th = Math.max(1, Math.round(rec.h / Math.pow(2, idx)));
        createImageBitmap(rec.levels[0], { resizeWidth: tw, resizeHeight: th, resizeQuality: 'high' })
          .then((bmp) => {
            if (rec.dead || destroyed) {
              closeSrc(bmp);
              return;
            }
            rec.levels[idx] = bmp;
            try { onAsyncReady?.(); } catch {}
          })
          .catch(() => rec.failed.add(idx))
          .finally(() => rec.pending.delete(idx));
      }
      for (let i = idx; i >= 0; i--) if (rec.levels[i]) return rec.levels[i];
      return rec.levels[0];
    }

    function render(frame) {
      if (destroyed) return false;
      const { cssW, cssH, dpr } = frame;
      const pw = Math.max(1, Math.round(cssW * dpr));
      const ph = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      draw2dBackground(ctx, cssW, cssH, frame, frame.bgStyle, dpr);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const shadows = frame.draws.length <= 60;
      for (const d of frame.draws) {
        const a = clamp(d.alpha, 0, 1);
        if (a <= 0.002) continue;
        ctx.globalAlpha = a;
        if (shadows) {
          ctx.save();
          ctx.shadowColor = 'rgba(0,0,0,0.45)';
          ctx.shadowBlur = 16 * dpr;
          ctx.shadowOffsetY = 3 * dpr;
          ctx.fillStyle = CARD_BASE_CSS;
          ctx.fillRect(d.x, d.y, d.w, d.h);
          ctx.restore();
        } else {
          ctx.fillStyle = CARD_BASE_CSS;
          ctx.fillRect(d.x, d.y, d.w, d.h);
        }
        const ent = store.get(d.key);
        const rec = ent?.full || ent?.thumb;
        if (!rec) continue;
        const fit = Math.min(d.w / rec.w, d.h / rec.h);
        const rw = rec.w * fit;
        const rh = rec.h * fit;
        const src = pickSource(rec, rw * dpr);
        if (frame.gray) ctx.filter = 'grayscale(1)';
        try {
          ctx.drawImage(src, d.x + (d.w - rw) / 2, d.y + (d.h - rh) / 2, rw, rh);
        } catch {}
        if (frame.gray) ctx.filter = 'none';
      }
      ctx.globalAlpha = 1;
      return true;
    }

    return {
      kind: 'canvas2d',
      maxTextureSize: 32767,
      budgetBytes: CPU_BUDGET_BYTES,
      upload,
      release,
      render,
      has: (key, level) => Boolean(store.get(key)?.[level]),
      levelInfo: (key) => {
        const ent = store.get(key);
        const rec = ent?.full || ent?.thumb;
        return rec ? { w: rec.w, h: rec.h, level: ent?.full ? 'full' : 'thumb' } : null;
      },
      getCaptureSource: (key) => {
        const ent = store.get(key);
        const rec = ent?.full || ent?.thumb;
        if (!rec || rec.tainted) return null;
        return rec.levels[0] || null;
      },
      bytesUsed: () => bytesUsed,
      isLost: () => false,
      destroy() {
        if (destroyed) return;
        destroyed = true;
        for (const key of Array.from(store.keys())) release(key);
        store.clear();
      },
    };
  }

  // ── Board controller ───────────────────────────────────────────────────────

  const HELP_ROWS = Object.freeze([
    ['Enter', '在光标处查找对话文件、输入路径或指令'],
    ['Ctrl+V', '把截图或复制的文件路径粘贴到光标处'],
    ['拖入', '左侧对话的文件链接、资源管理器里的图片或文件夹，松手处就是落点'],
    ['滚轮', '以光标为中心缩放'],
    ['中键 / 空格+拖动', '平移画布（空白处左键拖动也可以）'],
    ['Shift+拖动', '框选多张卡片'],
    ['Del', '从画板移出选中图（不删原文件）'],
    ['Ctrl+Z', '撤销上一步画板操作'],
    ['0 / F / 1', '适应窗口 / 聚焦选中 / 实际像素'],
    ['G / B', '黑白明暗检查 / 轮换背景'],
    ['方向键', '微移选中图（按住 Shift 步长加大）'],
    ['Alt+拖动', '拖动时暂时关闭对齐吸附'],
  ]);

  function noopController() {
    const st = {
      sourceType: 'directory',
      sourcePath: '',
      itemCount: 0,
      siblingCount: 0,
      zoom: 1,
      panX: 0,
      panY: 0,
      selectedKeys: [],
      saveStatus: 'idle',
      annotMode: false,
      pendingCount: 0,
      sentCount: 0,
      layoutDirty: false,
      loadedFullCount: 0,
      texturesReady: 0,
      renderer: 'none',
      bgStyle: 'dots',
      extraCount: 0,
      removedKeys: [],
      commandOpen: false,
    };
    return {
      destroy() {},
      fitAll() {},
      focusItem: () => false,
      autoArrange() {},
      resetLayout: async () => {},
      refreshBoard: async () => false,
      flushSave: async () => false,
      setBgStyle: () => 'dots',
      dropPathsAt: async () => ({ ok: false, added: 0 }),
      externalDragHover: () => false,
      isClientPointOverStage: () => false,
      openCommandPalette: () => false,
      runCommand: () => false,
      getItemRect: () => null,
      getState: () => ({ ...st }),
    };
  }

  function mountImageBoard(hostEl, opts = {}) {
    if (!hostEl) return noopController();

    const doc = opts.doc || hostEl.ownerDocument || document;
    const win = doc.defaultView || window;
    const portalRoot = opts.portalRoot || doc.body;
    const resolveThemeHost = () =>
      opts.themeHost || hostEl.closest?.('[data-aw-theme]') || doc.documentElement;
    const perfNow = () =>
      win.performance && typeof win.performance.now === 'function' ? win.performance.now() : Date.now();
    const reducedMotion = (() => {
      try {
        return Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
      } catch {
        return false;
      }
    })();
    const maxImportBytes = Math.max(256 * 1024, Number(opts.maxImportBytes) || DEFAULT_MAX_IMPORT_BYTES);
    const readRememberedBg = () => {
      try {
        return normalizeBgStyle(win.localStorage?.getItem(BG_DEFAULT_STORAGE_KEY), 'dots');
      } catch {
        return 'dots';
      }
    };

    const state = {
      loading: false,
      error: '',
      sourceType: String(opts.sourceType || opts.initialData?.sourceType || 'auto'),
      sourcePath: String(opts.sourcePath || opts.initialData?.sourcePath || ''),
      parentDir: String(opts.initialData?.parentDir || ''),
      focusPath: String(opts.initialData?.focusPath || ''),
      title: String(opts.initialData?.title || baseName(opts.sourcePath || '') || '文件画板'),
      items: [],
      layoutMap: {},
      maxZ: 0,
      siblingCount: 0,
      totalImages: 0,
      truncated: false,
      skippedRemoteCount: 0,
      skippedMissingCount: 0,
      layoutCorrupt: false,
      noticeDismissed: false,
      zoom: 1,
      panX: 0,
      panY: 0,
      selectedKeys: new Set(),
      saveStatus: 'idle',
      layoutDirty: false,
      annotMode: false,
      annotSendStatus: 'idle',
      annotTool: 'rect',
      annotColor: ANNOT_COLORS[0],
      draftShapes: [],
      activeDraftShape: null,
      annotations: [],
      nextAnnotSeq: 1,
      sentExpanded: false,
      undoStack: [],
      redoStack: [],
      boardUndo: [],
      boardRedo: [],
      spaceHeld: false,
      narrow: false,
      destroyed: false,
      bgStyle: normalizeBgStyle(opts.bgStyle, readRememberedBg()),
      grayscale: false,
      extraItems: [],
      removedKeys: [],
      baseKeys: new Set(),
      freshKeys: new Set(),
      hoverKey: '',
      guides: [],
      marquee: null,
      dropGhost: null,
      pendingDrop: null,
      boardActive: true,
      lastPointer: { sx: 0, sy: 0, inside: false },
      cmd: { open: false, rows: [], active: 0, anchorWorld: null, anchorScreen: null, helpMode: false },
    };

    let target = { zoom: 1, panX: 0, panY: 0 };
    let viewAnim = null;
    let saveTimer = null;
    let resolveSeq = 0;
    let activeFloatingMenu = null;
    let activeFloatingAnchor = null;
    let pointerOp = null;
    let rafId = 0;
    let sortedCache = null;
    let itemIndex = new Map();
    let renderer = null;
    let rendererGen = 0;
    let overlayCtx = null;
    let lastReadyAttr = '';
    const itemAnims = new Map();
    let fading = [];
    const texState = new Map();
    const decodeQueue = [];
    let decodeActive = 0;
    const uploadQueue = [];
    let uploadBusy = false;

    hostEl.innerHTML = '';
    const root = doc.createElement('div');
    root.className = 'aw-bd-root';
    root.setAttribute('data-aw-owned', '1');
    root.setAttribute('data-bd-renderer', 'none');
    root.tabIndex = -1;

    const bgBtn = (style, icon, title) =>
      `<button type="button" class="aw-bd-bgseg-btn" role="radio" data-bd-bg="${style}" aria-checked="false" title="${title}" aria-label="${title}">${icon}</button>`;

    root.innerHTML = `
      <div class="aw-bd-topbar">
        <div class="aw-bd-top-left">
          ${opts.onClose ? `<button type="button" class="aw-bd-btn aw-bd-btn-ghost aw-bd-back-btn" data-bd-act="close" title="关闭画板并返回原视图">${BOARD_ICONS.back}<span class="aw-bd-hide-xs">返回</span></button>` : ''}
          <span class="aw-bd-title" data-bd-role="title"></span>
          <button type="button" class="aw-bd-btn aw-bd-filebar-btn" data-bd-act="free-board" title="切到自由文件画板">自由画板</button>
          <button type="button" class="aw-bd-btn aw-bd-filebar-btn" data-bd-act="dir-filter" hidden>仅图片</button>
          <button type="button" class="aw-bd-btn aw-bd-filebar-btn" data-bd-act="current-file" hidden>+ 放入当前文件</button>
          <button type="button" class="aw-bd-btn aw-bd-filebar-btn" data-bd-act="search-files">+ 对话文件</button>
          <span class="aw-bd-count" data-bd-role="count">0 张</span>
          <button type="button" class="aw-bd-btn aw-bd-btn-accent aw-bd-siblings-btn" data-bd-act="load-siblings" hidden></button>
        </div>
        <div class="aw-bd-top-right">
          <span class="aw-bd-save-status" data-bd-role="save-status" aria-live="polite"></span>
          <div class="aw-bd-bgseg" role="radiogroup" aria-label="画布背景" data-bd-role="bgseg">
            ${bgBtn('none', BOARD_ICONS.plain, '纯色背景（无网格）')}
            ${bgBtn('dots', BOARD_ICONS.dots, '点阵背景')}
            ${bgBtn('grid', BOARD_ICONS.grid, '参考网格线')}
          </div>
          <button type="button" class="aw-bd-btn aw-bd-btn-ghost aw-bd-zoom-btn" data-bd-act="fit" title="适应窗口 (0)">100%</button>
          <button type="button" class="aw-bd-btn aw-bd-arrange-btn" data-bd-act="arrange" title="按瀑布流一键排齐全部卡片">${BOARD_ICONS.arrange}<span>排齐</span></button>
          <button type="button" class="aw-bd-btn aw-bd-annot-btn" data-bd-act="toggle-annot" title="在画板上圈选位置并发送给 AI">${BOARD_ICONS.annot}<span class="aw-bd-hide-xs">圈选发 AI</span><span class="aw-bd-pill-badge" data-bd-role="annot-badge" hidden>0</span></button>
          <button type="button" class="aw-bd-btn aw-bd-btn-icon aw-bd-more-btn" data-bd-act="more" title="更多操作" aria-label="更多操作">${BOARD_ICONS.more}</button>
        </div>
      </div>

      <div class="aw-bd-notice" data-bd-role="notice" hidden>
        <span class="aw-bd-notice-text" data-bd-role="notice-text"></span>
        <button type="button" class="aw-bd-notice-close" data-bd-act="dismiss-notice" title="关闭提示">${BOARD_ICONS.close}</button>
      </div>

      <div class="aw-bd-stage" data-bd-role="stage" data-bg="dots">
        <canvas class="aw-bd-canvas" data-bd-role="canvas" aria-hidden="true"></canvas>
        <canvas class="aw-bd-overlay" data-bd-role="overlay" aria-hidden="true"></canvas>
        <svg class="aw-bd-annot-svg" data-bd-role="annot-svg" hidden></svg>
        <button type="button" class="aw-bd-cmd-chip" data-bd-act="open-cmd" title="按 Enter 在光标处查找对话文件、输入路径或指令">${BOARD_ICONS.enter}<span class="aw-bd-cmd-chip-text">路径 / 指令</span><kbd class="aw-bd-kbd">Enter</kbd></button>
        <div class="aw-bd-cmd" data-bd-role="cmd" role="dialog" aria-label="路径与指令" hidden>
          <div class="aw-bd-cmd-field">
            <span class="aw-bd-cmd-lead">${BOARD_ICONS.enter}</span>
            <input type="text" class="aw-bd-cmd-input" data-bd-role="cmd-input" spellcheck="false" autocomplete="off" placeholder="搜对话文件、粘贴路径，或输入 / 查看指令" />
          </div>
          <div class="aw-bd-cmd-list" data-bd-role="cmd-list" role="listbox"></div>
          <div class="aw-bd-cmd-foot">↑↓ 选择 · Tab 补全 · Enter 执行 · Esc 关闭</div>
        </div>
        <div class="aw-bd-state-layer" data-bd-role="state-layer" hidden></div>
      </div>

      <div class="aw-bd-annot-tray" data-bd-role="annot-tray" hidden>
        <div class="aw-bd-annot-bar">
          <div class="aw-bd-seg" role="group" aria-label="圈选工具">
            <button type="button" class="aw-bd-seg-btn" data-bd-tool="rect" data-active="1" title="矩形框选">${BOARD_ICONS.rect}<span>框选</span></button>
            <button type="button" class="aw-bd-seg-btn" data-bd-tool="lasso" data-active="0" title="自由圈画">${BOARD_ICONS.lasso}<span>圈画</span></button>
            <button type="button" class="aw-bd-seg-btn" data-bd-tool="arrow" data-active="0" title="箭头指向">${BOARD_ICONS.arrow}<span>箭头</span></button>
          </div>
          <div class="aw-bd-swatches" data-bd-role="swatches">
            ${ANNOT_COLORS.map(
              (c, idx) =>
                `<button type="button" class="aw-bd-swatch" data-bd-color="${c}" data-active="${idx === 0 ? '1' : '0'}" style="--aw-swatch:${c}" title="切换标注颜色"></button>`
            ).join('')}
          </div>
          <div class="aw-bd-annot-ops">
            <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-icon" data-bd-act="undo" title="撤销 (Ctrl+Z)" disabled>${BOARD_ICONS.undo}</button>
            <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-icon" data-bd-act="redo" title="重做 (Ctrl+Shift+Z)" disabled>${BOARD_ICONS.redo}</button>
            <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-ghost" data-bd-act="clear-draft" title="清空当前草稿图形" disabled>清空</button>
          </div>
          <input type="text" class="aw-bd-note-input" data-bd-role="note-input" placeholder="输入说明（可在画板上直接拖拽框选、圈画或画箭头）..." />
          <div class="aw-bd-annot-submit">
            <button type="button" class="aw-bd-btn aw-bd-btn-sm" data-bd-act="add-pending">加入待发</button>
            <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-primary" data-bd-act="send-ai">${BOARD_ICONS.send}<span data-bd-role="send-label">发给 AI</span></button>
          </div>
        </div>
        <p class="aw-bd-annot-send-status" data-bd-role="annot-send-status" role="status" hidden></p>
        <div class="aw-bd-annot-list-wrap" data-bd-role="annot-list-wrap" hidden></div>
      </div>
    `;

    hostEl.appendChild(root);

    const els = {
      title: root.querySelector('[data-bd-role="title"]'),
      count: root.querySelector('[data-bd-role="count"]'),
      siblingsBtn: root.querySelector('[data-bd-act="load-siblings"]'),
      saveStatus: root.querySelector('[data-bd-role="save-status"]'),
      bgSeg: root.querySelector('[data-bd-role="bgseg"]'),
      zoomBtn: root.querySelector('.aw-bd-zoom-btn'),
      annotToggleBtn: root.querySelector('[data-bd-act="toggle-annot"]'),
      annotBadge: root.querySelector('[data-bd-role="annot-badge"]'),
      moreBtn: root.querySelector('[data-bd-act="more"]'),
      notice: root.querySelector('[data-bd-role="notice"]'),
      noticeText: root.querySelector('[data-bd-role="notice-text"]'),
      stage: root.querySelector('[data-bd-role="stage"]'),
      canvas: root.querySelector('[data-bd-role="canvas"]'),
      overlay: root.querySelector('[data-bd-role="overlay"]'),
      annotSvg: root.querySelector('[data-bd-role="annot-svg"]'),
      cmd: root.querySelector('[data-bd-role="cmd"]'),
      cmdInput: root.querySelector('[data-bd-role="cmd-input"]'),
      cmdList: root.querySelector('[data-bd-role="cmd-list"]'),
      cmdChip: root.querySelector('[data-bd-act="open-cmd"]'),
      stateLayer: root.querySelector('[data-bd-role="state-layer"]'),
      annotTray: root.querySelector('[data-bd-role="annot-tray"]'),
      noteInput: root.querySelector('[data-bd-role="note-input"]'),
      undoBtn: root.querySelector('[data-bd-act="undo"]'),
      redoBtn: root.querySelector('[data-bd-act="redo"]'),
      clearDraftBtn: root.querySelector('[data-bd-act="clear-draft"]'),
      sendBtn: root.querySelector('[data-bd-act="send-ai"]'),
      sendLabel: root.querySelector('[data-bd-role="send-label"]'),
      sendStatus: root.querySelector('[data-bd-role="annot-send-status"]'),
      addPendingBtn: root.querySelector('[data-bd-act="add-pending"]'),
      annotListWrap: root.querySelector('[data-bd-role="annot-list-wrap"]'),
    };

    // ── Small utilities ─────────────────────────────────────────────────────
    function notify(msg) {
      if (msg && typeof opts.onNotify === 'function') opts.onNotify(msg);
    }

    function closeSrc(src) {
      try {
        if (src && typeof src.close === 'function') src.close();
      } catch {}
    }

    function closeFloatingMenu() {
      activeFloatingAnchor = null;
      if (activeFloatingMenu) {
        const fn = activeFloatingMenu;
        activeFloatingMenu = null;
        try { fn(); } catch {}
      }
    }

    function applyThemeCopyToEl(el) {
      if (!el) return;
      const th = resolveThemeHost();
      const val = th?.getAttribute?.('data-aw-theme') || '';
      if (val && val !== 'auto') el.setAttribute('data-aw-theme', val);
      else el.removeAttribute('data-aw-theme');
    }

    function isEditableTarget(t) {
      if (!t || t.nodeType !== 1) return false;
      const tag = String(t.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (t.isContentEditable) return true;
      return Boolean(t.closest?.('[contenteditable="true"], [role="textbox"]'));
    }

    function getPendingAnnotations() {
      return state.annotations.filter((a) => a && a.status !== 'sent');
    }

    function getSentAnnotations() {
      return state.annotations.filter((a) => a && a.status === 'sent');
    }

    const kindOf = (item) => item?.itemKind || (item?.isDirectory ? 'directory' : IMAGE_EXT_RE.test(item?.path || '') ? 'image' : 'file');
    const previewInfo = new Map();
    async function getPreview(item) {
      const key = item.key, cached = previewInfo.get(key);
      if (cached) return cached;
      const next = Promise.resolve().then(() => opts.onCardPreview?.(item.path,{isDirectory: !!item.isDirectory})).then(r => r?.ok === false ? {summary:r.error || '暂时没有预览'} : r || {}).catch(() => ({summary:'暂时没有预览'}));
      if (previewInfo.size >= 80) previewInfo.delete(previewInfo.keys().next().value);
      previewInfo.set(key,next);
      return next;
    }

    // Paint once per load, not once per frame. The output goes through the ordinary
    // mipmapped texture pool, its memory budget, the 2D fallback and composition.
    async function paintFileCard(item) {
      const p = await getPreview(item), kind = kindOf(item);
      const labels = {html:'网页',audio:'音频',video:'视频',markdown:'文稿',code:'代码',directory:'文件夹',pdf:'PDF',rich_doc:'文档',model3d:'三维模型',adobe:'设计文件',font:'字体',archive:'压缩包',file:'文件'};
      const accent = ({audio:'#98c9b2',html:'#dca987',video:'#b0bad4',code:'#9fbed0',directory:'#d4bb84'})[kind] || '#bfc8ba';
      const c = doc.createElement('canvas'); c.width=1024;c.height=640;
      const g=c.getContext('2d'); if(!g) throw Error('无法绘制文件卡片');
      g.scale(2,2);
      function line(t,x,y,px,color,max=462,weight='400',family='system-ui, sans-serif'){
        g.font=weight+' '+px+'px '+family;g.fillStyle=color;
        let s=String(t??'').replace(/[\r\n\t]+/g,' ').slice(0,300);
        if(g.measureText(s).width>max) {
          let lo=0,hi=s.length;
          while(lo<hi){const mid=Math.ceil((lo+hi)/2); if(g.measureText(s.slice(0,mid)+'…').width<=max)lo=mid;else hi=mid-1;}
          s=s.slice(0,lo)+'…';
        }
        g.fillText(s,x,y);
      }
      const name=item.name||baseName(item.path);
      const duration=Number(p.duration)||0;
      const time=duration ? Math.floor(duration/60)+':'+String(Math.floor(duration%60)).padStart(2,'0') : '';
      g.fillStyle='#20252a';g.fillRect(0,0,512,320);
      g.fillStyle=accent;g.fillRect(0,0,512,3);
      line(labels[kind]||'文件',22,32,15,accent,200,'600');
      const format=String(p.language||p.badge||name.split('.').pop()||'').toUpperCase().slice(0,24);
      g.textAlign='right';line(format,490,32,12,'#bdc7c9',180,'600');g.textAlign='left';
      g.fillStyle='#171c21';g.fillRect(16,48,480,183);
      g.save();g.beginPath();g.rect(16,48,480,183);g.clip();
      if ((kind==='video'||kind==='adobe'||kind==='pdf'||kind==='rich_doc'||kind==='model3d') && /^data:image\/(?:png|webp|jpe?g);base64,/i.test(p.dataUrl||'')){
        try{const im=await loadImageElement(p.dataUrl,false);const sc=Math.min(480/im.naturalWidth,183/im.naturalHeight);g.drawImage(im,256-im.naturalWidth*sc/2,139.5-im.naturalHeight*sc/2,im.naturalWidth*sc,im.naturalHeight*sc);}catch{}
        if(kind==='video'){g.fillStyle='#151a20cf';g.fillRect(24,192,82,28);line('▶  '+time,33,212,15,'#fff',66);}
      }else if(kind==='audio' && p.peaks?.length){
        const peaks=p.peaks, n=Math.min(120,peaks.length);
        g.fillStyle=accent;for(let i=0;i<n;i++){const h=1+Math.min(1,Math.abs(Number(peaks[Math.floor(i*peaks.length/n)])||0))*118;g.fillRect(28+i*456/n,141-h/2,Math.max(1,456/n-1),h);}
      }else if(kind==='html'){
        g.fillStyle='#333b40';g.fillRect(16,48,480,26);for(let i=0;i<3;i++){g.beginPath();g.fillStyle=i===0?accent:'#839196';g.arc(30+i*12,61,3,0,7);g.fill();}
        line(p.title||name,31,129,28,'#edf1ef',451,'600');line(p.summary||name,31,168,15,'#b7c4c6',451);
      }else if(kind==='directory' || p.lines?.length || p.headings?.length){
        const list=kind==='directory'?(p.entries||[]).map(e=>(e.isDirectory?'▸  ':'   ')+e.name):(p.lines?.length?p.lines:p.headings);
        const numbered=kind==='code'||kind==='markdown'||kind==='file';
        list.slice(0,7).forEach((t,i)=>{if(numbered)line(i+1,26,71+i*22,13,'#839297',28);line(t,numbered?59:30,71+i*22,15,'#dbe1e0',numbered?426:450,'400',kind==='code'?'ui-monospace, monospace':undefined);});
      }else{
        line(kind==='font'?'Aa  字样':format||labels[kind]||'文件',30,147,46,accent,450,'500');
        line(p.summary||labels[kind]||'本地文件',32,192,16,'#bfcccd');
      }
      g.restore();line(name,20,270,23,'#f3f3ee',469,'600');
      const sumStr=String(p.summary||'');
      const lineStat=p.lineCount&&!/\d+\s*行/.test(sumStr)?p.lineCount+' 行':'';
      const stats=[time,p.channels?p.channels+' 声道':'',p.sampleRate?p.sampleRate+' Hz':'',p.width&&p.height?p.width+' × '+p.height:'',lineStat,kind==='directory'?(p.fileCount??0)+' 个文件 · '+(p.dirCount??0)+' 个文件夹':'',sumStr].filter(Boolean).join(' · ');
      line(stats||p.title||labels[kind]||'本地文件',21,302,15,'#b3bfbe',469);
      return {source:c,w:c.width,h:c.height,naturalW:c.width,naturalH:c.height,kind:'card'};
    }

    function getItemRawUrl(item, bustCache = false) {
      let url = '';
      if (typeof opts.buildRawUrl === 'function' && item.path) {
        url = opts.buildRawUrl(item.path) || '';
      }
      if (!url) url = item.rawUrl || item.relRawUrl || '';
      if (!url) return '';
      if (bustCache) {
        const sep = url.includes('?') ? '&' : '?';
        url += `${sep}_r=${Date.now()}`;
      }
      return url;
    }

    function rebuildItemIndex() {
      itemIndex = new Map(state.items.map((it) => [it.key, it]));
      sortedCache = null;
    }

    function invalidateOrder() {
      sortedCache = null;
    }

    function getSortedItems() {
      if (!sortedCache) {
        sortedCache = state.items
          .filter((it) => state.layoutMap[it.key])
          .slice()
          .sort((a, b) => (state.layoutMap[a.key].z || 0) - (state.layoutMap[b.key].z || 0));
      }
      return sortedCache;
    }

    function getStageRect() {
      const r = els.stage?.getBoundingClientRect?.();
      if (!r || r.width < 10 || r.height < 10) {
        return { left: 0, top: 0, width: 960, height: 600, right: 960, bottom: 600 };
      }
      return r;
    }

    function measureStage() {
      return { w: els.stage?.clientWidth || 0, h: els.stage?.clientHeight || 0 };
    }

    function clientToWorld(clientX, clientY) {
      const r = getStageRect();
      const sx = clientX - r.left;
      const sy = clientY - r.top;
      return {
        x: (sx - state.panX) / state.zoom,
        y: (sy - state.panY) / state.zoom,
        sx,
        sy,
      };
    }

    function isClientPointOverStage(clientX, clientY) {
      const r = els.stage?.getBoundingClientRect?.();
      if (!r || r.width < 2 || r.height < 2) return false;
      return clientX >= r.left && clientX <= r.left + r.width && clientY >= r.top && clientY <= r.top + r.height;
    }

    function worldAtStageCenter() {
      const r = getStageRect();
      return { x: (r.width / 2 - target.panX) / target.zoom, y: (r.height / 2 - target.panY) / target.zoom };
    }

    function currentDpr() {
      return clamp(win.devicePixelRatio || 1, 1, 4);
    }

    // ── Render loop ─────────────────────────────────────────────────────────
    function requestRender() {
      if (rafId || state.destroyed) return;
      if (typeof win.requestAnimationFrame === 'function') {
        rafId = win.requestAnimationFrame(frame);
      } else {
        rafId = setTimeout(() => frame(perfNow()), 16);
      }
    }

    function frame() {
      rafId = 0;
      if (state.destroyed) return;
      const now = perfNow();
      let animating = stepView(now);
      animating = stepItemAnims(now) || animating;
      if (state.pendingDrop) animating = true;
      drawScene(now);
      syncCardLayers(now);
      if (animating) requestRender();
    }

    function setViewNow(zoom, panX, panY) {
      state.zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
      state.panX = Number(panX) || 0;
      state.panY = Number(panY) || 0;
      target = { zoom: state.zoom, panX: state.panX, panY: state.panY };
      viewAnim = null;
      onViewChanged();
    }

    function finishViewAnim() {
      if (!viewAnim) return;
      viewAnim = null;
      state.zoom = target.zoom;
      state.panX = target.panX;
      state.panY = target.panY;
      onViewChanged();
    }

    function onViewChanged() {
      syncZoomLabel();
      renderAnnotSvgOverlay();
      if (state.cmd.open && state.cmd.anchorWorld) positionCommandPaletteFromAnchor();
      requestRender();
    }

    function flyTo(zoom, panX, panY, { dur = 300 } = {}) {
      const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
      if (reducedMotion) {
        setViewNow(z, panX, panY);
        return;
      }
      const size = measureStage();
      const w = size.w || 960;
      const h = size.h || 600;
      target = { zoom: z, panX, panY };
      viewAnim = {
        mode: 'fly',
        from: { z: state.zoom, cx: (w / 2 - state.panX) / state.zoom, cy: (h / 2 - state.panY) / state.zoom },
        to: { z, cx: (w / 2 - panX) / z, cy: (h / 2 - panY) / z },
        w,
        h,
        start: perfNow(),
        dur,
      };
      syncZoomLabel();
      requestRender();
    }

    function stepView(now) {
      if (!viewAnim) return false;
      if (viewAnim.mode === 'fly') {
        const t = clamp((now - viewAnim.start) / viewAnim.dur, 0, 1);
        const e = easeInOutCubic(t);
        const { from, to } = viewAnim;
        const z = Math.exp(Math.log(from.z) + (Math.log(to.z) - Math.log(from.z)) * e);
        const cx = from.cx + (to.cx - from.cx) * e;
        const cy = from.cy + (to.cy - from.cy) * e;
        state.zoom = z;
        state.panX = viewAnim.w / 2 - cx * z;
        state.panY = viewAnim.h / 2 - cy * z;
        if (t >= 1) {
          state.zoom = target.zoom;
          state.panX = target.panX;
          state.panY = target.panY;
          viewAnim = null;
        }
      } else {
        const dt = clamp(now - (viewAnim.last || now - 16), 1, 64);
        viewAnim.last = now;
        const k = 1 - Math.exp(-dt / 55);
        const lz = Math.log(state.zoom);
        const lt = Math.log(target.zoom);
        const nl = lz + (lt - lz) * k;
        let z = Math.exp(nl);
        if (Math.abs(lt - nl) < 0.0025) z = target.zoom;
        state.zoom = z;
        state.panX = viewAnim.anchorS.sx - viewAnim.anchorW.x * z;
        state.panY = viewAnim.anchorS.sy - viewAnim.anchorW.y * z;
        if (z === target.zoom) {
          state.panX = target.panX;
          state.panY = target.panY;
          viewAnim = null;
        }
      }
      renderAnnotSvgOverlay();
      if (state.cmd.open && state.cmd.anchorWorld) positionCommandPaletteFromAnchor();
      return true;
    }

    function startMoveAnim(key, fromRect, now = perfNow()) {
      if (reducedMotion || !fromRect) return;
      itemAnims.set(key, {
        kind: 'move',
        from: { x: fromRect.x, y: fromRect.y, w: fromRect.w, h: fromRect.h },
        start: now,
        dur: 320,
      });
    }

    function startAppearAnim(key, delay = 0) {
      if (reducedMotion) return;
      itemAnims.set(key, { kind: 'appear', start: perfNow() + delay, dur: 560 });
    }

    function stepItemAnims(now) {
      let active = false;
      for (const [key, an] of itemAnims) {
        if (now - an.start >= an.dur || !state.layoutMap[key]) itemAnims.delete(key);
        else active = true;
      }
      if (fading.length) {
        const keep = [];
        for (const f of fading) {
          if (now - f.start < 200) {
            keep.push(f);
            active = true;
          } else if (!itemIndex.has(f.key)) {
            renderer?.release?.(f.key);
            texState.delete(f.key);
          }
        }
        fading = keep;
      }
      return active;
    }

    function getDisplayRect(key, now) {
      const l = state.layoutMap[key];
      if (!l) return null;
      const an = itemAnims.get(key);
      if (!an) return { x: l.x, y: l.y, w: l.w, h: l.h, alpha: 1 };
      if (an.kind === 'move') {
        const e = easeOutCubic(clamp((now - an.start) / an.dur, 0, 1));
        return {
          x: an.from.x + (l.x - an.from.x) * e,
          y: an.from.y + (l.y - an.from.y) * e,
          w: an.from.w + (l.w - an.from.w) * e,
          h: an.from.h + (l.h - an.from.h) * e,
          alpha: 1,
        };
      }
      if (now < an.start) return { x: l.x, y: l.y, w: l.w, h: l.h, alpha: 0 };
      const s = landingScale((now - an.start) / 1000);
      const alpha = clamp((now - an.start) / 140, 0, 1);
      const cx = l.x + l.w / 2;
      const cy = l.y + l.h / 2;
      return { x: cx - (l.w * s) / 2, y: cy - (l.h * s) / 2, w: l.w * s, h: l.h * s, alpha };
    }

    function drawScene(now) {
      if (!renderer) return;
      const size = measureStage();
      if (size.w < 2 || size.h < 2) return;
      const dpr = currentDpr();
      const z = state.zoom;
      const px = state.panX;
      const py = state.panY;
      const draws = [];
      for (const it of getSortedItems()) {
        const rect = getDisplayRect(it.key, now);
        if (!rect) continue;
        const sx = rect.x * z + px;
        const sy = rect.y * z + py;
        const sw = rect.w * z;
        const sh = rect.h * z;
        if (sx > size.w || sy > size.h || sx + sw < 0 || sy + sh < 0) continue;
        if (sw < 0.25 && sh < 0.25) continue;
        draws.push({ key: it.key, x: sx, y: sy, w: sw, h: sh, alpha: rect.alpha });
      }
      for (const f of fading) {
        const t = clamp((now - f.start) / 200, 0, 1);
        const s = 1 - 0.04 * t;
        const cx = f.rect.x + f.rect.w / 2;
        const cy = f.rect.y + f.rect.h / 2;
        draws.push({
          key: f.key,
          x: (cx - (f.rect.w * s) / 2) * z + px,
          y: (cy - (f.rect.h * s) / 2) * z + py,
          w: f.rect.w * s * z,
          h: f.rect.h * s * z,
          alpha: 1 - t,
          ghost: true,
        });
      }
      try {
        renderer.render({
          cssW: size.w,
          cssH: size.h,
          dpr,
          panX: px,
          panY: py,
          zoom: z,
          bgStyle: state.bgStyle,
          gray: state.grayscale,
          draws,
        });
      } catch {}
      drawOverlay(size, dpr, draws, now);
      scheduleVisibleLoads(draws, dpr, now);
    }

    // ── Overlay (selection, hover, guides, drop ghost) ───────────────────────
    function roundRectPath(ctx, x, y, w, h, r) {
      const rr = Math.max(0, Math.min(r, w / 2, h / 2));
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.lineTo(x + w - rr, y);
      ctx.arcTo(x + w, y, x + w, y + rr, rr);
      ctx.lineTo(x + w, y + h - rr);
      ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
      ctx.lineTo(x + rr, y + h);
      ctx.arcTo(x, y + h, x, y + h - rr, rr);
      ctx.lineTo(x, y + rr);
      ctx.arcTo(x, y, x + rr, y, rr);
      ctx.closePath();
    }

    function drawLabel(ctx, text, x, y, maxW, { align = 'left', bg = 'rgba(10,12,16,0.84)', fg = '#eef2f8' } = {}) {
      ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
      let t = String(text || '');
      const limit = Math.max(30, maxW);
      while (t.length > 3 && ctx.measureText(t).width > limit - 14) t = t.slice(0, -2);
      if (t !== String(text || '')) t = `${t.replace(/…$/, '')}…`;
      const tw = ctx.measureText(t).width;
      const bw = tw + 14;
      const bh = 22;
      const bx = align === 'center' ? x - bw / 2 : x;
      roundRectPath(ctx, bx, y, bw, bh, 6);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(t, bx + 7, y + bh / 2 + 0.5);
      return { w: bw, h: bh };
    }

    function drawLockBadge(ctx, x, y) {
      roundRectPath(ctx, x, y, 18, 18, 5);
      ctx.fillStyle = 'rgba(10,12,16,0.82)';
      ctx.fill();
      ctx.strokeStyle = '#eef2f8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.rect(x + 5, y + 8.5, 8, 6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + 9, y + 8.5, 2.6, Math.PI, 0);
      ctx.stroke();
    }

    function drawOverlay(size, dpr, draws, now) {
      const c = els.overlay;
      if (!c) return;
      const pw = Math.max(1, Math.round(size.w * dpr));
      const ph = Math.max(1, Math.round(size.h * dpr));
      if (c.width !== pw) c.width = pw;
      if (c.height !== ph) c.height = ph;
      if (!overlayCtx) {
        try {
          overlayCtx = c.getContext('2d');
        } catch {
          overlayCtx = null;
        }
      }
      const ctx = overlayCtx;
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size.w, size.h);
      const drawMap = new Map();
      for (const d of draws) if (!d.ghost) drawMap.set(d.key, d);

      for (const d of draws) {
        if (d.ghost) continue;
        const ent = texState.get(d.key);
        const hasAny = renderer && (renderer.has(d.key, 'full') || renderer.has(d.key, 'thumb'));
        if (!hasAny && ent && ent.full === 'error' && d.w > 70 && d.h > 40) {
          const item = itemIndex.get(d.key);
          ctx.fillStyle = '#a6b0c3';
          ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('无法载入，右键可重试', d.x + d.w / 2, d.y + d.h / 2 - 9, d.w - 12);
          ctx.fillStyle = '#eef2f8';
          ctx.fillText(item?.name || baseName(item?.path || ''), d.x + d.w / 2, d.y + d.h / 2 + 10, d.w - 12);
        }
        const l = state.layoutMap[d.key];
        if (l?.locked && d.w > 46 && d.h > 30) drawLockBadge(ctx, d.x + d.w - 24, d.y + 6);
      }

      if (state.hoverKey && !state.selectedKeys.has(state.hoverKey) && !pointerOp && !state.annotMode) {
        const d = drawMap.get(state.hoverKey);
        if (d) {
          ctx.strokeStyle = 'rgba(255,255,255,0.42)';
          ctx.lineWidth = 1;
          ctx.strokeRect(d.x + 0.5, d.y + 0.5, d.w - 1, d.h - 1);
          if (d.w > 96 && d.h > 40) {
            const item = itemIndex.get(state.hoverKey);
            const dims = item?.naturalWidth && item?.naturalHeight ? ` · ${item.naturalWidth}×${item.naturalHeight}` : '';
            drawLabel(ctx, `${item?.name || baseName(item?.path || '')}${dims}`, d.x + 6, d.y + d.h - 28, d.w - 12);
          }
        }
      }

      const selDraws = [];
      for (const key of state.selectedKeys) {
        const d = drawMap.get(key);
        if (d) selDraws.push(d);
      }
      if (selDraws.length) {
        ctx.strokeStyle = SELECT_CSS;
        ctx.lineWidth = 1.6;
        for (const d of selDraws) ctx.strokeRect(d.x - 0.8, d.y - 0.8, d.w + 1.6, d.h + 1.6);
        if (selDraws.length > 1) {
          let x1 = Infinity;
          let y1 = Infinity;
          let x2 = -Infinity;
          let y2 = -Infinity;
          for (const d of selDraws) {
            x1 = Math.min(x1, d.x);
            y1 = Math.min(y1, d.y);
            x2 = Math.max(x2, d.x + d.w);
            y2 = Math.max(y2, d.y + d.h);
          }
          ctx.save();
          ctx.setLineDash([5, 4]);
          ctx.lineWidth = 1;
          ctx.strokeStyle = 'rgba(244,183,64,0.7)';
          ctx.strokeRect(x1 - 6.5, y1 - 6.5, x2 - x1 + 13, y2 - y1 + 13);
          ctx.restore();
        } else if (!state.annotMode) {
          const d = selDraws[0];
          const l = state.layoutMap[d.key];
          if (l && !l.locked) {
            const hs = 8;
            for (const [hx, hy] of [[d.x, d.y], [d.x + d.w, d.y], [d.x, d.y + d.h], [d.x + d.w, d.y + d.h]]) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
              ctx.strokeStyle = SELECT_CSS;
              ctx.lineWidth = 1.5;
              ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
            }
          }
        }
      }

      if (state.guides.length) {
        ctx.save();
        ctx.strokeStyle = 'rgba(244,183,64,0.9)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        for (const g of state.guides) {
          ctx.beginPath();
          if (g.axis === 'x') {
            const sx = Math.round(g.at * state.zoom + state.panX) + 0.5;
            ctx.moveTo(sx, g.from * state.zoom + state.panY - 8);
            ctx.lineTo(sx, g.to * state.zoom + state.panY + 8);
          } else {
            const sy = Math.round(g.at * state.zoom + state.panY) + 0.5;
            ctx.moveTo(g.from * state.zoom + state.panX - 8, sy);
            ctx.lineTo(g.to * state.zoom + state.panX + 8, sy);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      if (state.marquee) {
        const m = state.marquee;
        const x = Math.min(m.x1, m.x2);
        const y = Math.min(m.y1, m.y2);
        const w = Math.abs(m.x2 - m.x1);
        const h = Math.abs(m.y2 - m.y1);
        ctx.fillStyle = 'rgba(244,183,64,0.08)';
        ctx.fillRect(x, y, w, h);
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = 'rgba(244,183,64,0.9)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 0.5, y + 0.5, w, h);
        ctx.restore();
      }

      const ghost = state.dropGhost;
      if (ghost) {
        const r = getStageRect();
        const gw = clamp(r.width * 0.3, 120, 420);
        const gh = gw * 0.66;
        const gx = ghost.sx - gw / 2;
        const gy = ghost.sy - gh / 2;
        roundRectPath(ctx, gx, gy, gw, gh, 10);
        ctx.fillStyle = 'rgba(244,183,64,0.09)';
        ctx.fill();
        ctx.save();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(244,183,64,0.95)';
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = 'rgba(244,183,64,0.95)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(ghost.sx - 9, ghost.sy);
        ctx.lineTo(ghost.sx + 9, ghost.sy);
        ctx.moveTo(ghost.sx, ghost.sy - 9);
        ctx.lineTo(ghost.sx, ghost.sy + 9);
        ctx.stroke();
        const label = ghost.label || (ghost.count > 1 ? `松手放入 ${ghost.count} 项` : '松手放到这里');
        drawLabel(ctx, label, ghost.sx, gy + gh + 8, 280, { align: 'center', bg: 'rgba(244,183,64,0.96)', fg: '#1a1406' });
      }

      if (state.pendingDrop) {
        const p = state.pendingDrop;
        const sx = p.x * state.zoom + state.panX;
        const sy = p.y * state.zoom + state.panY;
        const pulse = 0.5 + 0.5 * Math.sin((now - p.start) / 160);
        ctx.strokeStyle = `rgba(244,183,64,${(0.45 + 0.45 * pulse).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 12 + pulse * 4, 0, Math.PI * 2);
        ctx.stroke();
        drawLabel(ctx, p.label || '正在添加…', sx, sy + 22, 260, { align: 'center' });
      }

      if (state.cmd.open && state.cmd.anchorWorld) {
        const sx = state.cmd.anchorWorld.x * state.zoom + state.panX;
        const sy = state.cmd.anchorWorld.y * state.zoom + state.panY;
        ctx.strokeStyle = 'rgba(244,183,64,0.95)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.moveTo(sx - 11, sy);
        ctx.lineTo(sx - 7, sy);
        ctx.moveTo(sx + 7, sy);
        ctx.lineTo(sx + 11, sy);
        ctx.moveTo(sx, sy - 11);
        ctx.lineTo(sx, sy - 7);
        ctx.moveTo(sx, sy + 7);
        ctx.lineTo(sx, sy + 11);
        ctx.stroke();
      }
    }

    // ── Renderer lifecycle & texture streaming ───────────────────────────────
    function freshCanvas() {
      const c = doc.createElement('canvas');
      c.className = 'aw-bd-canvas';
      c.setAttribute('data-bd-role', 'canvas');
      c.setAttribute('aria-hidden', 'true');
      if (els.canvas?.parentNode) els.canvas.parentNode.replaceChild(c, els.canvas);
      els.canvas = c;
      return c;
    }

    function installRenderer(preferred) {
      const pref = String(preferred || opts.renderer || 'auto');
      try { renderer?.destroy?.(); } catch {}
      renderer = null;
      rendererGen += 1;
      decodeQueue.length = 0;
      for (const ent of texState.values()) {
        ent.full = 'none';
        ent.thumb = 'none';
        ent.thumbEdge = 0;
      }
      if (pref !== 'canvas2d') {
        renderer = createGlRenderer(freshCanvas(), {
          allowSoftware: pref === 'webgl2',
          onLost: () => {
            if (state.destroyed) return;
            setTimeout(() => {
              if (!state.destroyed) installRenderer('canvas2d');
            }, 0);
          },
        });
      }
      if (!renderer) {
        renderer = createCanvas2dRenderer(freshCanvas(), { onAsyncReady: requestRender });
      }
      root.setAttribute('data-bd-renderer', renderer ? renderer.kind : 'none');
      syncReadyAttr();
      requestRender();
    }

    function ensureTex(key) {
      let e = texState.get(key);
      if (!e) {
        e = { thumb: 'none', full: 'none', thumbEdge: 0, lastSeen: 0, kind: '', errorMsg: '' };
        texState.set(key, e);
      }
      return e;
    }

    function syncReadyAttr() {
      let ready = 0;
      let full = 0;
      if (renderer) {
        for (const it of state.items) {
          if (renderer.has(it.key, 'full')) {
            full += 1;
            ready += 1;
          } else if (renderer.has(it.key, 'thumb')) {
            ready += 1;
          }
        }
      }
      const val = `${ready}/${full}`;
      if (val !== lastReadyAttr) {
        lastReadyAttr = val;
        root.setAttribute('data-bd-ready', String(ready));
        root.setAttribute('data-bd-full', String(full));
      }
      return { ready, full };
    }

    function isStale(gen, key) {
      return state.destroyed || gen !== rendererGen || !renderer || !itemIndex.has(key);
    }

    function scheduleUpload(fn) {
      return new Promise((resolve, reject) => {
        uploadQueue.push({ fn, resolve, reject });
        pumpUpload();
      });
    }

    function pumpUpload() {
      if (uploadBusy || !uploadQueue.length || state.destroyed) return;
      uploadBusy = true;
      const run = () => {
        const job = uploadQueue.shift();
        if (!job) {
          uploadBusy = false;
          return;
        }
        Promise.resolve()
          .then(job.fn)
          .then(job.resolve, job.reject)
          .finally(() => {
            uploadBusy = false;
            requestRender();
            pumpUpload();
          });
      };
      if (typeof win.requestAnimationFrame === 'function' && !doc.hidden) win.requestAnimationFrame(run);
      else setTimeout(run, 0);
    }

    function enqueueLoad(item, level, priority) {
      const ent = ensureTex(item.key);
      if (ent[level] !== 'none') return;
      ent[level] = 'queued';
      decodeQueue.push({ key: item.key, level, priority: Number(priority) || 0 });
      pumpDecode();
    }

    function pumpDecode() {
      if (state.destroyed) return;
      decodeQueue.sort((a, b) => b.priority - a.priority);
      while (decodeActive < MAX_DECODE_CONCURRENCY && decodeQueue.length) {
        const job = decodeQueue.shift();
        const item = itemIndex.get(job.key);
        const ent = texState.get(job.key);
        if (!item || !ent || ent[job.level] !== 'queued') continue;
        ent[job.level] = 'loading';
        decodeActive += 1;
        const gen = rendererGen;
        const p = job.level === 'thumb' ? loadThumbLevel(item, ent, gen) : loadFullLevel(item, ent, gen);
        p.catch(() => {}).finally(() => {
          decodeActive = Math.max(0, decodeActive - 1);
          pumpDecode();
        });
      }
    }

    function loadImageElement(url, cors) {
      return new Promise((resolve, reject) => {
        const im = new (win.Image || Image)();
        if (cors) im.crossOrigin = 'anonymous';
        im.decoding = 'async';
        let done = false;
        const timer = setTimeout(() => {
          if (done) return;
          done = true;
          reject(new Error('图片载入超时'));
        }, 30000);
        im.onload = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          const fin = () => resolve(im);
          if (typeof im.decode === 'function') im.decode().then(fin, fin);
          else fin();
        };
        im.onerror = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(new Error('图片载入失败'));
        };
        im.src = url;
      });
    }

    async function decodeFromUrl(url, cors, kind = 'raw') {
      const img = await loadImageElement(url, cors);
      let w = Number(img.naturalWidth || img.width || 0);
      let h = Number(img.naturalHeight || img.height || 0);
      if (!w || !h) throw new Error('图片尺寸无效');
      const naturalW = w;
      const naturalH = h;
      let source = img;
      if (typeof win.createImageBitmap === 'function') {
        try {
          const px = w * h;
          if (px > MAX_SOURCE_PIXELS) {
            const s = Math.sqrt(MAX_SOURCE_PIXELS / px);
            const tw = Math.max(1, Math.floor(w * s));
            const th = Math.max(1, Math.floor(h * s));
            source = await win.createImageBitmap(img, { resizeWidth: tw, resizeHeight: th, resizeQuality: 'high', premultiplyAlpha: 'premultiply' });
            w = tw;
            h = th;
          } else {
            source = await win.createImageBitmap(img, { premultiplyAlpha: 'premultiply' });
          }
        } catch {
          source = img;
        }
      }
      return { source, w, h, naturalW, naturalH, kind, tainted: kind === 'raw-tainted' };
    }

    async function decodeItemFull(item) {
      if (kindOf(item) !== 'image') return paintFileCard(item);
      const url = getItemRawUrl(item);
      const attempts = [];
      if (url) attempts.push({ url, cors: true, kind: 'raw' });
      if (url && renderer?.kind === 'canvas2d') attempts.push({ url, cors: false, kind: 'raw-tainted' });
      let lastErr = null;
      for (const a of attempts) {
        try {
          return await decodeFromUrl(a.url, a.cors, a.kind);
        } catch (e) {
          lastErr = e;
        }
      }
      if (typeof opts.onFetchThumb === 'function') {
        try {
          const r = await opts.onFetchThumb(item.path, 1280);
          if (r?.ok && r.dataUrl) {
            const d = await decodeFromUrl(r.dataUrl, false, 'fallback');
            d.naturalW = 0;
            d.naturalH = 0;
            d.ratio = d.w / d.h;
            return d;
          }
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error('无法载入图片');
    }

    function noteNaturalDims(item, decoded) {
      let nw = Number(decoded.naturalW || 0);
      let nh = Number(decoded.naturalH || 0);
      const had = item.naturalWidth > 0 && item.naturalHeight > 0;
      if (nw > 0 && nh > 0) {
        item.naturalWidth = nw;
        item.naturalHeight = nh;
      } else if (had) {
        nw = item.naturalWidth;
        nh = item.naturalHeight;
      } else if (decoded.w > 0 && decoded.h > 0) {
        nw = decoded.w;
        nh = decoded.h;
      }
      if (!(nw > 0 && nh > 0) || !state.freshKeys.has(item.key)) return;
      state.freshKeys.delete(item.key);
      const l = state.layoutMap[item.key];
      if (!l) return;
      const ratio = item.__trueAspect ? clamp(nw / nh, 0.02, 50) : clamp(nw / nh, 0.35, 3.2);
      const nextH = clamp(l.w / ratio, 24, MAX_TILE_W);
      if (Math.abs(nextH - l.h) > 0.5) {
        if (item.__trueAspect) l.y += (l.h - nextH) / 2;
        l.h = nextH;
        invalidateOrder();
        requestRender();
      }
    }

    async function loadThumbLevel(item, ent, gen) {
      try {
        if (typeof opts.onFetchThumb !== 'function') throw new Error('no thumb provider');
        const res = await opts.onFetchThumb(item.path, SERVER_THUMB_PX);
        if (!res?.ok || !res.dataUrl) throw new Error(res?.error || 'thumb failed');
        const decoded = await decodeFromUrl(res.dataUrl, false, 'thumb');
        if (isStale(gen, item.key)) {
          closeSrc(decoded.source);
          return;
        }
        await scheduleUpload(() => renderer.upload(item.key, 'thumb', decoded.source, decoded.w, decoded.h, {}));
        if (renderer.kind === 'webgl2') closeSrc(decoded.source);
        ent.thumb = 'ready';
        ent.thumbEdge = Math.max(decoded.w, decoded.h);
        if (!(item.naturalWidth > 0) && state.freshKeys.has(item.key)) noteNaturalDims(item, { w: decoded.w, h: decoded.h });
      } catch {
        if (!isStale(gen, item.key)) ent.thumb = 'error';
      }
      syncReadyAttr();
      requestRender();
    }

    async function loadFullLevel(item, ent, gen) {
      let decoded = null;
      try {
        decoded = await decodeItemFull(item);
        if (isStale(gen, item.key)) {
          closeSrc(decoded.source);
          return;
        }
        noteNaturalDims(item, decoded);
        if (ent.thumb !== 'ready' && typeof win.createImageBitmap === 'function') {
          const edge = Math.max(decoded.w, decoded.h);
          if (edge > LOCAL_THUMB_PX * 1.25) {
            try {
              const s = LOCAL_THUMB_PX / edge;
              const tb = await win.createImageBitmap(decoded.source, {
                resizeWidth: Math.max(1, Math.round(decoded.w * s)),
                resizeHeight: Math.max(1, Math.round(decoded.h * s)),
                resizeQuality: 'high',
                premultiplyAlpha: 'premultiply',
              });
              if (!isStale(gen, item.key)) {
                await scheduleUpload(() => renderer.upload(item.key, 'thumb', tb, tb.width, tb.height, { tainted: decoded.tainted }));
                ent.thumb = 'ready';
                ent.thumbEdge = Math.max(tb.width, tb.height);
                if (renderer.kind === 'webgl2') closeSrc(tb);
              } else {
                closeSrc(tb);
              }
            } catch {}
          }
        }
        if (isStale(gen, item.key)) {
          closeSrc(decoded.source);
          return;
        }
        const bytes = await scheduleUpload(() =>
          renderer.upload(item.key, 'full', decoded.source, decoded.w, decoded.h, { tainted: decoded.tainted })
        );
        if (renderer.kind === 'webgl2') closeSrc(decoded.source);
        ent.full = 'ready';
        ent.fullBytes = bytes;
        ent.kind = decoded.kind;
        ent.errorMsg = '';
        ent.lastSeen = perfNow();
      } catch (err) {
        if (decoded && renderer?.kind === 'webgl2') closeSrc(decoded.source);
        if (!isStale(gen, item.key)) {
          ent.full = 'error';
          ent.errorMsg = String(err?.message || err || '');
        }
      }
      syncReadyAttr();
      requestRender();
    }

    function scheduleVisibleLoads(draws, dpr, now) {
      if (!renderer || state.destroyed) return;
      const direct = state.items.length <= LOD_DIRECT_LIMIT || typeof opts.onFetchThumb !== 'function';
      for (const d of draws) {
        if (d.ghost) continue;
        const item = itemIndex.get(d.key);
        if (!item) continue;
        const ent = ensureTex(d.key);
        ent.lastSeen = now;
        if (ent.full !== 'none') continue;
        const needPx = Math.max(d.w, d.h) * dpr;
        const thumbEdge = ent.thumbEdge || SERVER_THUMB_PX;
        if (kindOf(item) !== 'image' || direct || ent.thumb === 'error' || needPx > thumbEdge * 1.08) {
          enqueueLoad(item, 'full', 1e6 + needPx);
        } else if (ent.thumb === 'none') {
          enqueueLoad(item, 'thumb', 5e5 + needPx);
        }
      }
      if (direct) {
        for (const item of state.items) {
          const ent = ensureTex(item.key);
          if (ent.full === 'none') enqueueLoad(item, 'full', 1);
        }
      }
      evictIfNeeded(now);
    }

    function evictIfNeeded(now) {
      if (!renderer) return;
      const budget = renderer.budgetBytes || GPU_BUDGET_BYTES;
      if (renderer.bytesUsed() <= budget) return;
      const candidates = [];
      for (const [key, ent] of texState) {
        if (ent.full === 'ready' && ent.thumb === 'ready' && now - ent.lastSeen > 1500) candidates.push([key, ent]);
      }
      candidates.sort((a, b) => a[1].lastSeen - b[1].lastSeen);
      for (const [key, ent] of candidates) {
        if (renderer.bytesUsed() <= budget * 0.85) break;
        renderer.release(key, 'full');
        ent.full = 'none';
        ent.fullBytes = 0;
      }
      syncReadyAttr();
    }

    function reloadItemTexture(key) {
      previewInfo.delete(key);
      const item = itemIndex.get(key);
      if (!item || !renderer) return;
      renderer.release(key);
      const ent = ensureTex(key);
      ent.full = 'none';
      ent.thumb = 'none';
      ent.thumbEdge = 0;
      enqueueLoad(item, 'full', 2e6);
      requestRender();
    }

    function pruneTexturesToItems() {
      for (const key of Array.from(texState.keys())) {
        if (!itemIndex.has(key) && !fading.some((f) => f.key === key)) {
          renderer?.release?.(key);
          texState.delete(key);
        }
      }
    }

    // ── Top bar / notice / state layer ──────────────────────────────────────
    function syncSaveStatusUi() {
      if (!els.saveStatus) return;
      if (state.saveStatus === 'saving') {
        els.saveStatus.textContent = '保存中...';
        els.saveStatus.setAttribute('data-state', 'saving');
      } else if (state.saveStatus === 'saved') {
        els.saveStatus.textContent = '已保存';
        els.saveStatus.setAttribute('data-state', 'saved');
      } else if (state.saveStatus === 'error') {
        els.saveStatus.textContent = '保存失败';
        els.saveStatus.setAttribute('data-state', 'error');
      } else {
        els.saveStatus.textContent = '';
        els.saveStatus.removeAttribute('data-state');
      }
    }

    function syncZoomLabel() {
      if (els.zoomBtn) els.zoomBtn.textContent = `${Math.round(target.zoom * 100)}%`;
    }

    function syncBgSegUi() {
      if (!els.bgSeg) return;
      for (const b of els.bgSeg.querySelectorAll('[data-bd-bg]')) {
        const on = b.getAttribute('data-bd-bg') === state.bgStyle;
        b.setAttribute('data-active', on ? '1' : '0');
        b.setAttribute('aria-checked', on ? 'true' : 'false');
      }
      els.stage.setAttribute('data-bg', state.bgStyle);
      root.setAttribute('data-bd-bg', state.bgStyle);
    }

    function syncTopbarUi() {
      if (els.title) {
        els.title.textContent = state.title || baseName(state.sourcePath) || '文件画板';
        els.title.title = state.sourcePath || state.title || '';
      }
      if (els.count) els.count.textContent = state.items.length+' 项';
      const fileActions=fileBarActions();
      for(const [id,entry] of Object.entries(fileActions)){
        const b=root.querySelector('[data-bd-act="'+id+'"]');if(b){b.hidden=!entry.show;b.textContent=entry.label;}
      }
      root.setAttribute('data-bd-items', String(state.items.length));
      if (els.siblingsBtn) {
        const showSib = state.sourceType === 'image' && state.siblingCount >= 2;
        els.siblingsBtn.hidden = !showSib;
        if (showSib) {
          const extra = Math.max(1, state.siblingCount - 1);
          els.siblingsBtn.innerHTML = `${BOARD_ICONS.folderPlus}<span>载入同目录 (+${extra})</span>`;
          els.siblingsBtn.title = `加载所在文件夹的全部 ${state.siblingCount} 张图片到画板`;
        }
      }
      if (els.annotToggleBtn) els.annotToggleBtn.classList.toggle('is-accent', state.annotMode);
      const pendingCount = getPendingAnnotations().length;
      if (els.annotBadge) {
        els.annotBadge.hidden = pendingCount <= 0;
        els.annotBadge.textContent = String(pendingCount);
      }
      syncSaveStatusUi();
      syncZoomLabel();
      syncBgSegUi();
      root.toggleAttribute('data-bd-gray', state.grayscale);
    }

    function syncNoticeUi() {
      if (!els.notice || !els.noticeText) return;
      if (state.noticeDismissed) {
        els.notice.hidden = true;
        return;
      }
      const parts = [];
      if (state.layoutCorrupt) parts.push('原画布排版文件损坏，已恢复默认排布');
      if (state.truncated) parts.push(`图片数量较多，当前载入前 ${state.items.length} 张（共 ${state.totalImages} 张）`);
      if (state.skippedRemoteCount > 0) parts.push(`已跳过 ${state.skippedRemoteCount} 张外链图`);
      if (state.skippedMissingCount > 0) parts.push(`已跳过 ${state.skippedMissingCount} 张缺失图片`);
      if (!parts.length) {
        els.notice.hidden = true;
      } else {
        els.noticeText.textContent = parts.join(' · ');
        els.notice.hidden = false;
      }
    }

    function renderStageStateOverlay() {
      if (!els.stateLayer) return;
      els.stateLayer.removeAttribute('data-kind');
      if (state.loading && !state.items.length) {
        els.stateLayer.hidden = false;
        els.stateLayer.setAttribute('data-kind', 'loading');
        els.stateLayer.innerHTML = `
          <div class="aw-bd-state-card">
            <div class="aw-bd-skeleton-grid"><div class="aw-bd-skeleton-box"></div><div class="aw-bd-skeleton-box"></div><div class="aw-bd-skeleton-box"></div></div>
            <div class="aw-bd-state-title">正在打开画板…</div>
          </div>`;
        return;
      }
      if (state.error) {
        els.stateLayer.hidden = false;
        els.stateLayer.setAttribute('data-kind', 'error');
        els.stateLayer.innerHTML = `
          <div class="aw-bd-state-card">
            <div class="aw-bd-state-title">载入文件画板失败</div>
            <div class="aw-bd-state-desc">${esc(state.error)}</div>
            <button type="button" class="aw-bd-state-btn is-primary" data-bd-state-act="retry">重试</button>
          </div>`;
        return;
      }
      if (!state.items.length) {
        els.stateLayer.hidden = false;
        els.stateLayer.setAttribute('data-kind', 'empty');
        els.stateLayer.innerHTML = `
          <div class="aw-bd-state-card is-drop">
            <div class="aw-bd-drop-art">${BOARD_ICONS.arrange}</div>
            <div class="aw-bd-state-title">把文件拖到这里</div>
            <div class="aw-bd-state-desc">从左侧对话或系统文件夹拖入文件。也可以按 Enter 查找对话文件，或直接粘贴路径。</div>
            <div class="aw-bd-state-actions">
              <button type="button" class="aw-bd-state-btn is-primary" data-bd-state-act="cmd">${BOARD_ICONS.enter}<span>找文件 / 输入路径</span></button>
              <button type="button" class="aw-bd-state-btn" data-bd-state-act="retry">${BOARD_ICONS.refresh}<span>刷新文件</span></button>
            </div>
          </div>`;
        return;
      }
      els.stateLayer.hidden = true;
      els.stateLayer.innerHTML = '';
    }

    function setBgStyle(style, { save = true, remember = true } = {}) {
      const next = normalizeBgStyle(style, state.bgStyle);
      state.bgStyle = next;
      syncBgSegUi();
      if (remember) {
        try { win.localStorage?.setItem(BG_DEFAULT_STORAGE_KEY, next); } catch {}
      }
      if (save) scheduleSave();
      requestRender();
      return next;
    }

    function cycleBgStyle() {
      const idx = BG_STYLES.indexOf(state.bgStyle);
      const next = BG_STYLES[(idx + 1) % BG_STYLES.length];
      setBgStyle(next);
      notify(`背景：${BG_LABELS[next]}`);
      return next;
    }

    function toggleGray() {
      state.grayscale = !state.grayscale;
      root.toggleAttribute('data-bd-gray', state.grayscale);
      notify(state.grayscale ? '已开启黑白明暗检查（再按 G 关闭）' : '已关闭黑白明暗检查');
      requestRender();
      return state.grayscale;
    }

    // ── Persistence ─────────────────────────────────────────────────────────
    function serializeLayoutPayload() {
      const itemsOut = {};
      for (const it of state.items) {
        const rec = state.layoutMap[it.key];
        if (!rec) continue;
        itemsOut[it.key] = {
          path: it.path,
          x: Math.round(rec.x * 100) / 100,
          y: Math.round(rec.y * 100) / 100,
          w: Math.round(rec.w * 100) / 100,
          h: Math.round(rec.h * 100) / 100,
          z: Math.round(rec.z || 1),
          locked: Boolean(rec.locked),
        };
      }
      return {
        sourcePath: state.sourcePath,
        sourceType: state.sourceType,
        viewport: {
          panX: Math.round(target.panX * 100) / 100,
          panY: Math.round(target.panY * 100) / 100,
          zoom: Math.round(target.zoom * 10000) / 10000,
        },
        items: itemsOut,
        extraItems: state.extraItems.map((e) => ({ path: e.path, label: e.label || '', addedAt: e.addedAt || 0, itemKind:e.itemKind, isDirectory:!!e.isDirectory })),
        removedKeys: state.removedKeys.slice(),
        prefs: { bgStyle: state.bgStyle },
      };
    }

    async function flushSave() {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (!state.layoutDirty || !state.sourcePath) return false;
      if (typeof opts.onSaveLayout !== 'function') {
        state.layoutDirty = false;
        return false;
      }
      state.layoutDirty = false;
      state.saveStatus = 'saving';
      syncSaveStatusUi();
      try {
        const res = await opts.onSaveLayout(serializeLayoutPayload());
        if (state.destroyed) return res?.ok !== false;
        state.saveStatus = res?.ok === false ? 'error' : 'saved';
        syncSaveStatusUi();
        return res?.ok !== false;
      } catch {
        if (!state.destroyed) {
          state.saveStatus = 'error';
          syncSaveStatusUi();
        }
        return false;
      }
    }

    function scheduleSave() {
      if (!state.sourcePath || typeof opts.onSaveLayout !== 'function') return;
      state.layoutDirty = true;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void flushSave();
      }, SAVE_DEBOUNCE_MS);
    }

    // ── View helpers ────────────────────────────────────────────────────────
    function computeBoundsForKeys(keys) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const k of keys) {
        const l = state.layoutMap[k];
        if (!l) continue;
        if (l.x < minX) minX = l.x;
        if (l.y < minY) minY = l.y;
        if (l.x + l.w > maxX) maxX = l.x + l.w;
        if (l.y + l.h > maxY) maxY = l.y + l.h;
      }
      if (!Number.isFinite(minX)) return null;
      return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
    }

    function computeAllItemsBounds() {
      return computeBoundsForKeys(state.items.map((it) => it.key));
    }

    function fitBoundsToViewport(bounds, { pad = 36, maxZoomCap = 1.6, save = false, animate = false } = {}) {
      if (!bounds) return;
      const r = getStageRect();
      const availW = Math.max(120, r.width - pad * 2);
      const availH = Math.max(120, r.height - pad * 2);
      const nextZoom = clamp(Math.min(availW / bounds.w, availH / bounds.h, maxZoomCap), MIN_ZOOM, MAX_ZOOM);
      const cx = bounds.x + bounds.w / 2;
      const cy = bounds.y + bounds.h / 2;
      const panX = r.width / 2 - cx * nextZoom;
      const panY = r.height / 2 - cy * nextZoom;
      if (animate) flyTo(nextZoom, panX, panY);
      else setViewNow(nextZoom, panX, panY);
      if (save) scheduleSave();
    }

    function fitAll({ save = false, animate = false } = {}) {
      const bounds = computeAllItemsBounds();
      if (!bounds) return;
      fitBoundsToViewport(bounds, { pad: 36, maxZoomCap: state.items.length === 1 ? 2.0 : 1.5, save, animate });
    }

    function findItem(keyOrPath) {
      if (keyOrPath === undefined || keyOrPath === null || keyOrPath === '') return null;
      if (typeof keyOrPath === 'number') return state.items[keyOrPath] || null;
      const needle = String(keyOrPath);
      const normNeedle = normPathKey(needle);
      return (
        itemIndex.get(needle) ||
        state.items.find((it) => normPathKey(it.path) === normNeedle) ||
        null
      );
    }

    function focusItem(keyOrPath, { save = false, animate = false } = {}) {
      if (keyOrPath === undefined || keyOrPath === null || keyOrPath === '') {
        fitAll({ save, animate });
        return false;
      }
      const targetItem = findItem(keyOrPath);
      if (!targetItem) return false;
      const l = state.layoutMap[targetItem.key];
      if (!l) return false;
      fitBoundsToViewport({ x: l.x, y: l.y, w: l.w, h: l.h }, { pad: 44, maxZoomCap: 3.0, save, animate });
      return true;
    }

    function getSelectedOrHoverKey() {
      const first = state.selectedKeys.values().next().value;
      return first || state.hoverKey || '';
    }

    function showActualPixels(keyArg) {
      const key = keyArg || getSelectedOrHoverKey();
      const item = key ? itemIndex.get(key) : null;
      const l = key ? state.layoutMap[key] : null;
      if (!item || !l) {
        notify('请先选中一张图片，再按 1 查看实际像素');
        return false;
      }
      const info = renderer?.levelInfo?.(key);
      const nw = Number(item.naturalWidth || info?.w || 0);
      const nh = Number(item.naturalHeight || info?.h || 0);
      if (!nw) return false;
      const want = nw / l.w / currentDpr();
      const zoom = clamp(want, MIN_ZOOM, MAX_ZOOM);
      const r = getStageRect();
      flyTo(zoom, r.width / 2 - (l.x + l.w / 2) * zoom, r.height / 2 - (l.y + l.h / 2) * zoom);
      scheduleSave();
      notify(zoom < want - 1e-6 ? '已放大到画板上限（12 倍），接近实际像素' : `实际像素 1:1 · ${nw}×${nh || '?'}`);
      return true;
    }

    // ── Board undo (layout / add / remove) ──────────────────────────────────
    function snapshotBoard() {
      return {
        items: state.items.slice(),
        layoutMap: deepClone(state.layoutMap),
        extraItems: deepClone(state.extraItems),
        removedKeys: state.removedKeys.slice(),
        maxZ: state.maxZ,
      };
    }

    function pushBoardUndo(snap = snapshotBoard()) {
      state.boardUndo.push(snap);
      if (state.boardUndo.length > 60) state.boardUndo.shift();
      state.boardRedo.length = 0;
    }

    function restoreBoardSnapshot(snap) {
      state.items = snap.items.slice();
      state.layoutMap = deepClone(snap.layoutMap);
      state.extraItems = deepClone(snap.extraItems);
      state.removedKeys = snap.removedKeys.slice();
      state.maxZ = snap.maxZ;
      rebuildItemIndex();
      for (const k of Array.from(state.selectedKeys)) if (!itemIndex.has(k)) state.selectedKeys.delete(k);
      itemAnims.clear();
      syncTopbarUi();
      renderStageStateOverlay();
      scheduleSave();
      syncReadyAttr();
      requestRender();
    }

    function undoBoard() {
      if (!state.boardUndo.length) {
        notify('没有可以撤销的画板操作');
        return false;
      }
      state.boardRedo.push(snapshotBoard());
      restoreBoardSnapshot(state.boardUndo.pop());
      return true;
    }

    function redoBoard() {
      if (!state.boardRedo.length) return false;
      state.boardUndo.push(snapshotBoard());
      restoreBoardSnapshot(state.boardRedo.pop());
      return true;
    }

    // ── Layout operations ───────────────────────────────────────────────────
    function autoArrange() {
      if (!state.items.length) return;
      pushBoardUndo();
      const arranged = computeMasonryLayout(state.items);
      const now = perfNow();
      state.maxZ = 0;
      for (const it of state.items) {
        const prev = state.layoutMap[it.key];
        const next = arranged[it.key];
        if (!next) continue;
        if (prev) startMoveAnim(it.key, prev, now);
        state.layoutMap[it.key] = { ...next, locked: Boolean(prev?.locked) };
        if (next.z > state.maxZ) state.maxZ = next.z;
      }
      invalidateOrder();
      fitAll({ animate: true });
      scheduleSave();
      requestRender();
    }

    async function resetLayout() {
      if (!state.items.length) return;
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      if (typeof opts.onResetLayout === 'function' && state.sourcePath) {
        try {
          await opts.onResetLayout({ sourcePath: state.sourcePath, sourceType: state.sourceType });
        } catch {}
      }
      state.layoutMap = computeMasonryLayout(state.items);
      state.maxZ = state.items.length;
      state.layoutDirty = false;
      state.saveStatus = 'saved';
      state.boardUndo.length = 0;
      state.boardRedo.length = 0;
      invalidateOrder();
      syncSaveStatusUi();
      fitAll();
      // Dropped images / removals / background choice survive a position reset.
      if (state.extraItems.length || state.removedKeys.length || state.bgStyle !== 'dots') scheduleSave();
      notify('已重置为默认排版');
      requestRender();
    }

    function bringToFront(key) {
      const l = state.layoutMap[key];
      if (!l) return;
      if (l.z === state.maxZ && state.maxZ > 0) return;
      l.z = ++state.maxZ;
      invalidateOrder();
      requestRender();
    }

    function toggleItemLock(key) {
      const l = state.layoutMap[key];
      if (!l) return false;
      pushBoardUndo();
      l.locked = !l.locked;
      scheduleSave();
      requestRender();
      return l.locked;
    }

    function aspectOf(key) {
      const it = itemIndex.get(key);
      const l = state.layoutMap[key];
      const nw = Number(it?.naturalWidth || 0);
      const nh = Number(it?.naturalHeight || 0);
      if (nw > 0 && nh > 0) return nw / nh;
      const info = renderer?.levelInfo?.(key);
      if (info?.w && info?.h) return info.w / info.h;
      return l ? l.w / Math.max(1, l.h) : 4 / 3;
    }

    function restoreItemAspect(key) {
      const l = state.layoutMap[key];
      if (!itemIndex.get(key) || !l) return false;
      const ar = aspectOf(key);
      if (!(ar > 0)) return false;
      pushBoardUndo();
      const from = { ...l };
      l.h = clamp(l.w / ar, 24, MAX_TILE_W);
      startMoveAnim(key, from);
      scheduleSave();
      requestRender();
      return true;
    }

    function alignSelected(mode) {
      const keys = Array.from(state.selectedKeys).filter((k) => state.layoutMap[k] && !state.layoutMap[k].locked);
      if (keys.length < 2) {
        notify('请先选中至少两张卡片（Shift+点击，或 Shift+拖动框选）');
        return false;
      }
      pushBoardUndo();
      const gap = 16;
      const recs = keys.map((k) => ({ k, l: state.layoutMap[k], ar: aspectOf(k), from: { ...state.layoutMap[k] } }));
      const b = computeBoundsForKeys(keys);
      const now = perfNow();
      if (mode === 'h') {
        recs.sort((a, c) => a.l.x - c.l.x || a.l.y - c.l.y);
        const H = clamp(recs.reduce((s, r) => s + r.l.h, 0) / recs.length, 24, MAX_TILE_W);
        let x = b.x;
        for (const r of recs) {
          r.l.h = H;
          r.l.w = clamp(H * r.ar, MIN_TILE_W, MAX_TILE_W);
          r.l.x = x;
          r.l.y = b.y;
          x += r.l.w + gap;
          startMoveAnim(r.k, r.from, now);
        }
      } else {
        recs.sort((a, c) => a.l.y - c.l.y || a.l.x - c.l.x);
        const W = clamp(recs.reduce((s, r) => s + r.l.w, 0) / recs.length, MIN_TILE_W, MAX_TILE_W);
        let y = b.y;
        for (const r of recs) {
          r.l.w = W;
          r.l.h = clamp(W / r.ar, 24, MAX_TILE_W);
          r.l.x = b.x;
          r.l.y = y;
          y += r.l.h + gap;
          startMoveAnim(r.k, r.from, now);
        }
      }
      scheduleSave();
      requestRender();
      notify(mode === 'h' ? `已将 ${keys.length} 张图等高排成一行` : `已将 ${keys.length} 张图等宽排成一列`);
      return true;
    }

    function selectAll() {
      state.selectedKeys = new Set(state.items.map((it) => it.key));
      requestRender();
      return state.selectedKeys.size;
    }

    function lockSelectedToggle() {
      const keys = Array.from(state.selectedKeys).filter((k) => state.layoutMap[k]);
      if (!keys.length) {
        notify('请先选中图片');
        return false;
      }
      pushBoardUndo();
      const anyUnlocked = keys.some((k) => !state.layoutMap[k].locked);
      for (const k of keys) state.layoutMap[k].locked = anyUnlocked;
      scheduleSave();
      requestRender();
      notify(anyUnlocked ? `已锁定 ${keys.length} 张图的位置` : `已解锁 ${keys.length} 张图`);
      return true;
    }

    async function copySelectedPaths() {
      const paths = state.items.filter((it) => state.selectedKeys.has(it.key)).map((it) => it.path);
      if (!paths.length) {
        notify('请先选中图片');
        return false;
      }
      const text = paths.join('\n');
      try {
        if (win.navigator?.clipboard?.writeText) await win.navigator.clipboard.writeText(text);
        notify(`已复制 ${paths.length} 个文件路径`);
        return true;
      } catch {
        notify('复制失败，请在右键菜单中重试');
        return false;
      }
    }

    function moveSelectedBy(dxWorld, dyWorld, { undo = true } = {}) {
      const keys = Array.from(state.selectedKeys).filter((k) => state.layoutMap[k] && !state.layoutMap[k].locked);
      if (!keys.length) return false;
      if (undo) pushBoardUndo();
      for (const k of keys) {
        const l = state.layoutMap[k];
        l.x += Number(dxWorld) || 0;
        l.y += Number(dyWorld) || 0;
      }
      scheduleSave();
      requestRender();
      return true;
    }

    // ── Add / remove items (non-destructive) ─────────────────────────────────
    function computeDropTileWidth() {
      const r = getStageRect();
      const screenW = clamp(r.width * 0.34, 140, 560);
      return clamp(screenW / target.zoom, MIN_TILE_W, MAX_TILE_W);
    }

    function addItemsAt(newItems, at) {
      const incoming = [];
      const seenIncoming = new Set();
      for (const raw of newItems) {
        if (!raw || !raw.key || seenIncoming.has(raw.key)) continue;
        seenIncoming.add(raw.key);
        incoming.push(raw);
      }
      if (!incoming.length) return 0;
      pushBoardUndo();
      const fresh = [];
      const moved = [];
      for (const it of incoming) {
        const existing = itemIndex.get(it.key);
        if (existing) moved.push(existing);
        else fresh.push({ ...it, __trueAspect: true });
      }
      const all = [...fresh, ...moved];
      const placement = computeDropPlacement(all, {
        centerX: at.x,
        centerY: at.y,
        tileWidth: computeDropTileWidth(),
        capToNatural: all.length === 1,
      });
      const now = perfNow();
      const newSel = new Set();
      fresh.forEach((it, idx) => {
        const p = placement[it.key];
        if (!p) return;
        state.items.push(it);
        state.layoutMap[it.key] = { path: it.path, x: p.x, y: p.y, w: p.w, h: p.h, z: ++state.maxZ, locked: false };
        if (!(it.naturalWidth > 0 && it.naturalHeight > 0)) state.freshKeys.add(it.key);
        startAppearAnim(it.key, idx * 45);
        newSel.add(it.key);
      });
      for (const it of moved) {
        const p = placement[it.key];
        const l = state.layoutMap[it.key];
        if (!p || !l) continue;
        const from = { ...l };
        l.x = p.x + p.w / 2 - l.w / 2;
        l.y = p.y + p.h / 2 - l.h / 2;
        l.z = ++state.maxZ;
        startMoveAnim(it.key, from, now);
        newSel.add(it.key);
      }
      for (const it of all) {
        const ri = state.removedKeys.indexOf(it.key);
        if (ri >= 0) state.removedKeys.splice(ri, 1);
        if (!state.baseKeys.has(it.key) && !state.extraItems.some((e) => normPathKey(e.path) === normPathKey(it.path))) {
          state.extraItems.push({ path: it.path, label: it.name || baseName(it.path), addedAt: Date.now(), itemKind:kindOf(it), isDirectory:!!it.isDirectory });
        }
      }
      rebuildItemIndex();
      state.selectedKeys = newSel;
      syncTopbarUi();
      renderStageStateOverlay();
      scheduleSave();
      requestRender();
      return fresh.length + moved.length;
    }

    function removeKeys(keys) {
      const list = (Array.isArray(keys) ? keys : []).filter((k) => itemIndex.has(k));
      if (!list.length) return 0;
      pushBoardUndo();
      const now = perfNow();
      const drop = new Set(list);
      for (const key of list) {
        const it = itemIndex.get(key);
        const l = state.layoutMap[key];
        if (l) fading.push({ key, rect: { x: l.x, y: l.y, w: l.w, h: l.h }, start: now });
        if (state.baseKeys.has(key)) {
          if (!state.removedKeys.includes(key)) state.removedKeys.push(key);
        } else if (it) {
          const nk = normPathKey(it.path);
          state.extraItems = state.extraItems.filter((e) => normPathKey(e.path) !== nk);
        }
        delete state.layoutMap[key];
        state.selectedKeys.delete(key);
        itemAnims.delete(key);
        if (state.hoverKey === key) state.hoverKey = '';
      }
      state.items = state.items.filter((it) => !drop.has(it.key));
      rebuildItemIndex();
      syncTopbarUi();
      renderStageStateOverlay();
      scheduleSave();
      syncReadyAttr();
      requestRender();
      notify(`已从画板移出 ${list.length} 张（原文件未删除，Ctrl+Z 可撤销）`);
      return list.length;
    }

    function removeSelected() {
      if (!state.selectedKeys.size) {
        notify('请先选中要移出画板的图片');
        return 0;
      }
      return removeKeys(Array.from(state.selectedKeys));
    }

    // ── Ingest: paths / files / clipboard / folders ──────────────────────────
    function getFilePath(file) {
      if (!file) return '';
      try {
        if (typeof file.path === 'string' && file.path) return file.path;
      } catch {}
      for (const bridge of [win.vscode?.webUtils, win.electron?.webUtils, win.webUtils]) {
        try {
          const p = bridge?.getPathForFile?.(file);
          if (typeof p === 'string' && p) return p;
        } catch {}
      }
      return '';
    }

    function readBlobAsDataUrl(blob) {
      return new Promise((resolve, reject) => {
        const fr = new (win.FileReader || FileReader)();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = () => reject(fr.error || new Error('读取失败'));
        fr.readAsDataURL(blob);
      });
    }

    async function blobToImportDataUrl(blob) {
      if(blob.size>maxImportBytes)throw Error('文件超过导入大小上限');
      if(!/^image\/(?:png|jpe?g|webp|gif|bmp)$/i.test(blob.type||'')){
        return readBlobAsDataUrl(blob);
      }
      const dataUrl = await readBlobAsDataUrl(blob);
      const supported = /^data:image\/(png|jpe?g|webp|gif|bmp);base64,/i.test(dataUrl);
      if (supported && dataUrl.length * 0.75 <= maxImportBytes) return dataUrl;
      // Re-encode formats the backend cannot store (svg/avif/ico) or files above the transport cap.
      const img = await loadImageElement(dataUrl, false);
      const w = Number(img.naturalWidth || 0);
      const h = Number(img.naturalHeight || 0);
      if (!w || !h) throw new Error('无法识别图片尺寸');
      for (let scale = 1; scale >= 0.2; scale *= 0.75) {
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const c = doc.createElement('canvas');
        c.width = cw;
        c.height = ch;
        const cx = c.getContext('2d');
        if (!cx) break;
        cx.drawImage(img, 0, 0, cw, ch);
        for (const [type, q] of [['image/webp', 0.95], ['image/png', 1], ['image/jpeg', 0.92]]) {
          let out = '';
          try {
            out = c.toDataURL(type, q);
          } catch {
            out = '';
          }
          if (out.startsWith(`data:${type}`) && out.length * 0.75 <= maxImportBytes) return out;
        }
      }
      throw new Error('图片过大，无法导入');
    }

    async function readDirectoryEntryFiles(entry, limit = 60) {
      const out = [];
      if (!entry?.createReader) return out;
      const reader = entry.createReader();
      const readBatch = () => new Promise((res) => reader.readEntries(res, () => res([])));
      while (out.length < limit) {
        const batch = await readBatch();
        if (!batch.length) break;
        for (const e of batch) {
          if (out.length >= limit) break;
          if (e.isFile) {
            const f = await new Promise((res) => e.file(res, () => res(null)));
            if (f) out.push(f);
          }
        }
      }
      return out;
    }

    async function mapLimit(list, limit, fn) {
      let idx = 0;
      const workers = new Array(Math.min(limit, list.length)).fill(0).map(async () => {
        while (idx < list.length) {
          const i = idx++;
          await fn(list[i], i);
        }
      });
      await Promise.all(workers);
    }

    async function ingest(payload = {}, worldAt = null) {
      const at = worldAt || worldAtStageCenter();
      const sourceWhenDropped=state.sourcePath;
      const paths = Array.from(
        new Set((payload.paths || []).map((p) => String(p || '').trim()).filter(Boolean))
      ).slice(0, 60);
      const files = (payload.files || []).filter(Boolean).slice(0, 40);
      const dataUrls = (payload.dataUrls || []).filter(Boolean).slice(0, 20);
      const dirEntries = (payload.dirEntries || []).filter(Boolean).slice(0, 4);
      const total = paths.length + files.length + dataUrls.length + dirEntries.length;
      if (!total) {
        notify(
          payload.remoteCount
            ? '暂不支持直接拖入网页外链图片，请先保存到本地再拖入'
            : '没有识别到可添加的文件或路径'
        );
        return { ok: false, added: 0, errors: [] };
      }
      state.pendingDrop = { x: at.x, y: at.y, start: perfNow(), label: `正在添加 ${total} 项…` };
      requestRender();
      const got = [];
      const errors = [];
      try {
        await mapLimit(paths, 4, async (p) => {
          if (typeof opts.onResolveItem !== 'function') {
            errors.push('当前环境不支持按路径添加文件');
            return;
          }
          try {
            const res = await opts.onResolveItem(p,{asFolderCard:payload.asFolderCard===true});
            if (res?.ok && Array.isArray(res.items) && res.items.length) got.push(...res.items);
            else errors.push(res?.error || `无法添加：${baseName(parsePathInput(p)) || p}`);
          } catch (e) {
            errors.push(String(e?.message || e || '添加失败'));
          }
        });
        const blobs = files.slice();
        for (const entry of dirEntries) blobs.push(...(await readDirectoryEntryFiles(entry)));
        const importOne = async (blob, name) => {
          if (typeof opts.onImportDrop !== 'function') {
            errors.push('当前环境不支持导入拖入的文件');
            return;
          }
          try {
            const dataUrl = typeof blob === 'string' ? blob : await blobToImportDataUrl(blob);
            const res = await opts.onImportDrop({ dataBase64: dataUrl, fileName: name || 'paste.png' });
            if (res?.ok && res.item) got.push(res.item);
            else errors.push(res?.error || `无法导入：${name || '图片'}`);
          } catch (e) {
            errors.push(String(e?.message || e || '导入失败'));
          }
        };
        for (const f of blobs.slice(0, 40)) {
          await importOne(f, f.name || 'paste.png');
        }
        for (const du of dataUrls) await importOne(du, 'drop.png');
      } finally {
        state.pendingDrop = null;
        requestRender();
      }
      if(state.destroyed||state.sourcePath!==sourceWhenDropped)return {ok:false,added:0,errors:['画板已切换']};
      const added = got.length ? addItemsAt(got, at) : 0;
      if (added && errors.length) notify(`已添加 ${added} 项 · ${errors.length} 项未添加：${errors[0]}`);
      else if (added) notify(added === 1 ? '已添加 1 项到画板' : `已添加 ${added} 项到画板`);
      else if (errors.length) notify(errors[0]);
      return { ok: added > 0, added, errors };
    }

    function extractTransferPayload(dt) {
      const payload = { paths: [], files: [], dataUrls: [], dirEntries: [], remoteCount: 0 };
      if (!dt) return payload;
      let awLink = '';
      try { awLink = dt.getData('text/aw-link') || ''; } catch {}
      if (awLink) payload.paths.push(...awLink.split(/\r?\n/).filter(Boolean));
      const items = Array.from(dt.items || []);
      for (const it of items) {
        if (it.kind !== 'file') continue;
        let entry = null;
        try { entry = it.webkitGetAsEntry?.() || null; } catch {}
        const f = it.getAsFile?.();
        if (entry?.isDirectory) {
          const p = getFilePath(f);
          if (p) payload.paths.push(p);
          else payload.dirEntries.push(entry);
          continue;
        }
        if (!f) continue;
        const p = getFilePath(f);
        if (p) payload.paths.push(p);
        else payload.files.push(f);
      }
      if (!items.length && dt.files?.length) {
        for (const f of Array.from(dt.files)) {
          const p = getFilePath(f);
          if (p) payload.paths.push(p);
          else payload.files.push(f);
        }
      }
      if (!awLink && !payload.paths.length && !payload.files.length && !payload.dirEntries.length) {
        let uriList = '';
        try { uriList = dt.getData('text/uri-list') || ''; } catch {}
        for (const line of uriList.split(/\r?\n/)) {
          const l = line.trim();
          if (!l || l.startsWith('#')) continue;
          if (/^(?:file|vscode-file|antigravity-ide):/i.test(l)) payload.paths.push(l);
          else if (/^data:image\//i.test(l)) payload.dataUrls.push(l);
          else if (/^https?:/i.test(l)) payload.remoteCount += 1;
        }
        if (!payload.paths.length && !payload.dataUrls.length) {
          let txt = '';
          try { txt = dt.getData('text/plain') || ''; } catch {}
          payload.paths.push(...splitPathList(txt));
          if (!payload.paths.length) {
            let html = '';
            try { html = dt.getData('text/html') || ''; } catch {}
            const m = /<img[^>]+src=["'](data:image\/[^"']+)["']/i.exec(html);
            if (m) payload.dataUrls.push(m[1]);
            else if (/<img[^>]+src=["']https?:/i.test(html)) payload.remoteCount += 1;
          }
        }
      }
      return payload;
    }

    function transferLooksDroppable(dt) {
      const types = Array.from(dt?.types || []);
      return types.some((t) => t === 'Files' || t === 'text/uri-list' || t === 'text/aw-link' || t === 'text/plain' || t === 'text/html');
    }

    function worldAtClientOrCenter(clientX, clientY) {
      if (Number.isFinite(clientX) && Number.isFinite(clientY) && isClientPointOverStage(clientX, clientY)) {
        const p = clientToWorld(clientX, clientY);
        return { x: p.x, y: p.y };
      }
      return worldAtStageCenter();
    }

    function externalDragHover(clientX, clientY, info = {}) {
      if (clientX === null || clientX === undefined || !Number.isFinite(Number(clientX))) {
        state.dropGhost = null;
        els.stage.removeAttribute('data-drop');
        requestRender();
        return false;
      }
      const inside = isClientPointOverStage(clientX, clientY);
      if (inside) {
        const r = getStageRect();
        state.dropGhost = { sx: clientX - r.left, sy: clientY - r.top, count: Number(info.count) || 1, label: info.label || '' };
        els.stage.setAttribute('data-drop', '1');
      } else {
        state.dropGhost = null;
        els.stage.removeAttribute('data-drop');
      }
      requestRender();
      return inside;
    }

    function dropPathsAt(paths, clientX, clientY) {
      const list = (Array.isArray(paths) ? paths : [paths])
        .map((p) => (p && typeof p === 'object' ? p.path : p))
        .filter(Boolean);
      externalDragHover(null);
      state.boardActive = true;
      return ingest({ paths: list }, worldAtClientOrCenter(clientX, clientY));
    }

    function importFilesAt(files, clientX, clientY) {
      externalDragHover(null);
      const payload = { paths: [], files: [] };
      for (const f of Array.from(files || [])) {
        const p = getFilePath(f);
        if (p) payload.paths.push(p);
        else payload.files.push(f);
      }
      return ingest(payload, worldAtClientOrCenter(clientX, clientY));
    }

    // ── Data load / refresh ─────────────────────────────────────────────────
    function applyResolvedData(res, { focusTarget = '', preserveViewport = false } = {}) {
      state.loading = false;
      if (!res || !res.ok) {
        state.error = res?.error || '未能载入文件画板';
        state.items = [];
        state.layoutMap = {};
        rebuildItemIndex();
        pruneTexturesToItems();
        syncTopbarUi();
        syncNoticeUi();
        renderStageStateOverlay();
        requestRender();
        return false;
      }

      state.error = '';
      if(typeof res.includeAllFiles==='boolean')includeAllFiles=res.includeAllFiles;
      state.sourceType = String(res.sourceType || state.sourceType || 'directory');
      state.sourcePath = String(res.sourcePath || state.sourcePath || '');
      state.parentDir = String(res.parentDir || '');
      state.focusPath = String(focusTarget || res.focusPath || '');
      state.title = String(res.title || baseName(state.sourcePath) || '文件画板');
      state.items = Array.isArray(res.items) ? res.items.filter((x) => x && x.key).map((x) => ({ ...x })) : [];
      state.siblingCount = Number(res.siblingCount || state.items.length || 0);
      state.totalImages = Number(res.totalImages || state.items.length || 0);
      state.truncated = Boolean(res.truncated);
      state.skippedRemoteCount = Number(res.skippedRemoteCount || 0);
      state.skippedMissingCount = Number(res.skippedMissingCount || 0);
      state.layoutCorrupt = Boolean(res.layoutCorrupt);
      state.noticeDismissed = false;
      state.selectedKeys.clear();
      state.hoverKey = '';
      state.boardUndo.length = 0;
      state.boardRedo.length = 0;
      itemAnims.clear();

      const layout = res.layout && typeof res.layout === 'object' ? res.layout : null;
      state.extraItems = Array.isArray(layout?.extraItems)
        ? layout.extraItems
            .filter((e) => e && (typeof e === 'string' || e.path))
            .map((e) => (typeof e === 'string' ? { path: e, label: '', addedAt: 0 } : { path: String(e.path), label: String(e.label || ''), addedAt: Number(e.addedAt) || 0, itemKind:e.itemKind, isDirectory:!!e.isDirectory }))
        : [];
      state.removedKeys = Array.isArray(layout?.removedKeys) ? layout.removedKeys.map(String) : [];
      state.baseKeys = new Set(state.items.filter((it) => !it.isExternal && !it.isImportedDrop).map((it) => it.key));
      const savedBg = layout?.prefs?.bgStyle;
      if (savedBg && BG_STYLES.includes(String(savedBg))) setBgStyle(savedBg, { save: false, remember: false });

      const savedItemsObj = layout?.items && typeof layout.items === 'object' ? layout.items : null;
      const savedKeys = new Set(savedItemsObj ? Object.keys(savedItemsObj) : []);
      state.layoutMap = mergeLayoutWithItems(state.items, layout);
      state.freshKeys = new Set(state.items.filter((it) => !savedKeys.has(it.key)).map((it) => it.key));
      state.maxZ = 0;
      for (const l of Object.values(state.layoutMap)) {
        if (l.z > state.maxZ) state.maxZ = l.z;
      }
      rebuildItemIndex();
      pruneTexturesToItems();

      syncTopbarUi();
      syncNoticeUi();
      renderStageStateOverlay();
      syncReadyAttr();

      if (state.layoutCorrupt) notify('原画布排版文件损坏，已恢复默认排布');

      if (!preserveViewport) {
        const vp = layout?.viewport;
        if (focusTarget && focusItem(focusTarget)) {
          // focused on target image
        } else if (
          vp &&
          Number.isFinite(Number(vp.zoom)) &&
          Number(vp.zoom) >= MIN_ZOOM &&
          Number(vp.zoom) <= MAX_ZOOM &&
          Number.isFinite(Number(vp.panX)) &&
          Number.isFinite(Number(vp.panY))
        ) {
          setViewNow(Number(vp.zoom), Number(vp.panX), Number(vp.panY));
        } else {
          fitAll();
        }
      } else {
        onViewChanged();
      }
      requestRender();
      return true;
    }

    async function refreshBoard({ includeSiblings = false, focusTarget = '' } = {}) {
      if (typeof opts.onResolveBoard !== 'function') return false;
      if (state.layoutDirty) await flushSave();
      const seq = ++resolveSeq;
      state.loading = true;
      state.error = '';
      renderStageStateOverlay();
      try {
        const res = await opts.onResolveBoard({
          path: state.sourcePath || opts.sourcePath || '',
          sourceType: state.sourceType || opts.sourceType || 'auto',
          includeSiblings: Boolean(includeSiblings),
          includeAllFiles,
          forceRefresh: true,
        });
        if (state.destroyed || seq !== resolveSeq) return false;
        return applyResolvedData(res, { focusTarget });
      } catch (err) {
        if (state.destroyed || seq !== resolveSeq) return false;
        state.loading = false;
        state.error = err?.message || '请求文件画板失败';
        renderStageStateOverlay();
        return false;
      }
    }

    async function loadSiblings() {
      if (state.sourceType !== 'image' || state.siblingCount < 2) return false;
      const originPath = state.items[0]?.path || state.sourcePath;
      return refreshBoard({ includeSiblings: true, focusTarget: originPath });
    }

    // ── Floating menus (portal, theme-safe) ─────────────────────────────────
    function openFloatingMenu(items, clientX, clientY, anchorEl = null) {
      closeFloatingMenu();
      activeFloatingAnchor = anchorEl || null;
      const menu = doc.createElement('div');
      menu.className = 'aw-bd-menu';
      menu.setAttribute('data-aw-owned', '1');
      menu.setAttribute('role', 'menu');
      applyThemeCopyToEl(menu);

      for (const it of items) {
        if (!it) continue;
        if (it.dividerBefore && menu.children.length > 0) {
          const div = doc.createElement('div');
          div.className = 'aw-bd-menu-divider';
          menu.appendChild(div);
        }
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `aw-bd-menu-item${it.danger ? ' is-danger' : ''}`;
        btn.setAttribute('role', 'menuitem');
        if (it.id) btn.setAttribute('data-bd-menu-act', it.id);
        if (it.checked !== undefined) btn.setAttribute('data-checked', it.checked ? '1' : '0');
        if (it.disabled) btn.disabled = true;
        btn.innerHTML = `${it.icon ? `<span class="aw-bd-menu-ico">${it.icon}</span>` : '<span class="aw-bd-menu-ico"></span>'}<span class="aw-bd-menu-label">${esc(it.label)}</span>${it.hint ? `<span class="aw-bd-menu-hint">${esc(it.hint)}</span>` : ''}`;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeFloatingMenu();
          state.boardActive = true;
          it.onSelect?.();
        });
        menu.appendChild(btn);
      }

      menu.addEventListener('mousedown', (ev) => ev.stopPropagation());
      menu.addEventListener('click', (ev) => ev.stopPropagation());
      portalRoot.appendChild(menu);

      const mr = menu.getBoundingClientRect();
      const vw = win.innerWidth || 1200;
      const vh = win.innerHeight || 800;
      const left = clamp(clientX, 8, Math.max(8, vw - mr.width - 8));
      const top = clamp(clientY, 8, Math.max(8, vh - mr.height - 8));
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;

      const onDocDown = (ev) => {
        if (menu.contains(ev.target)) return;
        if (anchorEl && anchorEl.contains?.(ev.target)) return;
        closeFloatingMenu();
      };
      const onKey = (ev) => {
        if (ev.key === 'Escape') {
          ev.stopPropagation();
          closeFloatingMenu();
        }
      };
      const cleanup = () => {
        doc.removeEventListener('mousedown', onDocDown, true);
        win.removeEventListener('keydown', onKey, true);
        try { menu.remove(); } catch {}
      };
      activeFloatingMenu = cleanup;
      setTimeout(() => {
        if (activeFloatingMenu === cleanup) {
          doc.addEventListener('mousedown', onDocDown, true);
          win.addEventListener('keydown', onKey, true);
        }
      }, 0);
    }

    function bgMenuItems() {
      return [
        { id: 'bg-none', label: '背景：纯色', icon: BOARD_ICONS.plain, checked: state.bgStyle === 'none', dividerBefore: true, onSelect: () => setBgStyle('none') },
        { id: 'bg-dots', label: '背景：点阵', icon: BOARD_ICONS.dots, checked: state.bgStyle === 'dots', onSelect: () => setBgStyle('dots') },
        { id: 'bg-grid', label: '背景：参考网格线', icon: BOARD_ICONS.grid, checked: state.bgStyle === 'grid', onSelect: () => setBgStyle('grid') },
        { id: 'gray', label: '黑白明暗检查', icon: BOARD_ICONS.contrast, hint: 'G', checked: state.grayscale, onSelect: () => toggleGray() },
      ];
    }

    function openCardContextMenu(key, clientX, clientY) {
      const item = itemIndex.get(key);
      const l = state.layoutMap[key];
      if (!item || !l) return;
      const ent = texState.get(key);
      const multi = state.selectedKeys.size > 1 && state.selectedKeys.has(key);
      const menuItems = [
        { id:'quick-look',label:'板内预览',hint:'Space',icon:BOARD_ICONS.focus,onSelect:()=>void openQuickLook(key) },
        ...(kindOf(item)==='html'?[{id:'live-card',label:'板内实时网页',icon:BOARD_ICONS.openFile,onSelect:()=>void toggleLiveCard(key)}]:[]),
        { id: 'open-file', label: '打开原文件', icon: BOARD_ICONS.openFile, onSelect: () => opts.onOpenFile?.(item.path) },
        { id: 'reveal', label: '在资源管理器中显示', icon: BOARD_ICONS.folder, onSelect: () => opts.onRevealPath?.(item.path) },
        { id: 'copy-path', label: multi ? `复制 ${state.selectedKeys.size} 个路径` : '复制路径', icon: BOARD_ICONS.copy, onSelect: () => void copySelectedPaths() },
        { id: 'actual', label: '实际像素 1:1', icon: BOARD_ICONS.actual, hint: '1', dividerBefore: true, onSelect: () => showActualPixels(key) },
        { id: 'focus', label: '聚焦此图', icon: BOARD_ICONS.focus, hint: 'F', onSelect: () => focusItem(key, { save: true, animate: true }) },
        multi ? { id: 'align-h', label: '等高排成一行', icon: BOARD_ICONS.alignH, onSelect: () => alignSelected('h') } : null,
        multi ? { id: 'align-w', label: '等宽排成一列', icon: BOARD_ICONS.alignW, onSelect: () => alignSelected('w') } : null,
        { id: 'aspect', label: '恢复原始比例', icon: BOARD_ICONS.aspect, dividerBefore: true, onSelect: () => restoreItemAspect(key) },
        { id: 'lock', label: l.locked ? '解除锁定' : '锁定位置', icon: l.locked ? BOARD_ICONS.unlock : BOARD_ICONS.lock, onSelect: () => toggleItemLock(key) },
        { id: 'front', label: '置于最前', icon: BOARD_ICONS.front, onSelect: () => { bringToFront(key); scheduleSave(); } },
        ent && ent.full === 'error' ? { id: 'retry', label: '重新载入此图', icon: BOARD_ICONS.refresh, onSelect: () => reloadItemTexture(key) } : null,
        {
          id: 'remove',
          label: multi ? `从画板移出 ${state.selectedKeys.size} 张（不删原文件）` : '从画板移出（不删原文件）',
          icon: BOARD_ICONS.remove,
          hint: 'Del',
          danger: true,
          dividerBefore: true,
          onSelect: () => (multi ? removeSelected() : removeKeys([key])),
        },
      ];
      openFloatingMenu(menuItems, clientX, clientY);
    }

    function openStageContextMenu(clientX, clientY) {
      openFloatingMenu(
        [
          { id: 'cmd', label: '在这里输入路径或指令', icon: BOARD_ICONS.enter, hint: 'Enter', onSelect: () => openCommandPalette({ clientX, clientY }) },
          { id: 'select-all', label: '全选图片', icon: BOARD_ICONS.focus, hint: 'Ctrl+A', onSelect: () => selectAll() },
          { id: 'arrange', label: '一键排齐', icon: BOARD_ICONS.arrange, onSelect: () => autoArrange() },
          { id: 'fit', label: '适应窗口', icon: BOARD_ICONS.fit, hint: '0', onSelect: () => fitAll({ save: true, animate: true }) },
          ...bgMenuItems(),
        ],
        clientX,
        clientY
      );
    }

    function currentFile(){return String(opts.getCurrentFilePath?.()||opts.currentFilePath||'');}
    function fileBarActions(){const file=currentFile();return {
      'free-board':{label:'自由画板',show:state.sourceType!=='board'&&!!opts.onResolveBoard,go:()=>void changeSource('board','')},
      'dir-filter':{label:includeAllFiles?'全部文件':'仅图片',show:state.sourceType==='directory',go:()=>void changeSource('directory',state.sourcePath,!includeAllFiles)},
      'current-file':{label:'+ 放入当前文件',show:!!file&&!findItem(file),go:()=>void ingest({paths:[file]},worldAtStageCenter())},
      'search-files':{label:'+ 对话文件',show:!!opts.onSearchConversationFiles,go:()=>openCommandPalette({center:true,search:true})}
    };}
    async function changeSource(type,path,all=false){
      if(!opts.onResolveBoard)return false;
      if (state.annotSendStatus === 'sending' || commitInFlight) {notify('请等这次批注处理结束后再切换画板');return false;}
      if(state.layoutDirty && !await flushSave()){notify('上次排版还未保存，暂未切换画板');return false;}
      const seq=++resolveSeq;
      try{
        const r=await opts.onResolveBoard({path,sourceType:type,includeAllFiles:!!all});
        if(state.destroyed||seq!==resolveSeq)return false;
        if(!r?.ok){notify(r?.error||'未能打开画板');return false;}
        draftBySource.set(state.sourcePath,{annotations:state.annotations,draftShapes:state.draftShapes,nextAnnotSeq:state.nextAnnotSeq,undoStack:state.undoStack,redoStack:state.redoStack});
        Object.assign(state,draftBySource.get(r.sourcePath)||{annotations:[],draftShapes:[],undoStack:[],redoStack:[],nextAnnotSeq:1});
        state.activeDraftShape=null;state.annotSendStatus='idle';closeLive();closeQuickLook(false);includeAllFiles=!!all;
        applyResolvedData(r);syncAnnotTrayUi();renderAnnotSvgOverlay();return true;
      }catch(e){notify(e?.message||'未能打开画板');return false;}
    }
    function openOverflowMenu(anchorEl) {
      if (activeFloatingAnchor === anchorEl) {
        closeFloatingMenu();
        return;
      }
      const r = anchorEl.getBoundingClientRect();
      const items = [
        ...Object.entries(fileBarActions()).filter(([,v])=>v.show).map(([id,v])=>({id,label:v.label,icon:BOARD_ICONS.folder,onSelect:v.go})),
        { id: 'cmd', label: '输入路径或指令', icon: BOARD_ICONS.enter, hint: 'Enter', onSelect: () => openCommandPalette({ center: true }) },
        { id: 'arrange', label: '一键排齐', icon: BOARD_ICONS.arrange, onSelect: () => autoArrange() },
        { id: 'fit', label: '适应窗口', icon: BOARD_ICONS.fit, hint: '0', onSelect: () => fitAll({ save: true, animate: true }) },
        ...bgMenuItems(),
        { id: 'reset', label: '重置排版', icon: BOARD_ICONS.reset, dividerBefore: true, onSelect: () => void resetLayout() },
        { id: 'refresh', label: '刷新文件', icon: BOARD_ICONS.refresh, onSelect: () => void refreshBoard() },
        { id: 'help', label: '快捷键一览', icon: BOARD_ICONS.help, dividerBefore: true, onSelect: () => openCommandPalette({ help: true, center: true }) },
      ];
      openFloatingMenu(items, r.right - 230, r.bottom + 6, anchorEl);
    }

    // ── Enter command / path palette ────────────────────────────────────────
    function isCommandAvailable(id) {
      if (id === 'siblings') return state.sourceType === 'image' && state.siblingCount >= 2;
      return true;
    }

    function isCommandActive(id) {
      if (id === 'bg-grid') return state.bgStyle === 'grid';
      if (id === 'bg-dots') return state.bgStyle === 'dots';
      if (id === 'bg-none') return state.bgStyle === 'none';
      if (id === 'gray') return state.grayscale;
      if (id === 'annot') return state.annotMode;
      return false;
    }

    function positionCommandPalette() {
      if (!state.cmd.open || !els.cmd) return;
      const size = measureStage();
      const W = size.w || 960;
      const H = size.h || 600;
      const width = Math.max(220, Math.min(400, W - 16));
      els.cmd.style.width = `${Math.round(width)}px`;
      const a = state.cmd.anchorScreen || { sx: W / 2, sy: H / 2 };
      const left = clamp(a.sx - 28, 8, Math.max(8, W - width - 8));
      const h = els.cmd.offsetHeight || 260;
      let top = a.sy + 16;
      if (top + h > H - 8) top = a.sy - h - 16;
      top = clamp(top, 8, Math.max(8, H - h - 8));
      els.cmd.style.left = `${Math.round(left)}px`;
      els.cmd.style.top = `${Math.round(top)}px`;
    }

    function positionCommandPaletteFromAnchor() {
      if (!state.cmd.anchorWorld) return;
      state.cmd.anchorScreen = {
        sx: state.cmd.anchorWorld.x * state.zoom + state.panX,
        sy: state.cmd.anchorWorld.y * state.zoom + state.panY,
      };
      positionCommandPalette();
    }

    let searchToken=0, searchRows=[], searchFor=null, searching=false;
    function scheduleFileSearch(){
      const q=els.cmdInput?.value.trim()||'';searchRows=[];searchFor=null;searching=false;clearTimeout(searchTimer);
      const seq=++searchToken;
      if(!opts.onSearchConversationFiles || (!q&&!state.cmd.search) || state.cmd.helpMode || q.startsWith('/') || splitPathList(q).length)return;
      searching=true;
      searchTimer=setTimeout(async()=>{
        try{
          const r=await opts.onSearchConversationFiles(q);if(seq!==searchToken||!state.cmd.open||state.destroyed)return;
          const rows=Array.isArray(r)?r:r?.items||r?.files||r?.results||[];
          searchRows=rows.slice(0,24).map(v=>{const p=typeof v==='string'?v:v.path||v.filePath;return p?{kind:'paths',paths:[p],title:v.name||baseName(p),sub:p,icon:'openFile',hint:'放入画板'}:null;}).filter(Boolean);
        }catch{if(seq!==searchToken)return;searchRows=[];}
        if(seq===searchToken && state.cmd.open && !state.destroyed){searching=false;searchFor=q;renderCommandRows();positionCommandPalette();}
      },140);
    }
    function renderCommandRows() {
      const raw = els.cmdInput?.value || '';
      let rows = [];
      if (state.cmd.helpMode) {
        rows = HELP_ROWS.map(([k, v]) => ({ kind: 'help', title: v, hint: k, icon: 'help' }));
      } else {
        const paths = splitPathList(raw);
        if (paths.length === 1) {
          const clean = parsePathInput(paths[0]);
          const isDirLike = !/\.[a-z\d]{1,12}$/i.test(clean);
          rows = [{
            kind: 'paths',
            paths,
            icon: isDirLike ? 'folder' : 'image',
            title: `放到这里：${baseName(clean)}`,
            sub: clean,
            hint: 'Enter',
          }];
          if(isDirLike)rows.push({kind:'folder-paths',paths,icon:'folder',title:'作为文件夹卡片放入',sub:clean,hint:'↵'});
        } else if (paths.length > 1) {
          rows = [{
            kind: 'paths',
            paths,
            icon: 'image',
            title: `把 ${paths.length} 个路径放到这里`,
            sub: paths.map((p) => baseName(parsePathInput(p))).slice(0, 4).join('、'),
            hint: 'Enter',
          }];
        } else {
          rows = matchBoardCommands(raw, BOARD_COMMAND_SPECS, { isAvailable: isCommandAvailable }).map((c) => ({
            kind: 'cmd',
            id: c.id,
            icon: c.icon,
            title: c.title,
            hint: c.hint ? `${c.slash}  ${c.hint}` : c.slash,
            slash: c.slash,
            on: isCommandActive(c.id),
          }));
          if (opts.onSearchConversationFiles && !raw.trim().startsWith('/') && (raw.trim() || state.cmd.search)) {
            if(state.cmd.search || !raw.trim())rows=[];
            if(searchFor===raw.trim()) rows=searchRows.concat(rows);
            if(!rows.length)rows=[{kind:'help',icon:'folder',title:searching?'正在查找对话文件…':'没有找到匹配的对话文件',hint:''}];
          } else if (!rows.length && raw.trim()) {
            rows = [{ kind: 'paths', paths: [raw.trim()], icon: 'image', title: '按路径添加', sub: raw.trim(), hint: 'Enter' }];
          }
        }
      }
      state.cmd.rows = rows;
      state.cmd.active = clamp(state.cmd.active, 0, Math.max(0, rows.length - 1));
      if (!els.cmdList) return;
      if (!rows.length) {
        els.cmdList.innerHTML = '<div class="aw-bd-cmd-empty">没有匹配的指令，可直接粘贴文件路径</div>';
        return;
      }
      els.cmdList.innerHTML = rows
        .map((row, i) => {
          const icon = BOARD_ICONS[row.icon] || BOARD_ICONS.enter;
          const isHelp = row.kind === 'help';
          return `<button type="button" class="aw-bd-cmd-row${isHelp ? ' is-help' : ''}" role="option" data-bd-cmd-idx="${i}" data-active="${!isHelp && i === state.cmd.active ? '1' : '0'}"${row.on ? ' data-on="1"' : ''}${isHelp ? ' tabindex="-1"' : ''}>
            <span class="aw-bd-cmd-ico">${icon}</span>
            <span class="aw-bd-cmd-text"><span class="aw-bd-cmd-title">${esc(row.title)}</span>${row.sub ? `<span class="aw-bd-cmd-sub">${esc(row.sub)}</span>` : ''}</span>
            ${row.hint ? `<kbd class="aw-bd-kbd">${esc(row.hint)}</kbd>` : ''}
          </button>`;
        })
        .join('');
      const activeEl = els.cmdList.querySelector('[data-active="1"]');
      try { activeEl?.scrollIntoView?.({ block: 'nearest' }); } catch {}
    }

    function openCommandPalette({ prefill = '', clientX, clientY, help = false, center = false, search = false } = {}) {
      if (state.destroyed || !els.cmd) return false;
      closeFloatingMenu();
      const r = getStageRect();
      let sx;
      let sy;
      if (center) {
        sx = r.width / 2;
        sy = r.height / 2;
      } else if (Number.isFinite(clientX) && Number.isFinite(clientY)) {
        sx = clientX - r.left;
        sy = clientY - r.top;
      } else if (state.lastPointer.inside) {
        sx = state.lastPointer.sx;
        sy = state.lastPointer.sy;
      } else {
        sx = r.width / 2;
        sy = r.height / 2;
      }
      sx = clamp(sx, 0, r.width);
      sy = clamp(sy, 0, r.height);
      state.boardActive = true;
      state.cmd.open = true;
      state.cmd.helpMode = Boolean(help);
      state.cmd.active = 0;
      state.cmd.anchorScreen = { sx, sy };
      state.cmd.anchorWorld = { x: (sx - state.panX) / state.zoom, y: (sy - state.panY) / state.zoom };
      els.cmd.hidden = false;
      root.setAttribute('data-bd-cmd', '1');
      els.cmdInput.value = prefill;
      state.cmd.search=search;scheduleFileSearch();
      renderCommandRows();
      positionCommandPalette();
      try {
        els.cmdInput.focus({ preventScroll: true });
        const n = els.cmdInput.value.length;
        els.cmdInput.setSelectionRange(n, n);
      } catch {}
      requestRender();
      return true;
    }

    function closeCommandPalette({ refocus = true } = {}) {
      if (!state.cmd.open) return;
      state.cmd.open = false;
      state.cmd.rows = [];
      state.cmd.helpMode = false;
      els.cmd.hidden = true;
      root.removeAttribute('data-bd-cmd');
      if (refocus) {
        try { root.focus({ preventScroll: true }); } catch {}
      }
      requestRender();
    }

    function executeCommandRow(row) {
      if (!row || row.kind === 'help') return;
      const at = state.cmd.anchorWorld;
      if (row.kind === 'cmd') {
        if (row.id === 'help') {
          state.cmd.helpMode = true;
          renderCommandRows();
          positionCommandPalette();
          return;
        }
        closeCommandPalette();
        runCommand(row.id);
        return;
      }
      if (row.kind === 'paths' || row.kind === 'folder-paths') {
        closeCommandPalette();
        void ingest({ paths: row.paths, asFolderCard: row.kind === 'folder-paths' }, at);
      }
    }

    function runCommand(id) {
      switch (id) {
        case 'bg-grid':
        case 'bg-dots':
        case 'bg-none': {
          const style = id.slice(3);
          setBgStyle(style);
          notify(`背景：${BG_LABELS[style]}`);
          return true;
        }
        case 'arrange':
          autoArrange();
          return true;
        case 'fit':
          fitAll({ save: true, animate: true });
          return true;
        case 'actual':
          return showActualPixels();
        case 'align-h':
          return alignSelected('h');
        case 'align-w':
          return alignSelected('w');
        case 'gray':
          toggleGray();
          return true;
        case 'annot':
          setAnnotMode(!state.annotMode);
          return true;
        case 'select-all':
          selectAll();
          return true;
        case 'remove':
          return removeSelected() > 0;
        case 'lock':
          return lockSelectedToggle();
        case 'copy-paths':
          void copySelectedPaths();
          return true;
        case 'siblings':
          void loadSiblings();
          return true;
        case 'refresh':
          void refreshBoard();
          return true;
        case 'reset':
          void resetLayout();
          return true;
        case 'undo':
          return state.annotMode ? undoAnnotation() : undoBoard();
        case 'help':
          return openCommandPalette({ help: true });
        default:
          return false;
      }
    }

    els.cmdInput?.addEventListener('input', () => {
      state.cmd.active = 0;
      state.cmd.helpMode = false;
      scheduleFileSearch();renderCommandRows();
      positionCommandPalette();
    });

    els.cmdInput?.addEventListener('paste', (ev) => {
      const txt = ev.clipboardData?.getData('text/plain') || '';
      if (/\r?\n/.test(txt.trim())) {
        ev.preventDefault();
        const joined = txt.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join(' ; ');
        els.cmdInput.value = joined;
        state.cmd.active = 0;
        renderCommandRows();
        positionCommandPalette();
      }
    });

    els.cmdInput?.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      const rows = state.cmd.rows;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (!rows.length || state.cmd.helpMode) return;
        const dir = ev.key === 'ArrowDown' ? 1 : -1;
        state.cmd.active = (state.cmd.active + dir + rows.length) % rows.length;
        renderCommandRows();
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        const row = rows[state.cmd.active];
        if (row?.kind === 'cmd' && row.slash) {
          els.cmdInput.value = row.slash;
          state.cmd.active = 0;
          renderCommandRows();
          positionCommandPalette();
        }
      } else if (ev.key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        if (state.cmd.helpMode) {
          closeCommandPalette();
          return;
        }
        const row = rows[state.cmd.active];
        if (row) executeCommandRow(row);
        else closeCommandPalette();
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        if (state.cmd.helpMode && els.cmdInput.value) {
          state.cmd.helpMode = false;
          renderCommandRows();
          return;
        }
        closeCommandPalette();
      }
    });

    els.cmdList?.addEventListener('mousedown', (ev) => ev.preventDefault());
    els.cmdList?.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('[data-bd-cmd-idx]');
      if (!btn) return;
      ev.stopPropagation();
      const idx = Number(btn.getAttribute('data-bd-cmd-idx'));
      state.cmd.active = idx;
      executeCommandRow(state.cmd.rows[idx]);
    });

    els.cmdList?.addEventListener('mousemove', (ev) => {
      const btn = ev.target?.closest?.('[data-bd-cmd-idx]');
      if (!btn || btn.classList.contains('is-help')) return;
      const idx = Number(btn.getAttribute('data-bd-cmd-idx'));
      if (idx !== state.cmd.active) {
        state.cmd.active = idx;
        for (const b of els.cmdList.querySelectorAll('[data-bd-cmd-idx]')) {
          b.setAttribute('data-active', Number(b.getAttribute('data-bd-cmd-idx')) === idx && !b.classList.contains('is-help') ? '1' : '0');
        }
      }
    });

    // ── Optional collapsible「圈选发 AI」annotation engine ───────────────────
    function captureAnnotUndoSnapshot() {
      return {
        draftShapes: deepClone(state.draftShapes),
        annotations: deepClone(state.annotations),
        nextAnnotSeq: state.nextAnnotSeq,
      };
    }

    function pushAnnotUndo(beforeSnap) {
      state.undoStack.push(beforeSnap);
      if (state.undoStack.length > 40) state.undoStack.shift();
      state.redoStack.length = 0;
      syncAnnotTrayUi();
    }

    function undoAnnotation() {
      if (!state.undoStack.length) return false;
      state.redoStack.push(captureAnnotUndoSnapshot());
      const prev = state.undoStack.pop();
      state.draftShapes = prev.draftShapes || [];
      state.annotations = prev.annotations || [];
      state.nextAnnotSeq = prev.nextAnnotSeq || 1;
      renderAnnotSvgOverlay();
      syncAnnotTrayUi();
      syncTopbarUi();
      return true;
    }

    function redoAnnotation() {
      if (!state.redoStack.length) return false;
      state.undoStack.push(captureAnnotUndoSnapshot());
      const next = state.redoStack.pop();
      state.draftShapes = next.draftShapes || [];
      state.annotations = next.annotations || [];
      state.nextAnnotSeq = next.nextAnnotSeq || 1;
      renderAnnotSvgOverlay();
      syncAnnotTrayUi();
      syncTopbarUi();
      return true;
    }

    function setAnnotMode(open) {
      const next = Boolean(open);
      state.annotMode = next;
      state.activeDraftShape = null;
      els.annotTray.hidden = !next;
      els.annotSvg.toggleAttribute('hidden', !next);
      els.stage.classList.toggle('is-annot-draw', next);
      syncTopbarUi();
      syncAnnotTrayUi();
      renderAnnotSvgOverlay();
      requestRender();
    }

    function renderAnnotSvgOverlay() {
      if (!els.annotSvg || !state.annotMode) return;
      const strokeW = Math.max(0.8, 3.0 / state.zoom);
      const haloW = strokeW + Math.max(1.0, 3.2 / state.zoom);
      const badgeFont = 12.5 / state.zoom;
      const badgePadX = 6 / state.zoom;
      const badgeH = 19 / state.zoom;

      const renderShapeSvg = (sh, badgeText, isDraft = false) => {
        const color = sh.color || ANNOT_COLORS[0];
        let geom = '';
        let anchorX = 0;
        let anchorY = 0;

        if (sh.type === 'rect') {
          const x = Math.min(sh.x1, sh.x2);
          const y = Math.min(sh.y1, sh.y2);
          const w = Math.max(2, Math.abs(sh.x2 - sh.x1));
          const h = Math.max(2, Math.abs(sh.y2 - sh.y1));
          const rx = Math.min(8 / state.zoom, w * 0.2, h * 0.2);
          anchorX = x;
          anchorY = y;
          geom = `
            <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${color}" fill-opacity="${isDraft ? 0.08 : 0.13}" stroke="rgba(10,14,22,0.88)" stroke-width="${haloW}" />
            <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="none" stroke="${color}" stroke-width="${strokeW}" />
          `;
        } else if (sh.type === 'arrow') {
          const ang = Math.atan2(sh.y2 - sh.y1, sh.x2 - sh.x1);
          const headLen = Math.max(10 / state.zoom, strokeW * 4.2);
          const w1x = sh.x2 - headLen * Math.cos(ang - 0.44);
          const w1y = sh.y2 - headLen * Math.sin(ang - 0.44);
          const w2x = sh.x2 - headLen * Math.cos(ang + 0.44);
          const w2y = sh.y2 - headLen * Math.sin(ang + 0.44);
          const sx = sh.x2 - headLen * 0.62 * Math.cos(ang);
          const sy = sh.y2 - headLen * 0.62 * Math.sin(ang);
          anchorX = sh.x1;
          anchorY = sh.y1;
          geom = `
            <line x1="${sh.x1}" y1="${sh.y1}" x2="${sx}" y2="${sy}" stroke="rgba(10,14,22,0.9)" stroke-width="${haloW}" stroke-linecap="round" />
            <polygon points="${sh.x2},${sh.y2} ${w1x},${w1y} ${w2x},${w2y}" fill="${color}" stroke="rgba(10,14,22,0.9)" stroke-width="${strokeW * 0.8}" stroke-linejoin="round" />
            <line x1="${sh.x1}" y1="${sh.y1}" x2="${sx}" y2="${sy}" stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round" />
          `;
        } else if (sh.type === 'lasso' || sh.type === 'lasso_curve') {
          const pts = Array.isArray(sh.points) ? sh.points : [];
          if (pts.length >= 2) {
            const pStr = pts.map((p) => `${p.x},${p.y}`).join(' ');
            const b = getWorldShapeBounds(sh);
            anchorX = b ? b.x1 : pts[0].x;
            anchorY = b ? b.y1 : pts[0].y;
            const tag = !isDraft && pts.length >= 3 ? 'polygon' : 'polyline';
            geom = `
              <${tag} points="${pStr}" fill="${!isDraft && pts.length >= 3 ? color : 'none'}" fill-opacity="0.11" stroke="rgba(10,14,22,0.88)" stroke-width="${haloW}" stroke-linecap="round" stroke-linejoin="round" />
              <${tag} points="${pStr}" fill="none" stroke="${color}" stroke-width="${strokeW}" stroke-linecap="round" stroke-linejoin="round" />
            `;
          }
        }

        let badge = '';
        if (badgeText && !isDraft) {
          const bw = Math.max(badgeH * 1.4, badgeText.length * badgeFont * 0.62 + badgePadX * 2);
          const bx = anchorX;
          const by = anchorY - badgeH * 0.72;
          badge = `
            <rect x="${bx}" y="${by}" width="${bw}" height="${badgeH}" rx="${badgeH / 2}" fill="${color}" stroke="rgba(10,14,22,0.92)" stroke-width="${2.0 / state.zoom}" />
            <text x="${bx + bw / 2}" y="${by + badgeH / 2 + badgeFont * 0.06}" fill="#0c1018" font-size="${badgeFont}" font-weight="700" font-family="Segoe UI, Microsoft YaHei, sans-serif" text-anchor="middle" dominant-baseline="middle">${esc(badgeText)}</text>
          `;
        }
        return geom + badge;
      };

      const parts = [];
      for (const ann of getPendingAnnotations()) {
        (ann.shapes || []).forEach((sh, si) => {
          parts.push(renderShapeSvg(sh, sh.badgeLabel || `[${ann.seq}-${indexToLetters(si)}]`, false));
        });
      }
      state.draftShapes.forEach((sh, si) => {
        parts.push(renderShapeSvg(sh, `[${state.nextAnnotSeq}-${indexToLetters(si)}]`, false));
      });
      if (state.activeDraftShape) {
        parts.push(renderShapeSvg(state.activeDraftShape, '', true));
      }

      els.annotSvg.innerHTML = `<g transform="translate(${state.panX}, ${state.panY}) scale(${state.zoom})">${parts.join('')}</g>`;
      els.annotSvg.style.pointerEvents = state.annotMode && !state.spaceHeld ? 'auto' : 'none';
    }

    function findOverlappingBoardItems(shapes) {
      const overlaps = [];
      const seen = new Set();
      for (const sh of shapes) {
        const sb = getWorldShapeBounds(sh);
        if (!sb) continue;
        const touchedNames = [];
        for (const it of state.items) {
          const l = state.layoutMap[it.key];
          if (!l) continue;
          const ib = { x1: l.x, y1: l.y, x2: l.x + l.w, y2: l.y + l.h };
          if (rectsIntersect(sb, ib, 6)) {
            touchedNames.push(it.name || baseName(it.path));
            if (!seen.has(it.key)) {
              seen.add(it.key);
              overlaps.push({ key: it.key, path: it.path, itemKind:kindOf(it), name: it.name || baseName(it.path) });
            }
          }
        }
        sh.touchedNames = touchedNames;
      }
      if (!overlaps.length && state.selectedKeys.size > 0) {
        for (const it of state.items) {
          if (state.selectedKeys.has(it.key) && !seen.has(it.key)) {
            seen.add(it.key);
            overlaps.push({ key: it.key, path: it.path, itemKind:kindOf(it), name: it.name || baseName(it.path) });
          }
        }
      }
      return overlaps;
    }

    function computeCaptureBoundsForEntry(shapes, overlappingItems) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const includeRect = (x1, y1, x2, y2) => {
        if (x1 < minX) minX = x1;
        if (y1 < minY) minY = y1;
        if (x2 > maxX) maxX = x2;
        if (y2 > maxY) maxY = y2;
      };
      for (const sh of shapes) {
        const sb = getWorldShapeBounds(sh);
        if (sb) includeRect(sb.x1, sb.y1, sb.x2, sb.y2);
      }
      for (const ov of overlappingItems) {
        const l = state.layoutMap[ov.key];
        if (l) includeRect(l.x, l.y, l.x + l.w, l.y + l.h);
      }
      if (!Number.isFinite(minX)) {
        const allB = computeAllItemsBounds();
        if (allB) return allB;
        const r = getStageRect();
        return {
          x: -state.panX / state.zoom,
          y: -state.panY / state.zoom,
          w: r.width / state.zoom,
          h: r.height / state.zoom,
        };
      }
      return { x: minX, y: minY, w: Math.max(32, maxX - minX), h: Math.max(32, maxY - minY) };
    }

    async function collectCaptureSources(laidOutItems, worldBounds, overlappingItems) {
      const pad = Math.max(20, Math.min(72, Math.round(Math.max(worldBounds.w || 32, worldBounds.h || 32) * 0.08)));
      const cx1 = (worldBounds.x || 0) - pad;
      const cy1 = (worldBounds.y || 0) - pad;
      const cx2 = (worldBounds.x || 0) + (worldBounds.w || 32) + pad;
      const cy2 = (worldBounds.y || 0) + (worldBounds.h || 32) + pad;
      const seen = new Set();
      const targets = [];
      const pushTarget = (it) => {
        if (!it?.key || seen.has(it.key) || targets.length >= 12) return;
        seen.add(it.key);
        targets.push(it);
      };
      for (const ov of overlappingItems) pushTarget(ov);
      for (const it of laidOutItems) {
        if (it.x + it.w >= cx1 && it.x <= cx2 && it.y + it.h >= cy1 && it.y <= cy2) pushTarget(it);
      }
      const map = {};
      for (const t of targets) {
        const local = renderer?.getCaptureSource?.(t.key);
        if (local) {
          map[t.key] = local;
          continue;
        }
        const item = itemIndex.get(t.key);
        if(item && kindOf(item)!=='image'){map[t.key]=(await paintFileCard(item)).source; continue;}
        const url = item ? getItemRawUrl(item) : '';
        if (url) {
          try {
            map[t.key] = await loadImageElement(url, true);
            continue;
          } catch {}
        }
        if (typeof opts.onFetchThumb === 'function' && t.path) {
          try {
            const r = await opts.onFetchThumb(t.path, 1280);
            if (r?.ok && r.dataUrl) map[t.key] = await loadImageElement(r.dataUrl, false);
          } catch {}
        }
      }
      return map;
    }

    let commitInFlight = false;
    async function commitDraftToPending(noteOverride = null) {
      if(commitInFlight || state.destroyed)return null;
      commitInFlight=true;
      syncSendUi();
      try{return await bakeDraft(noteOverride);}
      finally{commitInFlight=false;syncSendUi();}
    }

    async function bakeDraft(noteOverride) {
      const rawNote = els.noteInput?.value || '';
      const noteText = String(noteOverride !== null ? noteOverride : rawNote).trim();
      const sourcePath = state.sourcePath;
      const committedShapes = new Set(state.draftShapes);
      if (!state.draftShapes.length && !noteText) {
        notify('请先在画板上圈选位置或输入说明');
        return null;
      }

      const beforeSnap = captureAnnotUndoSnapshot();
      const seq = state.nextAnnotSeq;
      const shapes = state.draftShapes.map((sh, idx) => ({
        ...deepClone(sh),
        badgeLabel: `[${seq}-${indexToLetters(idx)}]`,
      }));
      const overlappingItems = findOverlappingBoardItems(shapes);
      const worldBounds = computeCaptureBoundsForEntry(shapes, overlappingItems);

      let capturePath = '';
      if (AnnotCore?.renderBoardRegionCaptureDataUrl) {
        const laidOutItems = state.items
          .map((it) => {
            const l = state.layoutMap[it.key];
            return l ? { key: it.key, path: it.path, name: it.name, ...l } : null;
          })
          .filter(Boolean);
        const badgeMap = {};
        for (const sh of shapes) badgeMap[sh.id] = sh.badgeLabel;
        let imageElements = {};
        try {
          imageElements = await collectCaptureSources(laidOutItems, worldBounds, overlappingItems);
        } catch {}
        let rendered = AnnotCore.renderBoardRegionCaptureDataUrl({
          doc,
          worldBounds,
          items: laidOutItems,
          imageElements,
          shapes,
          badgeMap,
        });
        if ((!rendered?.dataUrl || rendered.tainted) && typeof opts.onFetchThumb === 'function') {
          const safeMap = {};
          for (const ov of overlappingItems.slice(0, 12)) {
            try {
              const tRes = await opts.onFetchThumb(ov.path, 1280);
              if (tRes?.ok && tRes.dataUrl) safeMap[ov.key] = await loadImageElement(tRes.dataUrl, false);
            } catch {}
          }
          rendered = AnnotCore.renderBoardRegionCaptureDataUrl({
            doc,
            worldBounds,
            items: laidOutItems,
            imageElements: safeMap,
            shapes,
            badgeMap,
          });
        }
        if (rendered?.dataUrl && typeof opts.onSaveCapture === 'function') {
          try {
            const saved = await opts.onSaveCapture({
              sourcePath: state.sourcePath,
              imageBase64: rendered.dataUrl,
              tag: 'board',
            });
            if (saved?.ok && saved.capturePath) capturePath = saved.capturePath;
          } catch {}
        }
      }

      if(state.destroyed || state.sourcePath!==sourcePath)return null;
      const entry = {
        id: `bd_ann_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        seq,
        note: noteText,
        color: state.annotColor,
        shapes,
        overlappingItems,
        worldBounds,
        capturePath,
        status: 'pending',
        createdAt: Date.now(),
      };
      state.annotations.push(entry);
      state.nextAnnotSeq += 1;
      state.draftShapes = state.draftShapes.filter(sh=>!committedShapes.has(sh));
      if (els.noteInput && noteOverride === null && els.noteInput.value === rawNote) els.noteInput.value = '';
      pushAnnotUndo(beforeSnap);
      renderAnnotSvgOverlay();
      syncTopbarUi();
      syncAnnotTrayUi();
      return entry;
    }

    async function sendPendingToAi() {
      if (state.destroyed || commitInFlight || state.annotSendStatus === 'sending') return {ok:false,count:0};
      const draftNote = String(els.noteInput?.value || '').trim();
      if (!draftNote && !state.draftShapes.length && !getPendingAnnotations().length) {
        notify('暂无待发送的画板批注');
        return {ok:false,count:0};
      }
      state.annotSendStatus = 'sending';
      syncSendUi();
      try {
        if (state.draftShapes.length || draftNote) await commitDraftToPending();
        if (state.destroyed) return {ok:false,count:0};
        const pending = getPendingAnnotations();
        if (!pending.length) return {ok:false,count:0};
        const promptText = buildBoardAnnotationPrompt({
          title: state.title,
          sourcePath: state.sourcePath,
          sourceType: state.sourceType,
          items: state.items,
          annotations: pending,
        });
        const capturePaths = pending.map((a) => a.capturePath).filter(Boolean);
        if (typeof opts.onSendToAi === 'function') {
          const result = await opts.onSendToAi(promptText, {
            kind: 'image_board', itemCount: pending.length, count: pending.length, capturePaths,
          });
          // The adapter must acknowledge either composer insertion or a real copy.
          if (result !== true && result?.ok !== true) throw Error('未确认送达');
        } else {
          if (!win.navigator?.clipboard?.writeText) throw Error('无法访问剪贴板');
          await win.navigator.clipboard.writeText(promptText);
          notify(`已复制 ${pending.length} 条画板批注说明，可直接粘贴给 AI`);
        }
        if (state.destroyed) return {ok:true,count:pending.length,promptText};

        const beforeSnap = captureAnnotUndoSnapshot();
        const sentAt = Date.now();
        const sentIds = new Set(pending.map((a)=>a.id));
        for (const ann of getPendingAnnotations()) {
          if (!sentIds.has(ann.id)) continue;
          ann.status = 'sent';
          ann.sentAt = sentAt;
        }
        pushAnnotUndo(beforeSnap);
        renderAnnotSvgOverlay();
        syncTopbarUi();
        syncAnnotTrayUi();
        return {ok:true,count:pending.length,promptText};
      } catch {
        state.annotSendStatus = 'failed';
        notify('未能发送或复制，批注已保留，可以重试');
        return {ok:false,count:0};
      } finally {
        if (state.annotSendStatus === 'sending') state.annotSendStatus = 'idle';
        syncSendUi();
      }
    }

    function restoreSentAnnotation(id) {
      const hit = state.annotations.find((a) => a.id === id && a.status === 'sent');
      if (!hit) return false;
      const beforeSnap = captureAnnotUndoSnapshot();
      hit.status = 'pending';
      delete hit.sentAt;
      pushAnnotUndo(beforeSnap);
      renderAnnotSvgOverlay();
      syncTopbarUi();
      syncAnnotTrayUi();
      return true;
    }

    function restoreAllSentAnnotations() {
      const sent = getSentAnnotations();
      if (!sent.length) return 0;
      const beforeSnap = captureAnnotUndoSnapshot();
      for (const a of sent) {
        a.status = 'pending';
        delete a.sentAt;
      }
      pushAnnotUndo(beforeSnap);
      renderAnnotSvgOverlay();
      syncTopbarUi();
      syncAnnotTrayUi();
      return sent.length;
    }

    function clearSentAnnotations() {
      const sent = getSentAnnotations();
      if (!sent.length) return 0;
      const beforeSnap = captureAnnotUndoSnapshot();
      state.annotations = state.annotations.filter((a) => a.status !== 'sent');
      pushAnnotUndo(beforeSnap);
      syncAnnotTrayUi();
      return sent.length;
    }

    function syncSendUi() {
      const count = getPendingAnnotations().length;
      const busy = commitInFlight || state.annotSendStatus === 'sending';
      const failed = state.annotSendStatus === 'failed';
      if (els.sendBtn) els.sendBtn.disabled = busy;
      if (els.addPendingBtn) els.addPendingBtn.disabled = busy;
      if (els.sendLabel) {
        const label = failed ? '重试发送' : '发给 AI';
        els.sendLabel.textContent = state.annotSendStatus === 'sending' ? '正在发送…' : label + (count ? ` (${count})` : '');
      }
      if (els.sendStatus) {
        els.sendStatus.hidden = !failed;
        els.sendStatus.textContent = failed ? '未能发送或复制，批注已保留，可以重试。' : '';
      }
    }

    function syncAnnotTrayUi() {
      const pending = getPendingAnnotations();
      const sent = getSentAnnotations();

      if (els.undoBtn) els.undoBtn.disabled = state.undoStack.length === 0;
      if (els.redoBtn) els.redoBtn.disabled = state.redoStack.length === 0;
      if (els.clearDraftBtn) els.clearDraftBtn.disabled = state.draftShapes.length === 0;
      syncSendUi();

      if (!els.annotListWrap) return;
      if (!pending.length && !sent.length) {
        els.annotListWrap.hidden = true;
        els.annotListWrap.innerHTML = '';
        return;
      }

      els.annotListWrap.hidden = false;
      const pendingHtml = pending.length
        ? `<div class="aw-bd-q-list">${pending
            .map((a) => {
              const imgCnt = a.overlappingItems?.length || 0;
              const shCnt = a.shapes?.length || 0;
              const summary = a.note || `已标 ${shCnt} 处`;
              return `
                <div class="aw-bd-q-item" data-bd-ann-id="${esc(a.id)}">
                  <button type="button" class="aw-bd-q-main" data-bd-q-focus="${esc(a.id)}" title="定位到画板对应区域">
                    <span class="aw-bd-q-seq">#${a.seq}</span>
                    ${imgCnt ? `<span class="aw-bd-q-tag">${imgCnt} 张图</span>` : ''}
                    <span class="aw-bd-q-note">${esc(summary)}</span>
                  </button>
                  <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-ghost aw-bd-btn-icon" data-bd-q-del="${esc(a.id)}" title="删除此条">${BOARD_ICONS.trash}</button>
                </div>`;
            })
            .join('')}</div>`
        : '';

      const sentHtml = sent.length
        ? `<div class="aw-bd-sent-sec">
            <div class="aw-bd-sent-head">
              <button type="button" class="aw-bd-sent-toggle" data-bd-act="toggle-sent">
                <span class="aw-bd-chevron" data-open="${state.sentExpanded ? '1' : '0'}">${BOARD_ICONS.chevron}</span>
                <span>已发送 (${sent.length})</span>
              </button>
              <div class="aw-bd-sent-ops">
                <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-ghost" data-bd-act="restore-all-sent">全部还原</button>
                <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-ghost" data-bd-act="clear-sent">清空</button>
              </div>
            </div>
            ${
              state.sentExpanded
                ? `<div class="aw-bd-q-list">${sent
                    .map(
                      (a) => `
                  <div class="aw-bd-q-item is-sent">
                    <div class="aw-bd-q-main is-static">
                      <span class="aw-bd-q-seq">#${a.seq}</span>
                      <span class="aw-bd-q-note">${esc(a.note || `已标 ${a.shapes?.length || 0} 处`)}</span>
                    </div>
                    <button type="button" class="aw-bd-btn aw-bd-btn-sm aw-bd-btn-ghost" data-bd-q-restore="${esc(a.id)}">还原</button>
                  </div>`
                    )
                    .join('')}</div>`
                : ''
            }
          </div>`
        : '';

      els.annotListWrap.innerHTML = pendingHtml + sentHtml;

      for (const btn of els.annotListWrap.querySelectorAll('[data-bd-q-focus]')) {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-bd-q-focus');
          const hit = state.annotations.find((a) => a.id === id);
          if (hit?.worldBounds) fitBoundsToViewport(hit.worldBounds, { pad: 60, maxZoomCap: 2.5, animate: true });
        });
      }
      for (const btn of els.annotListWrap.querySelectorAll('[data-bd-q-del]')) {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-bd-q-del');
          const beforeSnap = captureAnnotUndoSnapshot();
          state.annotations = state.annotations.filter((a) => a.id !== id);
          pushAnnotUndo(beforeSnap);
          renderAnnotSvgOverlay();
          syncTopbarUi();
          syncAnnotTrayUi();
        });
      }
      for (const btn of els.annotListWrap.querySelectorAll('[data-bd-q-restore]')) {
        btn.addEventListener('click', () => {
          restoreSentAnnotation(btn.getAttribute('data-bd-q-restore'));
        });
      }
      els.annotListWrap.querySelector('[data-bd-act="toggle-sent"]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.sentExpanded = !state.sentExpanded;
        syncAnnotTrayUi();
      });
      els.annotListWrap.querySelector('[data-bd-act="restore-all-sent"]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        restoreAllSentAnnotations();
      });
      els.annotListWrap.querySelector('[data-bd-act="clear-sent"]')?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        clearSentAnnotations();
      });
    }

    // ── Hit testing & snapping ──────────────────────────────────────────────
    function hitTest(clientX, clientY) {
      const p = clientToWorld(clientX, clientY);
      if (!state.annotMode && state.selectedKeys.size === 1) {
        const key = state.selectedKeys.values().next().value;
        const l = state.layoutMap[key];
        if (l && !l.locked) {
          const corners = { nw: [l.x, l.y], ne: [l.x + l.w, l.y], sw: [l.x, l.y + l.h], se: [l.x + l.w, l.y + l.h] };
          for (const [corner, [wx, wy]] of Object.entries(corners)) {
            const sx = wx * state.zoom + state.panX;
            const sy = wy * state.zoom + state.panY;
            if (Math.hypot(sx - p.sx, sy - p.sy) <= 9) return { kind: 'handle', key, corner, world: p };
          }
        }
      }
      const sorted = getSortedItems();
      for (let i = sorted.length - 1; i >= 0; i--) {
        const l = state.layoutMap[sorted[i].key];
        if (!l) continue;
        if (p.x >= l.x && p.x <= l.x + l.w && p.y >= l.y && p.y <= l.y + l.h) return { kind: 'item', key: sorted[i].key, world: p };
      }
      return { kind: 'empty', world: p };
    }

    function computeSnap(box, others, thr) {
      const xs = [box.x1, (box.x1 + box.x2) / 2, box.x2];
      const ys = [box.y1, (box.y1 + box.y2) / 2, box.y2];
      let bestX = null;
      let bestY = null;
      for (const o of others) {
        for (const ox of [o.x1, (o.x1 + o.x2) / 2, o.x2]) {
          for (const x of xs) {
            const d = ox - x;
            if (Math.abs(d) <= thr && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: ox, o };
          }
        }
        for (const oy of [o.y1, (o.y1 + o.y2) / 2, o.y2]) {
          for (const y of ys) {
            const d = oy - y;
            if (Math.abs(d) <= thr && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: oy, o };
          }
        }
      }
      const dx = bestX ? bestX.d : 0;
      const dy = bestY ? bestY.d : 0;
      const guides = [];
      if (bestX) guides.push({ axis: 'x', at: bestX.at, from: Math.min(box.y1 + dy, bestX.o.y1), to: Math.max(box.y2 + dy, bestX.o.y2) });
      if (bestY) guides.push({ axis: 'y', at: bestY.at, from: Math.min(box.x1 + dx, bestY.o.x1), to: Math.max(box.x2 + dx, bestY.o.x2) });
      return { dx, dy, guides };
    }

    let quick = null, live = null, hoverActions = null, searchTimer = null;
    let spaceTap = false, includeAllFiles = !!opts.includeAllFiles;
    const draftBySource = new Map();
    const elem = (tag,cls,text) => {const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=String(text);return n;};
    function action(label, fn) {
      const b=elem('button','aw-bd-file-action',label);b.type='button';
      b.addEventListener('click',e=>{e.stopPropagation();Promise.resolve().then(fn).catch(err=>notify(err?.message||'操作失败'));});return b;
    }
    function closeQuickLook(focus=true){
      if(!quick)return;const old=quick;quick=null;
      try{old.viewer?.destroy?.();}catch{}old.shell.remove();root.removeAttribute('data-bd-quicklook');
      if(focus)root.focus({preventScroll:true});
    }
    function closeLive(){
      if(!live)return;live.shell.remove();live=null;root.removeAttribute('data-bd-live');
    }
    async function readQuickText(path){
      const r=await opts.onReadFile(path);
      if(r?.ok===false || r?.isBinary)throw Error(r.error||'这个文件没有可读的源码');
      const content=typeof r==='string'?r:typeof r?.content==='string'?r.content:r?.text;
      if(typeof content!=='string')throw Error('未能读取文件');
      return {content,truncated:!!r?.truncated};
    }
    function paintQuickText(body,tools,{content,truncated=false}){
      const rows=content.slice(0,512*1024).split(/\r?\n/);
      const shown=rows.slice(0,4000);
      tools.append(action('复制',async()=>{
        const copy=shown.join('\n');
        if(opts.onCopyText)await opts.onCopyText(copy);else await win.navigator.clipboard.writeText(copy);
        notify('已复制');
      }));
      const list=elem('ol','aw-bd-file-lines');
      for(const t of shown)list.appendChild(elem('li','',t||' '));
      body.appendChild(list);
      if(truncated || content.length>512*1024 || rows.length>4000)body.appendChild(elem('p','aw-bd-reader-note','仅显示文件开头。'));
    }
    async function openQuickLook(keyOrPath){
      const item=findItem(keyOrPath); if(!item)return false;
      closeQuickLook(false);closeFloatingMenu();closeLive();closeCommandPalette({refocus:false});
      const kind=kindOf(item), shell=elem('section','aw-bd-quick');shell.setAttribute('role','dialog');shell.setAttribute('aria-label','板内预览');shell.tabIndex=-1;
      const bar=elem('header','aw-bd-quick-bar'),head=elem('strong','',item.name||baseName(item.path)), body=elem('div','aw-bd-quick-body');
      bar.append(head,action('返回画板',()=>closeQuickLook()));shell.append(bar,body);root.appendChild(shell);root.setAttribute('data-bd-quicklook',kind);
      const q=quick={shell,viewer:null,item};shell.focus({preventScroll:true});
      const waiting=elem('p','aw-bd-reader-note','正在打开…');body.appendChild(waiting);
      let sourcePanel, backToPreview;
      async function showSource(){
        if(quick!==q || typeof opts.onReadFile!=='function')return;
        if(!sourcePanel){
          sourcePanel=elem('div','aw-bd-quick-body');
          sourcePanel.setAttribute('data-bd-role','quick-source');
          shell.appendChild(sourcePanel);
          backToPreview=action('返回网页预览',()=>{
            sourcePanel.hidden=true;backToPreview.hidden=true;body.hidden=false;
            root.setAttribute('data-bd-quicklook',kind);shell.focus({preventScroll:true});
          });
          bar.insertBefore(backToPreview,bar.lastElementChild);
        }
        body.hidden=true;sourcePanel.hidden=false;backToPreview.hidden=false;
        root.setAttribute('data-bd-quicklook','source');backToPreview.focus({preventScroll:true});
        const loading=elem('p','aw-bd-reader-note','正在读取源码…');
        sourcePanel.replaceChildren(loading);
        try{
          const text=await readQuickText(item.path);
          if(quick!==q || !sourcePanel.contains(loading))return;
          const tools=elem('div','aw-bd-reader-tools');
          sourcePanel.replaceChildren(tools);
          paintQuickText(sourcePanel,tools,text);
        }catch{
          if(quick!==q || !sourcePanel.contains(loading))return;
          const message=elem('p','aw-bd-reader-note','无法读取源码。');
          sourcePanel.replaceChildren(message,action('重试读取',showSource));
        }
      }
      const viewOpts={...opts,...opts.docViewerOptions,onToast:notify,onRequestClose:()=>closeQuickLook(),
        onSwitchToRaw:kind==='html'?(typeof opts.onReadFile==='function'?showSource:undefined):()=>opts.onOpenFile?.(item.path),
        pdfRawUrl:getItemRawUrl(item),onOpenLocalRef:opts.onOpenLocalRef||((info)=>opts.onOpenFile?.(info?.path||info?.resolvedPath||info))};
      try{
        if(kind==='html' && win.AnchorWheelHtmlInspector?.mountHtmlInspector){
          body.replaceChildren();q.viewer=win.AnchorWheelHtmlInspector.mountHtmlInspector(body,{path:item.path,title:item.name,format:'html'},viewOpts);return true;
        }
        if(kind==='image'){
          const img=elem('img','aw-bd-quick-image');img.alt=item.name||'';img.src=getItemRawUrl(item);body.replaceChildren(img);return true;
        }
        if(['html','video','audio','pdf','markdown','rich_doc','adobe','model3d','font'].includes(kind) && typeof opts.onRenderDoc==='function' && win.AnchorWheelDocViewer?.mountDocumentViewer){
          const res=await opts.onRenderDoc(item.path);if(quick!==q)return false;
          if(res?.ok===false)throw Error(res.error||'暂时无法预览这个文件');
          const data=res?.doc||res?.document||res?.data||res;
          if(!data?.format)throw Error('暂时无法预览这个文件');
          body.replaceChildren();q.viewer=win.AnchorWheelDocViewer.mountDocumentViewer(body,data,viewOpts);return true;
        }
        const p=await getPreview(item);if(quick!==q)return false;
        body.replaceChildren();const tools=elem('div','aw-bd-reader-tools');body.appendChild(tools);
        if(kind==='directory'){
          const entries=p.entries||[],selected=new Set(), list=elem('div','aw-bd-directory');
          const add=async(paths)=>{const r=await ingest({paths},worldAtStageCenter());if(r.added)closeQuickLook();};
          tools.append(action('放入所选',()=>selected.size?add([...selected]):notify('先勾选文件')),action('放入全部文件',()=>add([item.path])));
          for(const e of entries){const row=elem('div','aw-bd-directory-row'),lab=elem('label'),box=elem('input');box.type='checkbox';box.addEventListener('change',()=>box.checked?selected.add(e.path):selected.delete(e.path));lab.append(box,doc.createTextNode((e.isDirectory?'▸ ':'')+e.name));row.append(lab,action('放入画板',()=>add([e.path])));list.appendChild(row);}
          if(!entries.length)list.appendChild(elem('p','aw-bd-reader-note','没有可列出的文件'));body.appendChild(list);
        }else{
          let text={content:(p.lines||[]).join('\n')||p.summary||'暂时没有文字预览'};
          if((kind==='code'||kind==='file')&&opts.onReadFile){
            text=await readQuickText(item.path).catch(()=>text);if(quick!==q)return false;
          }
          paintQuickText(body,tools,text);
          tools.append(action('在标签页打开',()=>opts.onOpenFile?.(item.path)));
        }
        return true;
      } catch(err){if(quick===q){body.replaceChildren(elem('p','aw-bd-reader-note',err?.message||'预览未能打开'),action('在标签页打开',()=>opts.onOpenFile?.(item.path)));}return false;}
    }
    async function toggleLiveCard(keyOrPath){
      const item=findItem(keyOrPath);if(!item||kindOf(item)!=='html')return false;
      if(live?.item.key===item.key){closeLive();return true;}
      if(!state.selectedKeys.has(item.key))state.selectedKeys=new Set([item.key]);
      closeLive();closeQuickLook(false);closeFloatingMenu();
      const shell=elem('div','aw-bd-live');shell.appendChild(action('收起网页',closeLive));els.stage.appendChild(shell);
      const token=live={item,shell};root.setAttribute('data-bd-live','html');requestRender();
      try{
        const m=await opts.onPrepareHtml?.(item.path);if(live!==token)return false;
        const url=new URL(m?.mountUrl||m?.relMountUrl||'',win.location.href);
        if(!m?.ok || !/^[a-f0-9]{32}$/.test(m.mountId) || !['localhost','127.0.0.1','[::1]'].includes(url.hostname) || !['http:','https:'].includes(url.protocol) || !url.pathname.startsWith('/api/html/mount/'+m.mountId+'/') || url.username||url.password)throw Error('本地网页预览未就绪');
        const frame=elem('iframe');frame.title=item.name||'网页';frame.setAttribute('sandbox','allow-scripts allow-forms allow-modals allow-downloads allow-popups');frame.referrerPolicy='no-referrer';frame.src=url.href;shell.prepend(frame);return true;
      }catch(e){if(live===token){closeLive();notify(e.message||'网页未能打开');}return false;}
    }
    function syncCardLayers(now){
      function pos(item){const r=getDisplayRect(item.key,now);if(!r)return null;return {x:r.x*state.zoom+state.panX,y:r.y*state.zoom+state.panY,w:r.w*state.zoom,h:r.h*state.zoom};}
      if(live){const r=pos(live.item);if(!r||state.annotMode||!state.selectedKeys.has(live.item.key))closeLive();
        else{const st=live.shell.style;st.transform='translate('+r.x+'px,'+r.y+'px)';st.width=r.w+'px';st.height=r.h+'px';live.shell.hidden=r.w<85||r.h<50;}}
      const it=itemIndex.get(state.hoverKey);const rect=it&&pos(it);
      if(!rect||quick||live||state.annotMode||pointerOp||kindOf(it)==='image'||rect.w<95||rect.h<45){if(hoverActions)hoverActions.hidden=true;return;}
      if(!hoverActions){hoverActions=elem('div','aw-bd-card-actions');els.stage.appendChild(hoverActions);}
      if(hoverActions.dataset.key!==it.key){
        hoverActions.dataset.key=it.key;hoverActions.replaceChildren(action('板内预览',()=>openQuickLook(it.key)));
        if(kindOf(it)==='html')hoverActions.append(action('实时网页',()=>{state.selectedKeys=new Set([it.key]);return toggleLiveCard(it.key);}));
      }
      hoverActions.hidden=false;hoverActions.style.left=Math.max(2,rect.x+4)+'px';hoverActions.style.top=Math.max(2,rect.y+4)+'px';
    }

    function updateHover(clientX, clientY) {
      if (pointerOp || state.annotMode) return;
      const hit = hitTest(clientX, clientY);
      const nextHover = hit.kind === 'item' || hit.kind === 'handle' ? hit.key : '';
      let cursor = '';
      if (state.spaceHeld) cursor = 'grab';
      else if (hit.kind === 'handle') cursor = hit.corner === 'nw' || hit.corner === 'se' ? 'nwse-resize' : 'nesw-resize';
      else if (hit.kind === 'item') cursor = state.layoutMap[hit.key]?.locked ? 'default' : 'grab';
      if (els.stage.style.cursor !== cursor) els.stage.style.cursor = cursor;
      if (nextHover !== state.hoverKey) {
        state.hoverKey = nextHover;
        requestRender();
      }
    }

    // ── Event binding ───────────────────────────────────────────────────────
    root.addEventListener('click', (ev) => {
      const bgBtnEl = ev.target?.closest?.('.aw-bd-bgseg-btn[data-bd-bg]');
      if (bgBtnEl && root.contains(bgBtnEl)) {
        ev.stopPropagation();
        setBgStyle(bgBtnEl.getAttribute('data-bd-bg'));
        return;
      }
      const stateBtn = ev.target?.closest?.('[data-bd-state-act]');
      if (stateBtn && root.contains(stateBtn)) {
        ev.stopPropagation();
        const act = stateBtn.getAttribute('data-bd-state-act');
        if (act === 'retry') void refreshBoard();
        else if (act === 'cmd') openCommandPalette({ center: true });
        return;
      }
      const btn = ev.target?.closest?.('[data-bd-act]');
      if (!btn || !root.contains(btn)) return;
      const act = btn.getAttribute('data-bd-act');
      const handled = {
        close: () => {
          void flushSave();
          opts.onClose?.();
        },
        'free-board':()=>void changeSource('board',''),
        'dir-filter':()=>void changeSource('directory',state.sourcePath,!includeAllFiles),
        'current-file':()=>void ingest({paths:[currentFile()]},worldAtStageCenter()),
        'search-files':()=>openCommandPalette({center:true,search:true}),
        'load-siblings': () => void loadSiblings(),
        arrange: () => autoArrange(),
        fit: () => fitAll({ save: true, animate: true }),
        reset: () => void resetLayout(),
        refresh: () => void refreshBoard(),
        'toggle-annot': () => setAnnotMode(!state.annotMode),
        more: () => openOverflowMenu(btn),
        'open-cmd': () => openCommandPalette({ center: true }),
        'dismiss-notice': () => {
          state.noticeDismissed = true;
          syncNoticeUi();
        },
        undo: () => undoAnnotation(),
        redo: () => redoAnnotation(),
        'clear-draft': () => {
          if (!state.draftShapes.length) return;
          const beforeSnap = captureAnnotUndoSnapshot();
          state.draftShapes = [];
          pushAnnotUndo(beforeSnap);
          renderAnnotSvgOverlay();
          syncAnnotTrayUi();
        },
        'add-pending': () => void commitDraftToPending(),
        'send-ai': () => void sendPendingToAi(),
      }[act];
      if (handled) {
        ev.stopPropagation();
        handled();
      }
    });

    for (const tBtn of root.querySelectorAll('[data-bd-tool]')) {
      tBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.annotTool = tBtn.getAttribute('data-bd-tool') || 'rect';
        for (const b2 of root.querySelectorAll('[data-bd-tool]')) {
          b2.setAttribute('data-active', b2.getAttribute('data-bd-tool') === state.annotTool ? '1' : '0');
        }
      });
    }

    for (const sw of root.querySelectorAll('[data-bd-color]')) {
      sw.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state.annotColor = sw.getAttribute('data-bd-color') || ANNOT_COLORS[0];
        for (const s2 of root.querySelectorAll('[data-bd-color]')) {
          s2.setAttribute('data-active', s2.getAttribute('data-bd-color') === state.annotColor ? '1' : '0');
        }
      });
    }

    els.noteInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        void commitDraftToPending();
      }
    });

    // Prevent radial-wheel / middle-click hijack inside the stage
    els.stage.addEventListener('mousedown', (ev) => {
      if (ev.button === 1) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    });
    els.stage.addEventListener('auxclick', (ev) => {
      if (ev.button === 1) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    });

    // Wheel: eased zoom around the exact cursor; Ctrl+wheel (touchpad pinch) is immediate;
    // horizontal touchpad scroll pans.
    els.stage.addEventListener(
      'wheel',
      (ev) => {
        if (ev.target?.closest?.('.aw-bd-cmd')) return;
        ev.preventDefault();
        ev.stopPropagation();
        closeFloatingMenu();
        if (!state.items.length) return;
        const r = getStageRect();
        const sx = ev.clientX - r.left;
        const sy = ev.clientY - r.top;
        const unit = ev.deltaMode === 1 ? 33 : ev.deltaMode === 2 ? r.height : 1;
        const dx = ev.deltaX * unit;
        const dy = ev.deltaY * unit;
        if (!ev.ctrlKey && Math.abs(dx) > 1 && Math.abs(dx) > Math.abs(dy) * 0.5) {
          finishViewAnim();
          setViewNow(state.zoom, state.panX - dx, state.panY - dy);
          scheduleSave();
          return;
        }
        const anchorW = { x: (sx - state.panX) / state.zoom, y: (sy - state.panY) / state.zoom };
        if (ev.ctrlKey) {
          const factor = Math.exp(-clamp(dy, -60, 60) * 0.01);
          const nz = clamp(state.zoom * factor, MIN_ZOOM, MAX_ZOOM);
          setViewNow(nz, sx - anchorW.x * nz, sy - anchorW.y * nz);
          scheduleSave();
          return;
        }
        const factor = Math.exp(-clamp(dy, -180, 180) * 0.0016);
        const nextZoom = clamp(target.zoom * factor, MIN_ZOOM, MAX_ZOOM);
        if (Math.abs(nextZoom - target.zoom) < 1e-6) return;
        target = { zoom: nextZoom, panX: sx - anchorW.x * nextZoom, panY: sy - anchorW.y * nextZoom };
        if (reducedMotion) {
          setViewNow(target.zoom, target.panX, target.panY);
        } else {
          viewAnim = { mode: 'anchor', anchorS: { sx, sy }, anchorW, last: 0 };
          syncZoomLabel();
          requestRender();
        }
        scheduleSave();
      },
      { passive: false }
    );

    els.stage.addEventListener('dblclick', (ev) => {
      if (state.annotMode || !state.items.length) return;
      if (ev.target?.closest?.('.aw-bd-live, .aw-bd-card-actions, .aw-bd-cmd, .aw-bd-cmd-chip, [data-bd-state-act]')) return;
      const hit = hitTest(ev.clientX, ev.clientY);
      if (hit.kind === 'item' || hit.kind === 'handle') {if(kindOf(itemIndex.get(hit.key))!=='image')void openQuickLook(hit.key);else focusItem(hit.key, { save: true, animate: true });}
      else fitAll({ save: true, animate: true });
    });

    els.stage.addEventListener('contextmenu', (ev) => {
      if (ev.target?.closest?.('.aw-bd-cmd')) return;
      ev.preventDefault();
      ev.stopPropagation();
      const hit = hitTest(ev.clientX, ev.clientY);
      if (hit.kind === 'item' || hit.kind === 'handle') {
        if (!state.selectedKeys.has(hit.key)) {
          state.selectedKeys = new Set([hit.key]);
          bringToFront(hit.key);
          requestRender();
        }
        openCardContextMenu(hit.key, ev.clientX, ev.clientY);
      } else {
        openStageContextMenu(ev.clientX, ev.clientY);
      }
    });

    const onPointerDown = (ev) => {
      if (ev.target?.closest?.('.aw-bd-live, .aw-bd-card-actions, [data-bd-state-act], .aw-bd-cmd, .aw-bd-cmd-chip')) return;
      closeFloatingMenu();
      state.boardActive = true;
      if (state.cmd.open) closeCommandPalette({ refocus: false });
      const isMiddle = ev.button === 1;
      const isLeft = ev.button === 0;
      if (!isMiddle && !isLeft) return;
      finishViewAnim();
      try { root.focus({ preventScroll: true }); } catch {}

      const startPan = (clearOnClick) => {
        ev.preventDefault();
        ev.stopPropagation();
        pointerOp = {
          kind: 'pan',
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          origPanX: state.panX,
          origPanY: state.panY,
          clearOnClick,
          moved: false,
        };
        els.stage.classList.add('is-panning');
        try { els.stage.setPointerCapture(ev.pointerId); } catch {}
      };

      if (isMiddle || (isLeft && state.spaceHeld)) {
        spaceTap=false;
        startPan(false);
        return;
      }

      if (isLeft && state.annotMode) {
        ev.preventDefault();
        ev.stopPropagation();
        const wpt = clientToWorld(ev.clientX, ev.clientY);
        const shapeId = `bd_sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        state.activeDraftShape =
          state.annotTool === 'lasso'
            ? { id: shapeId, type: 'lasso', color: state.annotColor, points: [{ x: wpt.x, y: wpt.y }] }
            : {
                id: shapeId,
                type: state.annotTool === 'arrow' ? 'arrow' : 'rect',
                color: state.annotColor,
                x1: wpt.x,
                y1: wpt.y,
                x2: wpt.x,
                y2: wpt.y,
              };
        pointerOp = { kind: 'draw', pointerId: ev.pointerId, startX: ev.clientX, startY: ev.clientY };
        renderAnnotSvgOverlay();
        try { els.stage.setPointerCapture(ev.pointerId); } catch {}
        return;
      }

      const hit = hitTest(ev.clientX, ev.clientY);

      if (isLeft && hit.kind === 'handle') {
        const l = state.layoutMap[hit.key];
        ev.preventDefault();
        ev.stopPropagation();
        itemAnims.delete(hit.key);
        pointerOp = {
          kind: 'resize',
          pointerId: ev.pointerId,
          key: hit.key,
          corner: hit.corner,
          startX: ev.clientX,
          startY: ev.clientY,
          origX: l.x,
          origY: l.y,
          origW: l.w,
          origH: l.h,
          aspect: l.w / Math.max(1, l.h),
          snap: snapshotBoard(),
          moved: false,
        };
        try { els.stage.setPointerCapture(ev.pointerId); } catch {}
        return;
      }

      if (isLeft && hit.kind === 'item') {
        ev.preventDefault();
        ev.stopPropagation();
        const key = hit.key;
        let collapseOnClick = '';
        if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
          if (state.selectedKeys.has(key)) state.selectedKeys.delete(key);
          else state.selectedKeys.add(key);
        } else if (!state.selectedKeys.has(key)) {
          state.selectedKeys = new Set([key]);
        } else if (state.selectedKeys.size > 1) {
          collapseOnClick = key;
        }
        bringToFront(key);
        const movable = [];
        for (const sk of state.selectedKeys) {
          const sl = state.layoutMap[sk];
          if (sl && !sl.locked) {
            movable.push({ key: sk, origX: sl.x, origY: sl.y });
            itemAnims.delete(sk);
          }
        }
        const moving = new Set(movable.map((m) => m.key));
        const bbox0 = computeBoundsForKeys(Array.from(moving));
        const snapOthers = [];
        for (const it of state.items) {
          if (moving.has(it.key)) continue;
          const ol = state.layoutMap[it.key];
          if (ol) snapOthers.push({ x1: ol.x, y1: ol.y, x2: ol.x + ol.w, y2: ol.y + ol.h });
        }
        pointerOp = {
          kind: 'drag',
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          movable,
          bbox0: bbox0 ? { x1: bbox0.x, y1: bbox0.y, x2: bbox0.x + bbox0.w, y2: bbox0.y + bbox0.h } : null,
          snapOthers: snapOthers.length <= 600 ? snapOthers : [],
          collapseOnClick,
          snap: snapshotBoard(),
          moved: false,
        };
        els.stage.classList.add('is-dragging');
        try { els.stage.setPointerCapture(ev.pointerId); } catch {}
        requestRender();
        return;
      }

      if (isLeft && (ev.shiftKey || ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        ev.stopPropagation();
        const r = getStageRect();
        const sx = ev.clientX - r.left;
        const sy = ev.clientY - r.top;
        pointerOp = {
          kind: 'marquee',
          pointerId: ev.pointerId,
          base: new Set(ev.shiftKey ? state.selectedKeys : []),
        };
        state.marquee = { x1: sx, y1: sy, x2: sx, y2: sy };
        try { els.stage.setPointerCapture(ev.pointerId); } catch {}
        requestRender();
        return;
      }

      if (isLeft) startPan(true);
    };

    const onPointerMove = (ev) => {
      const r = getStageRect();
      state.lastPointer = { sx: ev.clientX - r.left, sy: ev.clientY - r.top, inside: true };
      if (!pointerOp) {
        updateHover(ev.clientX, ev.clientY);
        return;
      }
      if (ev.pointerId !== pointerOp.pointerId) return;
      const dxPx = ev.clientX - pointerOp.startX;
      const dyPx = ev.clientY - pointerOp.startY;

      if (pointerOp.kind === 'pan') {
        if (Math.hypot(dxPx, dyPx) > 2) pointerOp.moved = true;
        state.panX = pointerOp.origPanX + dxPx;
        state.panY = pointerOp.origPanY + dyPx;
        target = { zoom: state.zoom, panX: state.panX, panY: state.panY };
        onViewChanged();
      } else if (pointerOp.kind === 'drag') {
        if (Math.hypot(dxPx, dyPx) > 1.5) pointerOp.moved = true;
        if (!pointerOp.moved) return;
        let dxW = dxPx / state.zoom;
        let dyW = dyPx / state.zoom;
        state.guides = [];
        if (!ev.altKey && pointerOp.bbox0 && pointerOp.snapOthers.length) {
          const b = pointerOp.bbox0;
          const s = computeSnap({ x1: b.x1 + dxW, y1: b.y1 + dyW, x2: b.x2 + dxW, y2: b.y2 + dyW }, pointerOp.snapOthers, 6 / state.zoom);
          dxW += s.dx;
          dyW += s.dy;
          state.guides = s.guides;
        }
        for (const m of pointerOp.movable) {
          const l = state.layoutMap[m.key];
          if (!l) continue;
          l.x = m.origX + dxW;
          l.y = m.origY + dyW;
        }
        requestRender();
      } else if (pointerOp.kind === 'resize') {
        pointerOp.moved = true;
        const l = state.layoutMap[pointerOp.key];
        if (!l) return;
        const dxW = dxPx / state.zoom;
        const dyW = dyPx / state.zoom;
        const c = pointerOp.corner;
        const signX = c === 'ne' || c === 'se' ? 1 : -1;
        const signY = c === 'sw' || c === 'se' ? 1 : -1;
        const candW1 = pointerOp.origW + signX * dxW;
        const candW2 = (pointerOp.origH + signY * dyW) * pointerOp.aspect;
        const rawW = Math.abs(candW1 - pointerOp.origW) >= Math.abs(candW2 - pointerOp.origW) ? candW1 : candW2;
        const nextW = clamp(rawW, MIN_TILE_W, MAX_TILE_W);
        const nextH = Math.max(24, nextW / pointerOp.aspect);
        l.w = nextW;
        l.h = nextH;
        l.x = c === 'nw' || c === 'sw' ? pointerOp.origX + pointerOp.origW - nextW : pointerOp.origX;
        l.y = c === 'nw' || c === 'ne' ? pointerOp.origY + pointerOp.origH - nextH : pointerOp.origY;
        state.freshKeys.delete(pointerOp.key);
        requestRender();
      } else if (pointerOp.kind === 'marquee') {
        const curSx = ev.clientX - r.left;
        const curSy = ev.clientY - r.top;
        state.marquee.x2 = curSx;
        state.marquee.y2 = curSy;
        const m = state.marquee;
        const wRect = {
          x1: (Math.min(m.x1, m.x2) - state.panX) / state.zoom,
          y1: (Math.min(m.y1, m.y2) - state.panY) / state.zoom,
          x2: (Math.max(m.x1, m.x2) - state.panX) / state.zoom,
          y2: (Math.max(m.y1, m.y2) - state.panY) / state.zoom,
        };
        const next = new Set(pointerOp.base);
        for (const it of state.items) {
          const l = state.layoutMap[it.key];
          if (l && rectsIntersect(wRect, { x1: l.x, y1: l.y, x2: l.x + l.w, y2: l.y + l.h })) next.add(it.key);
        }
        state.selectedKeys = next;
        requestRender();
      } else if (pointerOp.kind === 'draw' && state.activeDraftShape) {
        const wpt = clientToWorld(ev.clientX, ev.clientY);
        const sh = state.activeDraftShape;
        if (sh.type === 'lasso') {
          const last = sh.points[sh.points.length - 1];
          if (!last || Math.hypot(wpt.x - last.x, wpt.y - last.y) * state.zoom >= 4) {
            sh.points.push({ x: wpt.x, y: wpt.y });
          }
        } else {
          sh.x2 = wpt.x;
          sh.y2 = wpt.y;
        }
        renderAnnotSvgOverlay();
      }
    };

    const onPointerUp = (ev) => {
      if (!pointerOp || ev.pointerId !== pointerOp.pointerId) return;
      const op = pointerOp;
      pointerOp = null;
      els.stage.classList.remove('is-panning', 'is-dragging');
      try { els.stage.releasePointerCapture(ev.pointerId); } catch {}
      state.guides = [];

      if (op.kind === 'pan') {
        if (op.moved) scheduleSave();
        else if (op.clearOnClick && state.selectedKeys.size > 0) state.selectedKeys.clear();
      } else if (op.kind === 'drag') {
        if (op.moved) {
          pushBoardUndo(op.snap);
          scheduleSave();
        } else if (op.collapseOnClick) {
          state.selectedKeys = new Set([op.collapseOnClick]);
        }
      } else if (op.kind === 'resize') {
        if (op.moved) {
          pushBoardUndo(op.snap);
          scheduleSave();
        }
      } else if (op.kind === 'marquee') {
        state.marquee = null;
      } else if (op.kind === 'draw') {
        const draft = state.activeDraftShape;
        state.activeDraftShape = null;
        if (draft) {
          const b = getWorldShapeBounds(draft);
          const spanPx = b ? Math.hypot(b.x2 - b.x1, b.y2 - b.y1) * state.zoom : 0;
          if (spanPx >= 8 && (draft.type !== 'lasso' || (draft.points?.length || 0) >= 3)) {
            const beforeSnap = captureAnnotUndoSnapshot();
            state.draftShapes.push(draft);
            pushAnnotUndo(beforeSnap);
          }
        }
        renderAnnotSvgOverlay();
        syncAnnotTrayUi();
      }
      updateHover(ev.clientX, ev.clientY);
      requestRender();
    };

    els.stage.addEventListener('pointerdown', onPointerDown);
    els.stage.addEventListener('pointermove', onPointerMove);
    els.stage.addEventListener('pointerup', onPointerUp);
    els.stage.addEventListener('pointercancel', onPointerUp);
    els.stage.addEventListener('pointerleave', () => {
      if (pointerOp) return;
      state.lastPointer = { ...state.lastPointer, inside: false };
      if (state.hoverKey) {
        state.hoverKey = '';
        requestRender();
      }
    });

    // Board focus tracking: shortcuts and paste only act after the user last interacted with the board.
    const onDocPointerDownTrack = (ev) => {
      const t = ev.target;
      state.boardActive = Boolean(t && (root.contains(t) || t.closest?.('.aw-bd-menu')));
      if (
        state.cmd.open &&
        t &&
        !els.cmd.contains(t) &&
        !t.closest?.('[data-bd-act="open-cmd"], [data-bd-state-act="cmd"]')
      ) {
        closeCommandPalette({ refocus: false });
      }
    };
    doc.addEventListener('pointerdown', onDocPointerDownTrack, true);

    const onKeyDown = (ev) => {
      if (state.destroyed || !root.isConnected) return;
      const t = ev.target;
      if(quick){if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();closeQuickLook();}return;}
      if(live && ev.key==='Escape'){ev.preventDefault();closeLive();return;}
      if (state.cmd.open && els.cmd.contains(t)) return;
      const inInput = isEditableTarget(t);
      const inRoot = Boolean(t && root.contains(t));
      const ours = state.boardActive || inRoot;
      const key = String(ev.key || '');
      const kLow = key.toLowerCase();
      const mod = ev.ctrlKey || ev.metaKey;

      if (ours && mod && !ev.altKey && !inInput) {
        if (kLow === 'z' || kLow === 'y') {
          ev.preventDefault();
          ev.stopPropagation();
          const redo = kLow === 'y' || ev.shiftKey;
          if (state.annotMode) {
            if (redo) redoAnnotation();
            else undoAnnotation();
          } else if (redo) {
            redoBoard();
          } else {
            undoBoard();
          }
          return;
        }
        if (kLow === 'a' && !state.annotMode) {
          ev.preventDefault();
          ev.stopPropagation();
          selectAll();
          return;
        }
        if (kLow === 'c' && state.selectedKeys.size && !win.getSelection?.()?.toString?.()) {
          ev.preventDefault();
          ev.stopPropagation();
          void copySelectedPaths();
          return;
        }
      }

      if (key === 'Escape') {
        if (activeFloatingMenu) {
          ev.preventDefault();
          ev.stopPropagation();
          closeFloatingMenu();
          return;
        }
        if (!ours) return;
        if (state.activeDraftShape) {
          state.activeDraftShape = null;
          renderAnnotSvgOverlay();
          return;
        }
        if (state.annotMode && !inInput) {
          ev.preventDefault();
          ev.stopPropagation();
          setAnnotMode(false);
          return;
        }
        if (!inInput && state.selectedKeys.size) {
          ev.preventDefault();
          state.selectedKeys.clear();
          requestRender();
          return;
        }
      }

      if (inInput || !ours) return;

      if (ev.code === 'Space' && !mod && !ev.altKey) {
        ev.preventDefault();
        if (!state.spaceHeld) {
          spaceTap=!state.annotMode && state.selectedKeys.size===1;
          state.spaceHeld = true;
          els.stage.classList.add('is-space-pan');
          renderAnnotSvgOverlay();
        }
        return;
      }

      if (mod || ev.altKey) return;

      if (key === 'Enter' && !ev.isComposing) {
        ev.preventDefault();
        ev.stopPropagation();
        openCommandPalette();
        return;
      }
      if (key === '/') {
        ev.preventDefault();
        ev.stopPropagation();
        openCommandPalette({ prefill: '/' });
        return;
      }
      if ((key === 'Delete' || key === 'Backspace') && !state.annotMode) {
        if (state.selectedKeys.size) {
          ev.preventDefault();
          ev.stopPropagation();
          removeSelected();
        }
        return;
      }
      if (key.startsWith('Arrow') && state.selectedKeys.size && !state.annotMode) {
        ev.preventDefault();
        ev.stopPropagation();
        const step = (ev.shiftKey ? 10 : 1) / state.zoom;
        const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
        const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
        moveSelectedBy(dx, dy, { undo: !ev.repeat });
        return;
      }
      if (key === '0') {
        ev.preventDefault();
        fitAll({ save: true, animate: true });
      } else if (kLow === 'f') {
        ev.preventDefault();
        const firstKey = state.selectedKeys.values().next().value;
        if (firstKey) focusItem(firstKey, { save: true, animate: true });
        else fitAll({ save: true, animate: true });
      } else if (key === '1') {
        ev.preventDefault();
        showActualPixels();
      } else if (kLow === 'g') {
        ev.preventDefault();
        toggleGray();
      } else if (kLow === 'b') {
        ev.preventDefault();
        cycleBgStyle();
      }
    };

    const onKeyUp = (ev) => {
      if (ev.code === 'Space' && state.spaceHeld) {
        state.spaceHeld = false;
        if(spaceTap && state.selectedKeys.size===1)void openQuickLook([...state.selectedKeys][0]);spaceTap=false;
        els.stage.classList.remove('is-space-pan');
        renderAnnotSvgOverlay();
      }
    };

    win.addEventListener('keydown', onKeyDown, true);
    win.addEventListener('keyup', onKeyUp, true);

    // Ctrl+V: screenshots (PixPin etc.), copied image files, or copied paths land at the cursor.
    const onPaste = (ev) => {
      if (state.destroyed || quick || !root.isConnected || !state.boardActive) return;
      if (isEditableTarget(ev.target)) return;
      const dt = ev.clipboardData;
      if (!dt) return;
      const files = [];
      for (const it of Array.from(dt.items || [])) {
        if (it.kind === 'file') {
          const f = it.getAsFile?.();
          if (f) files.push(f);
        }
      }
      if (!files.length && dt.files?.length) files.push(...Array.from(dt.files));
      const text = dt.getData('text/plain') || '';
      const paths = files.length ? [] : splitPathList(text);
      let dataUrls = [];
      if (!files.length && !paths.length) {
        const m = /<img[^>]+src=["'](data:image\/[^"']+)["']/i.exec(dt.getData('text/html') || '');
        if (m) dataUrls = [m[1]];
      }
      if (!files.length && !paths.length && !dataUrls.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      const payload = { paths: paths.slice(), files: [], dataUrls };
      for (const f of files) {
        const p = getFilePath(f);
        if (p) payload.paths.push(p);
        else payload.files.push(f);
      }
      const at = state.lastPointer.inside
        ? { x: (state.lastPointer.sx - state.panX) / state.zoom, y: (state.lastPointer.sy - state.panY) / state.zoom }
        : worldAtStageCenter();
      void ingest(payload, at);
    };
    doc.addEventListener('paste', onPaste, true);

    // External drag & drop (Explorer files/folders, uri-lists, in-app link drags)
    let dragDepthTimer = null;
    const onDragOver = (ev) => {
      const dt = ev.dataTransfer;
      if (!transferLooksDroppable(dt)) return;
      ev.preventDefault();
      ev.stopPropagation();
      try { dt.dropEffect = 'copy'; } catch {}
      let count = 1;
      try {
        const n = Array.from(dt.items || []).filter((i) => i.kind === 'file').length;
        if (n > 1) count = n;
      } catch {}
      externalDragHover(ev.clientX, ev.clientY, { count });
      clearTimeout(dragDepthTimer);
      dragDepthTimer = setTimeout(() => externalDragHover(null), 600);
    };
    const onDragLeave = (ev) => {
      if (ev.relatedTarget && root.contains(ev.relatedTarget)) return;
      clearTimeout(dragDepthTimer);
      externalDragHover(null);
    };
    const onDrop = (ev) => {
      const dt = ev.dataTransfer;
      if (!dt) return;
      ev.preventDefault();
      ev.stopPropagation();
      clearTimeout(dragDepthTimer);
      const at = worldAtClientOrCenter(ev.clientX, ev.clientY);
      externalDragHover(null);
      state.boardActive = true;
      const payload = extractTransferPayload(dt);
      void ingest(payload, at);
    };
    root.addEventListener('dragenter', onDragOver);
    root.addEventListener('dragover', onDragOver);
    root.addEventListener('dragleave', onDragLeave);
    root.addEventListener('drop', onDrop);

    // ── Responsive width + stage resize ─────────────────────────────────────
    const updateResponsiveWidth = () => {
      if (state.destroyed) return;
      const w = root.clientWidth || hostEl.clientWidth || 0;
      const isNarrow = w > 0 && w <= 560;
      state.narrow = isNarrow;
      root.setAttribute('data-bd-narrow', isNarrow ? '1' : '0');
      if (els.moreBtn) els.moreBtn.hidden = false;
      if (state.cmd.open) positionCommandPalette();
      requestRender();
    };

    let ro = null;
    if (win.ResizeObserver) {
      ro = new win.ResizeObserver(() => updateResponsiveWidth());
      ro.observe(root);
      ro.observe(els.stage);
    }
    updateResponsiveWidth();

    // ── Boot ────────────────────────────────────────────────────────────────
    installRenderer(opts.renderer);
    syncBgSegUi();
    let ready=Promise.resolve(true);
    if (opts.initialData && opts.initialData.ok && !opts.initialData.loading) {
      ready=Promise.resolve(applyResolvedData(opts.initialData));
    } else if (typeof opts.onResolveBoard === 'function') {
      ready=refreshBoard();
    } else {
      syncTopbarUi();
      renderStageStateOverlay();
    }

    return {
      fitAll: () => fitAll({ save: true }),
      focusItem,
      autoArrange,
      resetLayout,
      refreshBoard,
      loadSiblings,
      flushSave,
      setAnnotMode,
      addDraftShape: (shape) => {
        if (!shape || !shape.type) return false;
        const beforeSnap = captureAnnotUndoSnapshot();
        state.draftShapes.push({
          id: shape.id || `bd_sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          color: shape.color || state.annotColor,
          ...shape,
        });
        pushAnnotUndo(beforeSnap);
        renderAnnotSvgOverlay();
        syncAnnotTrayUi();
        return true;
      },
      commitDraftToPending,
      sendPendingToAi,
      undoAnnotation,
      redoAnnotation,
      restoreSentAnnotation,
      restoreAllSentAnnotations,
      clearSentAnnotations,
      openCardContextMenu, openQuickLook, closeQuickLook, toggleLiveCard,
      selectKeys: (keys) => {
        state.selectedKeys = new Set((Array.isArray(keys) ? keys : []).filter((k) => itemIndex.has(k)));
        requestRender();
      },
      moveSelectedBy: (dxWorld, dyWorld) => moveSelectedBy(dxWorld, dyWorld),
      resizeItemTo: (key, nextW) => {
        const l = state.layoutMap[key];
        if (!l || l.locked) return false;
        pushBoardUndo();
        const aspect = l.w / Math.max(1, l.h);
        l.w = clamp(nextW, MIN_TILE_W, MAX_TILE_W);
        l.h = Math.max(24, l.w / aspect);
        state.freshKeys.delete(key);
        scheduleSave();
        requestRender();
        return true;
      },
      toggleItemLock,
      bringToFront,
      restoreItemAspect,
      setBgStyle: (style) => setBgStyle(style),
      toggleGray,
      alignSelected,
      showActualPixels,
      removeKeys,
      removeSelected,
      undoBoard,
      redoBoard,
      runCommand,
      openCommandPalette,
      closeCommandPalette,
      ready, dropPathsAt,
      importFilesAt,
      externalDragHover,
      isClientPointOverStage,
      getItemRect: (keyOrPath) => {
        const it = findItem(keyOrPath);
        const l = it ? state.layoutMap[it.key] : null;
        return l ? { key: it.key, path: it.path, x: l.x, y: l.y, w: l.w, h: l.h, z: l.z, locked: Boolean(l.locked) } : null;
      },
      clientToWorld: (x, y) => {
        const p = clientToWorld(x, y);
        return { x: p.x, y: p.y };
      },
      getState: () => {
        const ready = syncReadyAttr();
        return {
          sourceType: state.sourceType,
          sourcePath: state.sourcePath,
          itemCount: state.items.length,
          siblingCount: state.siblingCount,
          zoom: target.zoom,
          panX: target.panX,
          panY: target.panY,
          displayZoom: state.zoom,
          selectedKeys: Array.from(state.selectedKeys),
          itemKeys: state.items.map((it) => it.key),
          saveStatus: state.saveStatus,
          annotMode: state.annotMode,
          pendingCount: getPendingAnnotations().length,
          annotSendStatus: state.annotSendStatus,
          sentCount: getSentAnnotations().length,
          layoutDirty: state.layoutDirty,
          loadedFullCount: ready.full,
          texturesReady: ready.ready,
          renderer: renderer ? renderer.kind : 'none',
          bgStyle: state.bgStyle,
          grayscale: state.grayscale,
          extraCount: state.extraItems.length,
          extraPaths: state.extraItems.map((e) => e.path),
          removedKeys: state.removedKeys.slice(),
          loading:state.loading,quickLookPath:quick?.item?.path||'',livePath:live?.item?.path||'',
          commandOpen: state.cmd.open,
          commandRows: state.cmd.rows.map((r) => r.id || r.kind),
          boardUndoDepth: state.boardUndo.length,
          gpuBytes: renderer ? renderer.bytesUsed() : 0,
        };
      },
      destroy() {
        if (state.destroyed) return;
        if (state.layoutDirty) void flushSave();
        state.destroyed = true;
        closeQuickLook(false);closeLive();clearTimeout(searchTimer);previewInfo.clear();
        if (saveTimer) clearTimeout(saveTimer);
        clearTimeout(dragDepthTimer);
        if (rafId) {
          try {
            if (typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(rafId);
            else clearTimeout(rafId);
          } catch {}
          rafId = 0;
        }
        closeFloatingMenu();
        win.removeEventListener('keydown', onKeyDown, true);
        win.removeEventListener('keyup', onKeyUp, true);
        doc.removeEventListener('pointerdown', onDocPointerDownTrack, true);
        doc.removeEventListener('paste', onPaste, true);
        try { ro?.disconnect?.(); } catch {}
        decodeQueue.length = 0;
        uploadQueue.length = 0;
        try { renderer?.destroy?.(); } catch {}
        renderer = null;
        texState.clear();
        try { root.remove(); } catch {}
      },
    };
  }

  return {
    BOARD_ICONS,
    BOARD_COMMAND_SPECS,
    BG_STYLES,
    computeMasonryLayout,
    mergeLayoutWithItems,
    computeDropPlacement,
    buildBoardAnnotationPrompt,
    parsePathInput,
    isPathLikeInput,
    splitPathList,
    matchBoardCommands,
    normalizeBgStyle,
    mountImageBoard,
  };
});
