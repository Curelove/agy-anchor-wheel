// Unified Settings & Reactive Interactive Visual Guide Modal (shared by Mode 1 & Mode 2)
(function (root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./nav_shared.js') : root.AnchorWheelNavShared
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelSettingsModal = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const CARD_META = Object.freeze([
    {
      key: 'bilateral_wheel',
      title: '双侧分类轮盘',
      desc: '支持按住鼠标按键（可加修饰键避冲突）或按住自定义快捷键呼出：圆心固定为当前页，一侧回母页，另一侧按分类展开子页。',
    },
    {
      key: 'ae_tree',
      title: '竖向层级树',
      desc: '推荐快捷键呼出：纵向串联「祖父页 → 母页 → 当前页」，右侧排布各自子页；悬停点亮整条路径并显示内容预览，更多子项可展开查看。',
    },
    {
      key: 'classic_wheel',
      title: '母页分组轮盘',
      desc: '圆心固定为本组母页，周围扇区展示组内子页；按住触发键划选扇区或中心松手打开，移到圈外自动取消。',
    },
  ]);

  const FOOTER_HINTS = Object.freeze({
    modes: '仅当前查看通道所选的模式卡片全亮，悬停其余卡片可预览动态效果',
    categories: '按住分类左侧手柄上下拖动即可调整轮盘扇区顺序，上方图解实时同步',
    preview: '关闭任意预览总开关后，下属细项自动收起不占位；保存后立即全局生效',
    storage: '切换主题配色、轮盘动态与点击动效，进阶诊断与扩展组件按需展开',
    conflicts: '',
  });

  const CONFLICT_AREAS = Object.freeze([
    { id: 'all', label: '全部' },
    { id: 'interaction', label: '交互与按键' },
    { id: 'tabs', label: '标签与导览' },
    { id: 'preview', label: '内容预览' },
    { id: 'appearance', label: '外观与运行' },
  ]);

  const CONFLICT_AREA_LABELS = Object.freeze({
    interaction: '交互与按键',
    tabs: '标签与导览',
    preview: '内容预览',
    appearance: '外观与运行',
  });

  const CONFLICT_SEVERITY_LABELS = Object.freeze({
    confirmed: '明确冲突',
    potential: '可能冲突',
    notice: '轻度留意',
  });

  const MEDIA_HOTKEY_FIELDS = Object.freeze({
    mediaPlayPauseHotkey: { label: '播放 / 暂停', def: 'Space', seekBaseOnly: false, allowBareArrows: false, btnId: '#aw-sm-media-play-rec', resetId: '#aw-sm-media-play-reset', clearId: '#aw-sm-media-play-clear' },
    mediaSeekBackHotkey: { label: '快退', def: 'ArrowLeft', seekBaseOnly: true, allowBareArrows: true, btnId: '#aw-sm-media-seek-back-rec', resetId: '#aw-sm-media-seek-back-reset', clearId: '#aw-sm-media-seek-back-clear' },
    mediaSeekFwdHotkey: { label: '快进', def: 'ArrowRight', seekBaseOnly: true, allowBareArrows: true, btnId: '#aw-sm-media-seek-fwd-rec', resetId: '#aw-sm-media-seek-fwd-reset', clearId: '#aw-sm-media-seek-fwd-clear' },
    mediaFrameBackHotkey: { label: '上一帧', def: 'Comma', seekBaseOnly: false, allowBareArrows: true, btnId: '#aw-sm-media-frame-back-rec' },
    mediaFrameFwdHotkey: { label: '下一帧', def: 'Period', seekBaseOnly: false, allowBareArrows: true, btnId: '#aw-sm-media-frame-fwd-rec' },
    mediaFullscreenHotkey: { label: '全屏切换', def: '', seekBaseOnly: false, allowBareArrows: true, btnId: '#aw-sm-media-fs-key-rec' },
    mediaSpeedDownHotkey: { label: '降低倍速', def: '', seekBaseOnly: false, allowBareArrows: true, btnId: '#aw-sm-media-spd-down-rec' },
    mediaSpeedUpHotkey: { label: '提高倍速', def: '', seekBaseOnly: false, allowBareArrows: true, btnId: '#aw-sm-media-spd-up-rec' },
    mediaSpeedResetHotkey: { label: '恢复 1.0×', def: '', seekBaseOnly: false, allowBareArrows: true, btnId: '#aw-sm-media-spd-reset-rec' },
  });

  const DEFAULT_MAIN_LAYOUT_SLOTS = Object.freeze({
    top_left: 'collapse_left',
    mid_left: 'expand_right',
    bottom_left: 'toggle_overview',
    top_right: 'expand_left',
    bottom_right: 'collapse_right',
  });

  const MAIN_LAYOUT_SLOT_KEYS = Object.freeze(['top_left', 'mid_left', 'bottom_left', 'top_right', 'bottom_right']);

  const MAIN_LAYOUT_ACTION_OPTIONS = Object.freeze([
    { id: 'collapse_left', label: '收起左栏' },
    { id: 'expand_left', label: '展开左栏' },
    { id: 'toggle_left', label: '切换左栏' },
    { id: 'expand_right', label: '展开右栏' },
    { id: 'collapse_right', label: '收起右栏' },
    { id: 'toggle_right', label: '切换右栏' },
    { id: 'toggle_overview', label: '概览面板' },
    { id: 'none', label: '留空（无操作）' },
  ]);

  const VALID_MAIN_LAYOUT_ACTIONS = new Set(MAIN_LAYOUT_ACTION_OPTIONS.map((o) => o.id));
  const NON_SOUNDWAVE_THEMES = Object.freeze(['auto', 'obsidian', 'warm', 'crystal', 'alabaster']);
  const VALID_FS_SIDES = new Set(['bottom', 'top', 'left', 'right']);
  const LS_SOUNDWAVE_MAP_KEY = 'aw_soundwave_by_theme_v1';

  function normalizeFsSideValue(rawSide, rawMode) {
    if (VALID_FS_SIDES.has(rawSide)) return rawSide;
    if (rawMode === 'side_strip') return 'right';
    return 'bottom';
  }

  function normalizeFsModeFromSide(side) {
    return side === 'left' || side === 'right' ? 'side_strip' : 'bottom_bar';
  }

  function normalizeFsOffsetValue(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0.5;
    return Math.round(Math.max(0.08, Math.min(0.92, n)) * 1000) / 1000;
  }

  function normalizeFsOpacityValue(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0.92;
    const norm = n > 1.5 ? n / 100 : n;
    return Math.round(Math.max(0.35, Math.min(1.0, norm)) * 100) / 100;
  }

  function readLocalSoundwaveMap(win) {
    try {
      const raw = win?.localStorage?.getItem?.(LS_SOUNDWAVE_MAP_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeLocalSoundwaveMap(win, map) {
    try {
      if (win?.localStorage?.setItem && map && typeof map === 'object') {
        win.localStorage.setItem(LS_SOUNDWAVE_MAP_KEY, JSON.stringify(map));
      }
    } catch {}
  }

  function normalizeDraftSoundwaveByTheme(settings, win) {
    const out = { auto: false, obsidian: false, warm: false, crystal: false, alabaster: false };
    const fromSettings =
      settings?.wheelSoundwaveByTheme &&
      typeof settings.wheelSoundwaveByTheme === 'object' &&
      !Array.isArray(settings.wheelSoundwaveByTheme)
        ? settings.wheelSoundwaveByTheme
        : null;
    const fromLs = !fromSettings ? readLocalSoundwaveMap(win) : null;
    const src = fromSettings || fromLs;
    if (src) {
      for (const k of NON_SOUNDWAVE_THEMES) {
        if (typeof src[k] === 'boolean') out[k] = src[k];
      }
    } else if (
      settings &&
      settings.theme &&
      settings.theme !== 'soundwave' &&
      typeof settings.wheelSoundwaveEnabled === 'boolean'
    ) {
      const t = NON_SOUNDWAVE_THEMES.includes(settings.theme) ? settings.theme : 'auto';
      out[t] = settings.wheelSoundwaveEnabled;
    }
    return out;
  }

  function normalizeDraftLayoutSlots(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const out = {};
    for (const k of MAIN_LAYOUT_SLOT_KEYS) {
      out[k] = VALID_MAIN_LAYOUT_ACTIONS.has(src[k]) ? src[k] : DEFAULT_MAIN_LAYOUT_SLOTS[k];
    }
    return out;
  }

  function isDefaultLayoutSlots(slots) {
    const norm = normalizeDraftLayoutSlots(slots);
    return MAIN_LAYOUT_SLOT_KEYS.every((k) => norm[k] === DEFAULT_MAIN_LAYOUT_SLOTS[k]);
  }

  function buildLayoutSlotRowHtml(slotKey, dirLabel, currentVal) {
    const opts = MAIN_LAYOUT_ACTION_OPTIONS.map(
      (o) => `<option value="${o.id}" ${currentVal === o.id ? 'selected' : ''}>${o.label}</option>`
    ).join('');
    return `
      <label class="aw-layout-slot-row">
        <span class="aw-layout-slot-tag">${dirLabel}</span>
        <select class="aw-select aw-layout-slot-sel" data-aw-layout-slot="${slotKey}" aria-label="${dirLabel}扇区动作">${opts}</select>
      </label>
    `;
  }

  // ───────────────────────── Appearance Studio data (界面外观) ─────────────────────────
  const APPEAR_THEME_IDS = Object.freeze(['auto', 'soundwave', 'obsidian', 'warm', 'crystal', 'alabaster']);
  const MOTION_LEVELS = Object.freeze(['full', 'lite', 'off']);
  const DEFAULT_MOTION_BY_THEME = Object.freeze({
    auto: 'off',
    soundwave: 'full',
    obsidian: 'off',
    warm: 'off',
    crystal: 'off',
    alabaster: 'off',
  });
  const LS_MOTION_MAP_KEY = 'aw_motion_level_by_theme_v1';
  const LS_EFFECT_KEY = 'aw_wheel_dynamic_effect_v1';

  const THEME_META = Object.freeze([
    {
      id: 'auto',
      name: '跟随宿主',
      desc: '沿用 Antigravity 当前的明暗配色，宿主换肤时自动跟着变。',
      split: true,
      sw: { bg: '#15171d', bg2: '#f2f5f9', card: '#20232c', card2: '#ffffff', ring: '#363b49', ring2: '#cbd5e3', accent: '#669df6', accent2: '#3b7be8', ink: '#9296a6', ink2: '#7a879a' },
    },
    {
      id: 'soundwave',
      name: '音浪圆球',
      desc: '深海青底色配琥珀高光，专为动态轮盘调校的深色主题。',
      sw: { bg: '#0a1017', card: '#111c27', ring: '#24404f', accent: '#2ad6c6', accent2: '#f2a630', ink: '#9eb6c6' },
    },
    {
      id: 'obsidian',
      name: '深空黑曜',
      desc: '近黑底色配冷蓝点缀，层次干净，久看不累。',
      sw: { bg: '#0b0b0e', card: '#16171e', ring: '#2a3042', accent: '#669df6', accent2: '#b9dcff', ink: '#8f93a3' },
    },
    {
      id: 'warm',
      name: '暖炭玄岩',
      desc: '炭黑底色透一点暖棕，配陶土橙，夜里看更柔和。',
      sw: { bg: '#141413', card: '#1d1b19', ring: '#3d2f26', accent: '#d97757', accent2: '#f3bd52', ink: '#a39e93' },
    },
    {
      id: 'crystal',
      name: '白昼冷晶',
      desc: '冷白底色配宝石蓝，适合白天和浅色编辑器。',
      sw: { bg: '#eef3f9', card: '#ffffff', ring: '#d3dff0', accent: '#2563eb', accent2: '#0e54c2', ink: '#5b6b82' },
    },
    {
      id: 'alabaster',
      name: '暖白画册',
      desc: '米白纸张配赭石橙，像翻一本温润的画册。',
      sw: { bg: '#f3f0e8', card: '#fffdf9', ring: '#e4d9c8', accent: '#c25934', accent2: '#9e3014', ink: '#6b6257' },
    },
  ]);

  const FALLBACK_EFFECTS = Object.freeze([
    { id: 'soundwave', name: '音浪圆球', shortName: '音浪', desc: '轮盘边缘缠绕几层流动音浪，光标偏向哪边，哪边就涌起频谱峰尖，饱满有力。' },
    { id: 'tide', name: '潮汐涨落', shortName: '潮汐', desc: '几层潮水慢半拍地追着光标涨起，浪尖托着一颗小月亮，舒缓安静，适合长时间阅读。' },
    { id: 'strings', name: '琴弦拨响', shortName: '琴弦', desc: '边缘绷着四道细弦，光标靠近会把弦压弯，划过扇区分界时就地拨响，线条利落干净。' },
  ]);

  const MOTION_TIER_META = Object.freeze({
    full: {
      label: '丰富',
      hint: '完整效果：多层波形、柔和投影和细节全部开启，约 60 帧刷新，适合性能充裕的电脑。',
    },
    lite: {
      label: '轻巧',
      hint: '保留跟手的主波形，刷新降到约 30 帧，去掉投影和次要细节，处理器与显卡占用大约减半，适合轻薄本。',
    },
    off: {
      label: '关闭',
      hint: '轮盘以静态样式呈现，不消耗任何动画开销，功能和操作完全不变。',
    },
  });

  function getDynamicEffects() {
    const list = globalThis.AnchorWheelSoundwave?.DYNAMIC_EFFECTS;
    return Array.isArray(list) && list.length ? list : FALLBACK_EFFECTS;
  }

  function isPlainObject(v) {
    return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
  }

  function readLsJson(win, key) {
    try {
      const raw = win?.localStorage?.getItem?.(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function writeLsValue(win, key, value) {
    try {
      if (win?.localStorage?.setItem) {
        win.localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    } catch {}
  }

  function normalizeDraftEffect(settings, win) {
    const ids = getDynamicEffects().map((e) => e.id);
    if (ids.includes(settings?.wheelDynamicEffect)) return settings.wheelDynamicEffect;
    try {
      const fromLs = win?.localStorage?.getItem?.(LS_EFFECT_KEY);
      if (ids.includes(fromLs)) return fromLs;
    } catch {}
    return 'soundwave';
  }

  function normalizeDraftMotionLevels(settings, legacyByTheme, win) {
    const fromSettings = isPlainObject(settings?.wheelMotionLevelByTheme) ? settings.wheelMotionLevelByTheme : null;
    const fromLsRaw = !fromSettings ? readLsJson(win, LS_MOTION_MAP_KEY) : null;
    const src = fromSettings || (isPlainObject(fromLsRaw) ? fromLsRaw : {});
    const out = {};
    for (const t of APPEAR_THEME_IDS) {
      if (MOTION_LEVELS.includes(src[t])) out[t] = src[t];
      else if (t === 'soundwave') out[t] = 'full';
      else out[t] = legacyByTheme?.[t] ? 'full' : DEFAULT_MOTION_BY_THEME[t];
    }
    return out;
  }

  function polarXY(cx, cy, r, deg) {
    const rad = (deg * Math.PI) / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  }

  function fmtPt(p) {
    return `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
  }

  /** Builds a closed crest sheet path: outer radius R+h(deg) from d0..d1, back along radius R. */
  function crestSheetPath(cx, cy, R, d0, d1, hFn, steps = 28) {
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const d = d0 + ((d1 - d0) * i) / steps;
      out.push(polarXY(cx, cy, R + hFn(d), d));
    }
    const a = polarXY(cx, cy, R, d1);
    const b = polarXY(cx, cy, R, d0);
    return `M ${out.map(fmtPt).join(' L ')} L ${fmtPt(a)} A ${R} ${R} 0 0 0 ${fmtPt(b)} Z`;
  }

  function crestLinePath(cx, cy, R, d0, d1, hFn, steps = 28) {
    const out = [];
    for (let i = 0; i <= steps; i++) {
      const d = d0 + ((d1 - d0) * i) / steps;
      out.push(polarXY(cx, cy, R + hFn(d), d));
    }
    return `M ${out.map(fmtPt).join(' L ')}`;
  }

  /** Miniature theme swatch: a reading panel beside a tiny wheel wearing the theme's own dynamic crest. */
  function themeSwatchSvg(meta, level) {
    const c = meta.sw;
    const cx = 99;
    const cy = 34;
    const R = 21;
    const r = 7.5;
    const wCard = meta.split ? c.card2 : c.card;
    const wRing = meta.split ? c.ring2 : c.ring;
    const accent2 = c.accent2 || c.accent;
    const bg = meta.split
      ? `<path d="M0 0H86L54 68H0Z" fill="${c.bg}"/><path d="M86 0H132V68H54Z" fill="${c.bg2}"/>`
      : `<rect width="132" height="68" fill="${c.bg}"/>`;
    const panel = `
      <rect x="8" y="10" width="50" height="48" rx="6" fill="${c.card}" stroke="${c.ring}" stroke-width="0.8"/>
      <rect x="15" y="18" width="30" height="3.6" rx="1.8" fill="${c.ink}" opacity="0.92"/>
      <rect x="15" y="26" width="36" height="3" rx="1.5" fill="${c.ink}" opacity="0.5"/>
      <rect x="15" y="33" width="24" height="3" rx="1.5" fill="${c.ink}" opacity="0.5"/>
      <rect x="15" y="44" width="20" height="6" rx="3" fill="${c.accent}"/>`;
    const seps = [];
    for (let i = 0; i < 6; i++) {
      const d = -30 + i * 60;
      const p0 = polarXY(cx, cy, r + 1, d);
      const p1 = polarXY(cx, cy, R, d);
      seps.push(`<line x1="${p0[0].toFixed(1)}" y1="${p0[1].toFixed(1)}" x2="${p1[0].toFixed(1)}" y2="${p1[1].toFixed(1)}" stroke="${wRing}" stroke-width="1"/>`);
    }
    const w0 = polarXY(cx, cy, R, -30);
    const w1 = polarXY(cx, cy, R, 30);
    const w2 = polarXY(cx, cy, r + 1, 30);
    const w3 = polarXY(cx, cy, r + 1, -30);
    const wedge = `<path d="M ${fmtPt(w0)} A ${R} ${R} 0 0 1 ${fmtPt(w1)} L ${fmtPt(w2)} A ${r + 1} ${r + 1} 0 0 0 ${fmtPt(w3)} Z" fill="${c.accent}" opacity="0.3"/>`;
    let crest = '';
    if (level === 'full' || level === 'lite') {
      const amp = level === 'full' ? 5.2 : 3.4;
      const hFn = (d) => {
        const k = Math.cos((d * Math.PI) / 180);
        return 1.2 + amp * Math.max(0, k) ** 2 * (0.78 + 0.22 * Math.sin((d * Math.PI) / 18));
      };
      crest =
        `<path d="${crestSheetPath(cx, cy, R, -84, 84, hFn)}" fill="${c.accent}" opacity="${level === 'full' ? 0.34 : 0.22}"/>` +
        `<path d="${crestLinePath(cx, cy, R, -84, 84, hFn)}" fill="none" stroke="${accent2}" stroke-width="${level === 'full' ? 1.5 : 1.1}" stroke-linecap="round"/>`;
    }
    return `<svg class="aw-theme-swatch" viewBox="0 0 132 68" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      ${bg}${panel}
      ${crest}
      <circle cx="${cx}" cy="${cy}" r="${R}" fill="${wCard}" stroke="${wRing}" stroke-width="1"/>
      ${wedge}${seps.join('')}
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="${wCard}" stroke="${c.accent}" stroke-width="1.3"/>
      <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="${c.accent}" stroke-width="0.9" opacity="0.55"/>
    </svg>`;
  }

  /** Small honest glyph that shows the motion character of each dynamic effect. */
  function effectGlyphSvg(id) {
    const cx = 36;
    const cy = 36;
    const R = 19;
    let voice = '';
    if (id === 'tide') {
      const layers = [10, 6.6, 3.8];
      voice = layers
        .map((H, idx) => {
          const hFn = (d) => 1 + H * ((1 + Math.cos((d * Math.PI) / 180)) / 2) ** (2.4 + idx * 0.6);
          return `<path class="aw-g-fill" style="opacity:${[0.32, 0.55, 0.85][idx]}" d="${crestSheetPath(cx, cy, R, -150, 150, hFn, 40)}"/>`;
        })
        .join('');
      const m = polarXY(cx, cy, R + 8.6, 14);
      voice += `<circle class="aw-g-dot" cx="${m[0].toFixed(1)}" cy="${m[1].toFixed(1)}" r="2.4"/>`;
    } else if (id === 'strings') {
      const lines = [];
      for (let k = 0; k < 3; k++) {
        const pts = [];
        for (let i = 0; i <= 60; i++) {
          const d = (i / 60) * 360;
          const c = Math.max(0, Math.cos((d * Math.PI) / 180));
          const spread = 0.35 + 0.65 * c ** 2;
          pts.push(polarXY(cx, cy, R + 1.6 + (1.4 + 3.4 * k) * spread + (0.6 + 0.9 * k) * c ** 3, d));
        }
        lines.push(`<path class="aw-g-line" style="opacity:${[0.95, 0.7, 0.5][k]}" d="M ${pts.map(fmtPt).join(' L ')} Z"/>`);
      }
      const p0 = polarXY(cx, cy, R + 0.5, 0);
      const p1 = polarXY(cx, cy, R + 13.5, 0);
      voice = lines.join('') + `<line class="aw-g-pick" x1="${p0[0].toFixed(1)}" y1="${p0[1].toFixed(1)}" x2="${p1[0].toFixed(1)}" y2="${p1[1].toFixed(1)}"/>`;
    } else {
      const hFn = (d) => {
        const k = Math.max(0, Math.cos((d * Math.PI) / 180));
        return 1.4 + 8 * k ** 2 * (0.72 + 0.28 * Math.sin((d * Math.PI) / 14));
      };
      voice = `<path class="aw-g-fill" style="opacity:0.7" d="${crestSheetPath(cx, cy, R, -110, 110, hFn, 44)}"/>`;
      const ticks = [];
      for (let d = -45; d <= 45; d += 11.25) {
        const h = hFn(d);
        const a = polarXY(cx, cy, R + h + 1.2, d);
        const b = polarXY(cx, cy, R + h + 2.6 + 2.6 * Math.cos((d * Math.PI) / 180) ** 3, d);
        ticks.push(`<line class="aw-g-tick" x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}"/>`);
      }
      voice += ticks.join('');
    }
    return `<svg class="aw-effect-glyph-svg" viewBox="0 0 72 72" aria-hidden="true" focusable="false">
      ${voice}
      <circle class="aw-g-ring" cx="${cx}" cy="${cy}" r="${R}"/>
      <circle class="aw-g-hub" cx="${cx}" cy="${cy}" r="7"/>
    </svg>`;
  }

  function markOwned(el) {
    const S = Shared || globalThis.AnchorWheelNavShared;
    if (S?.markNode) return S.markNode(el);
    el.setAttribute('data-aw-owned', '1');
    el.setAttribute('data-omni-ignore', '1');
    el.setAttribute('data-prism-ignore', '1');
    return el;
  }

  // ───────────────────────── Live interactive mini-wheel preview ─────────────────────────
  const MINI_SECTORS = 6;
  const MINI_R_IN = 46;
  const MINI_R_OUT = 152;

  function miniSectorPath(rIn, rOut, a0, a1) {
    const gap = 1.6;
    const s = a0 + gap / 2;
    const e = a1 - gap / 2;
    const p = (r, deg) => polarXY(172, 172, r, deg - 90);
    const large = e - s > 180 ? 1 : 0;
    return `M ${fmtPt(p(rOut, s))} A ${rOut} ${rOut} 0 ${large} 1 ${fmtPt(p(rOut, e))} L ${fmtPt(p(rIn, e))} A ${rIn} ${rIn} 0 ${large} 0 ${fmtPt(p(rIn, s))} Z`;
  }

  /**
   * Mounts the REAL `mountWheelSoundwave` engine on a miniature wheel so users feel every effect,
   * theme and tier live before saving. Returns { update(), destroy() }; destroy cancels every rAF.
   */
  function createAppearancePreview(hostEl, cfg) {
    const doc = cfg.document;
    const win = doc.defaultView || globalThis;
    const wrap = hostEl?.querySelector?.('.aw-appear-stage-wrap');
    if (!wrap) return null;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const reduced = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

    const stage = markOwned(doc.createElement('div'));
    stage.className = 'aw-appear-stage';
    stage.setAttribute('data-aw-soundwave', '1');
    const svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 344 344');
    svg.setAttribute('class', 'aw-wheel-svg');
    svg.setAttribute('aria-hidden', 'true');
    const step = 360 / MINI_SECTORS;
    const sectorEls = [];
    for (let i = 0; i < MINI_SECTORS; i++) {
      const a0 = i * step - step / 2;
      const a1 = a0 + step;
      const pathEl = doc.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('d', miniSectorPath(MINI_R_IN + 4, MINI_R_OUT, a0, a1));
      pathEl.setAttribute('data-aw-a0', String(a0));
      pathEl.setAttribute('data-aw-a1', String(a1));
      pathEl.setAttribute('data-aw-gap', '1.6');
      pathEl.setAttribute('data-aw-rin', String(MINI_R_IN + 4));
      pathEl.setAttribute('data-aw-rout', String(MINI_R_OUT));
      pathEl.setAttribute('class', 'aw-wheel-sector');
      if (i === 4) pathEl.setAttribute('data-empty', '1');
      svg.appendChild(pathEl);
      sectorEls.push(pathEl);
    }
    const hubEl = doc.createElementNS(SVG_NS, 'circle');
    hubEl.setAttribute('cx', '172');
    hubEl.setAttribute('cy', '172');
    hubEl.setAttribute('r', String(MINI_R_IN));
    hubEl.setAttribute('class', 'aw-wheel-hub');
    svg.appendChild(hubEl);
    stage.appendChild(svg);
    wrap.appendChild(stage);

    let scale = 0.5;
    function syncScale() {
      const w = wrap.clientWidth || 220;
      // Crests never exceed rOuter + 20px (radius 192 of the 440 canvas), so 400px fits the full silhouette.
      scale = Math.max(0.34, Math.min(0.66, (w - 4) / 400));
      stage.style.setProperty('--aw-mini-scale', scale.toFixed(4));
    }
    syncScale();

    function applyTheme() {
      const raw = cfg.getThemeAttr?.() || '';
      if (raw) wrap.setAttribute('data-aw-theme', raw);
      else wrap.removeAttribute('data-aw-theme');
    }
    applyTheme();

    const SW = globalThis.AnchorWheelSoundwave;
    let inst = null;
    if (SW?.mountWheelSoundwave) {
      try {
        inst = SW.mountWheelSoundwave(stage, {
          document: doc,
          svgEl: svg,
          rInner: MINI_R_IN,
          rOuter: MINI_R_OUT,
          getScale: () => scale,
          getTheme: () => cfg.getPaletteTheme(),
          effectStyle: cfg.getEffect(),
          motionLevel: cfg.getLevel(),
        });
        inst?.setEffectStyle?.(cfg.getEffect());
        inst?.setMotionLevel?.(cfg.getLevel());
      } catch {
        inst = null;
      }
    }
    if (!inst) wrap.setAttribute('data-aw-static', '1');

    let destroyed = false;
    let ghostRaf = 0;
    let ghostTimer = 0;
    let ghostStart = 0;
    let userInside = false;

    function setActiveFromOffset(dx, dy) {
      const d = Math.hypot(dx, dy) / scale;
      let idx = -1;
      if (d > MINI_R_IN + 4 && d < MINI_R_OUT + 26) {
        const deg = (((Math.atan2(dy, dx) * 180) / Math.PI + 90) % 360 + 360) % 360;
        idx = Math.floor(((deg + step / 2) % 360) / step);
      }
      sectorEls.forEach((el, i) => {
        if (i === idx && el.getAttribute('data-empty') !== '1') el.setAttribute('data-active', '1');
        else el.removeAttribute('data-active');
      });
      if (d <= MINI_R_IN) hubEl.setAttribute('data-active', '1');
      else hubEl.removeAttribute('data-active');
    }

    function pointAt(dx, dy) {
      inst?.setPointerOffset?.(dx, dy);
      setActiveFromOffset(dx, dy);
    }

    function stopGhost() {
      if (ghostRaf) win.cancelAnimationFrame?.(ghostRaf);
      ghostRaf = 0;
      if (ghostTimer) win.clearTimeout(ghostTimer);
      ghostTimer = 0;
    }

    function ghostTick() {
      ghostRaf = 0;
      if (destroyed || userInside || !wrap.isConnected) return;
      const t = (Date.now() - ghostStart) / 1000;
      const ang = -Math.PI / 2 + t * 0.72;
      const rr = (0.6 + 0.32 * Math.sin(t * 0.83)) * MINI_R_OUT * scale;
      pointAt(Math.cos(ang) * rr, Math.sin(ang) * rr);
      ghostRaf = win.requestAnimationFrame(ghostTick);
    }

    function scheduleGhost(delayMs) {
      stopGhost();
      if (destroyed || reduced || !inst || cfg.getLevel() === 'off' || typeof win.requestAnimationFrame !== 'function') return;
      ghostTimer = win.setTimeout(() => {
        ghostTimer = 0;
        if (destroyed || userInside) return;
        ghostStart = Date.now();
        ghostRaf = win.requestAnimationFrame(ghostTick);
      }, delayMs);
    }

    function stageOffset(ev) {
      const r = wrap.getBoundingClientRect();
      return [ev.clientX - (r.left + r.width / 2), ev.clientY - (r.top + r.height / 2)];
    }

    const onMove = (ev) => {
      userInside = true;
      stopGhost();
      const [dx, dy] = stageOffset(ev);
      pointAt(dx, dy);
    };
    const onLeave = () => {
      userInside = false;
      pointAt(0, 0);
      scheduleGhost(900);
    };
    wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerdown', onMove);
    wrap.addEventListener('pointerleave', onLeave);

    let ro = null;
    if (typeof win.ResizeObserver === 'function') {
      ro = new win.ResizeObserver(() => syncScale());
      ro.observe(wrap);
    }

    scheduleGhost(320);

    return {
      update() {
        if (destroyed) return;
        applyTheme();
        const level = cfg.getLevel();
        wrap.setAttribute('data-level', level);
        inst?.setEffectStyle?.(cfg.getEffect());
        inst?.setMotionLevel?.(level);
        if (level === 'off') {
          stopGhost();
        } else if (!userInside && !ghostRaf && !ghostTimer) {
          scheduleGhost(200);
        }
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        stopGhost();
        try { ro?.disconnect(); } catch {}
        wrap.removeEventListener('pointermove', onMove);
        wrap.removeEventListener('pointerdown', onMove);
        wrap.removeEventListener('pointerleave', onLeave);
        try { inst?.destroy?.(); } catch {}
        inst = null;
        try { stage.remove(); } catch {}
      },
    };
  }

  // ───────────────────────── Unified custom optical select popover (aw-cselect) ─────────────────────────
  const CSELECT_CHEVRON =
    '<svg class="aw-cselect-chev" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4 6.2 8 10l4-3.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CSELECT_CHECK =
    '<svg class="aw-cselect-check" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3.5 8.4 6.6 11.4 12.5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let activeCselect = null;
  let cselectSeq = 1;

  function findPropDescriptor(el, prop) {
    let proto = Object.getPrototypeOf(el);
    while (proto) {
      const d = Object.getOwnPropertyDescriptor(proto, prop);
      if (d) return d;
      proto = Object.getPrototypeOf(proto);
    }
    return null;
  }

  /** Closes whichever custom select popover is open. Returns true when one was closed. */
  function closeAllCustomSelects() {
    if (!activeCselect) return false;
    try {
      activeCselect.close({ restoreFocus: false });
    } catch {
      activeCselect = null;
    }
    return true;
  }

  /**
   * Enhances a native <select> into a themed trigger + body-portal floating popover while keeping the
   * native element in the DOM (visually hidden). `.value` / `.selectedIndex` writes and standard
   * `change` events stay fully bidirectional, so existing listeners and programmatic updates keep working.
   */
  function enhanceSelect(selectEl, opts = {}) {
    if (!selectEl || String(selectEl.tagName).toUpperCase() !== 'SELECT') return null;
    if (selectEl.__awCselect) {
      selectEl.__awCselect.refresh();
      return selectEl.__awCselect;
    }
    if (selectEl.multiple || Number(selectEl.size) > 1 || selectEl.getAttribute('data-aw-cselect') === 'off') return null;

    const doc = selectEl.ownerDocument || document;
    const win = doc.defaultView || globalThis;
    const uid = cselectSeq++;
    const listId = `aw-cselect-list-${uid}`;
    const EventCtor = win.Event || Event;
    const reduced = Boolean(win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

    const trigger = markOwned(doc.createElement('button'));
    trigger.type = 'button';
    const keepClasses = Array.from(selectEl.classList).filter((c) => c !== 'aw-reactive-ctrl' && c !== 'aw-cselect-native');
    trigger.className = ['aw-cselect-trigger', ...keepClasses].join(' ');
    if (selectEl.style.width) trigger.style.width = selectEl.style.width;
    if (selectEl.style.minWidth) trigger.style.minWidth = selectEl.style.minWidth;
    if (selectEl.style.maxWidth) trigger.style.maxWidth = selectEl.style.maxWidth;
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-controls', listId);
    if (selectEl.id) trigger.setAttribute('data-aw-cselect-for', selectEl.id);
    const ariaLabel =
      selectEl.getAttribute('aria-label') ||
      selectEl.getAttribute('title') ||
      (selectEl.id && doc.querySelector?.(`label[for="${selectEl.id}"]`)?.textContent?.trim()) ||
      '';
    if (ariaLabel) trigger.setAttribute('aria-label', ariaLabel);
    trigger.innerHTML = `<span class="aw-cselect-label"></span>${CSELECT_CHEVRON}`;
    const labelEl = trigger.querySelector('.aw-cselect-label');

    const prevTabIndex = selectEl.getAttribute('tabindex');
    const prevAriaHidden = selectEl.getAttribute('aria-hidden');
    selectEl.classList.add('aw-cselect-native');
    selectEl.setAttribute('tabindex', '-1');
    selectEl.setAttribute('aria-hidden', 'true');
    selectEl.insertAdjacentElement('afterend', trigger);

    let pop = null;
    let listEl = null;
    let highlight = -1;
    let leavingTimer = 0;
    let motionToken = 0;

    function isSelectMotionActive() {
      if (reduced) return false;
      return Boolean(
        selectEl.closest?.('[data-aw-click-motion="1"]') ||
          trigger.closest?.('[data-aw-click-motion="1"]') ||
          opts.themeHost?.getAttribute?.('data-aw-click-motion') === '1' ||
          opts.themeHost?.closest?.('[data-aw-click-motion="1"]') ||
          doc.documentElement?.getAttribute?.('data-aw-click-motion') === '1'
      );
    }

    function selectedOption() {
      return selectEl.options[selectEl.selectedIndex] || null;
    }

    function refresh() {
      const opt = selectedOption();
      const text = opt ? String(opt.textContent || '').trim() : '';
      labelEl.textContent = text;
      trigger.title = text;
      trigger.disabled = Boolean(selectEl.disabled);
      trigger.hidden = Boolean(selectEl.hidden);
      if (pop) renderItems();
    }

    const valueDesc = findPropDescriptor(selectEl, 'value');
    const idxDesc = findPropDescriptor(selectEl, 'selectedIndex');
    try {
      if (valueDesc?.get && valueDesc?.set) {
        Object.defineProperty(selectEl, 'value', {
          configurable: true,
          enumerable: Boolean(valueDesc.enumerable),
          get() {
            return valueDesc.get.call(this);
          },
          set(v) {
            valueDesc.set.call(this, v);
            refresh();
          },
        });
      }
      if (idxDesc?.get && idxDesc?.set) {
        Object.defineProperty(selectEl, 'selectedIndex', {
          configurable: true,
          enumerable: Boolean(idxDesc.enumerable),
          get() {
            return idxDesc.get.call(this);
          },
          set(v) {
            idxDesc.set.call(this, v);
            refresh();
          },
        });
      }
    } catch {}

    let mo = null;
    if (typeof win.MutationObserver === 'function') {
      mo = new win.MutationObserver(() => refresh());
      mo.observe(selectEl, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'label', 'selected'] });
    }
    const onNativeChange = () => refresh();
    const onNativeFocus = () => {
      try { trigger.focus({ preventScroll: true }); } catch {}
    };
    selectEl.addEventListener('change', onNativeChange);
    selectEl.addEventListener('input', onNativeChange);
    selectEl.addEventListener('focus', onNativeFocus);

    function renderItems() {
      if (!listEl) return;
      listEl.innerHTML = '';
      const appendOption = (opt) => {
        const i = Array.prototype.indexOf.call(selectEl.options, opt);
        const item = markOwned(doc.createElement('div'));
        item.className = 'aw-cselect-opt';
        item.id = `${listId}-o${i}`;
        item.setAttribute('role', 'option');
        item.setAttribute('data-index', String(i));
        item.setAttribute('data-value', opt.value);
        const sel = i === selectEl.selectedIndex;
        item.setAttribute('aria-selected', sel ? 'true' : 'false');
        if (opt.disabled) item.setAttribute('aria-disabled', 'true');
        item.innerHTML = `<span class="aw-cselect-opt-label"></span>${CSELECT_CHECK}`;
        item.querySelector('.aw-cselect-opt-label').textContent = String(opt.textContent || '').trim();
        item.addEventListener('mousemove', () => {
          if (highlight !== i) {
            highlight = i;
            updateHighlight(false);
          }
        });
        item.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          choose(i);
        });
        listEl.appendChild(item);
      };
      for (const child of Array.from(selectEl.children)) {
        if (String(child.tagName).toUpperCase() === 'OPTGROUP') {
          const gl = doc.createElement('div');
          gl.className = 'aw-cselect-group';
          gl.textContent = child.getAttribute('label') || '';
          listEl.appendChild(gl);
          Array.from(child.children).forEach(appendOption);
        } else if (String(child.tagName).toUpperCase() === 'OPTION') {
          appendOption(child);
        }
      }
      updateHighlight(false);
    }

    function updateHighlight(scrollIntoView) {
      if (!listEl) return;
      let activeEl = null;
      listEl.querySelectorAll('.aw-cselect-opt').forEach((el) => {
        const on = Number(el.getAttribute('data-index')) === highlight;
        el.setAttribute('data-highlight', on ? '1' : '0');
        if (on) activeEl = el;
      });
      if (activeEl) {
        trigger.setAttribute('aria-activedescendant', activeEl.id);
        if (scrollIntoView) {
          try { activeEl.scrollIntoView({ block: 'nearest' }); } catch {}
        }
      } else {
        trigger.removeAttribute('aria-activedescendant');
      }
    }

    function moveHighlight(delta) {
      const n = selectEl.options.length;
      if (!n) return;
      let i = highlight < 0 ? selectEl.selectedIndex : highlight;
      for (let tries = 0; tries < n; tries++) {
        i = Math.max(0, Math.min(n - 1, i + delta));
        if (!selectEl.options[i]?.disabled) break;
        if ((delta > 0 && i === n - 1) || (delta < 0 && i === 0)) break;
      }
      if (selectEl.options[i] && !selectEl.options[i].disabled) {
        highlight = i;
        updateHighlight(true);
      }
    }

    function choose(i) {
      const opt = selectEl.options[i];
      if (!opt || opt.disabled) return;
      const changed = selectEl.selectedIndex !== i;
      selectEl.selectedIndex = i;
      close({ restoreFocus: true });
      if (changed) {
        selectEl.dispatchEvent(new EventCtor('input', { bubbles: true }));
        selectEl.dispatchEvent(new EventCtor('change', { bubbles: true }));
      }
    }

    function position() {
      if (!pop || !listEl) return;
      const r = trigger.getBoundingClientRect();
      const vw = win.innerWidth || doc.documentElement.clientWidth || 800;
      const vh = win.innerHeight || doc.documentElement.clientHeight || 600;
      const margin = 8;
      const gap = 6;
      if (r.bottom < 0 || r.top > vh || (r.width === 0 && r.height === 0)) {
        close({ restoreFocus: false });
        return;
      }
      pop.style.minWidth = `${Math.max(Math.round(r.width), 150)}px`;
      pop.style.maxWidth = `${Math.max(160, vw - margin * 2)}px`;
      listEl.style.maxHeight = 'none';
      const natural = Math.min(listEl.scrollHeight + 10, 340);
      const below = vh - r.bottom - margin - gap;
      const above = r.top - margin - gap;
      const placeBelow = below >= Math.min(natural, 220) || below >= above;
      const avail = Math.max(96, placeBelow ? below : above);
      const h = Math.min(natural, avail);
      listEl.style.maxHeight = `${Math.max(60, h - 10)}px`;
      const popW = pop.offsetWidth;
      const left = Math.max(margin, Math.min(r.left, vw - popW - margin));
      const top = placeBelow ? r.bottom + gap : Math.max(margin, r.top - gap - pop.offsetHeight);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
      pop.setAttribute('data-placement', placeBelow ? 'bottom' : 'top');
    }

    function stopKey(e) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
    }

    function onWinKeyDown(e) {
      if (!pop) return;
      const k = e.key;
      if (k === 'Escape') {
        stopKey(e);
        close({ restoreFocus: true });
      } else if (k === 'Tab') {
        close({ restoreFocus: false });
      } else if (k === 'ArrowDown' || k === 'ArrowUp') {
        stopKey(e);
        moveHighlight(k === 'ArrowDown' ? 1 : -1);
      } else if (k === 'Home' || k === 'End') {
        stopKey(e);
        highlight = k === 'Home' ? -1 : selectEl.options.length;
        moveHighlight(k === 'Home' ? 1 : -1);
      } else if (k === 'Enter' || k === ' ') {
        stopKey(e);
        if (highlight >= 0) choose(highlight);
        else close({ restoreFocus: true });
      }
    }

    function onDocPointerDown(e) {
      if (!pop) return;
      const t = e.target;
      if (pop.contains(t) || trigger.contains(t)) return;
      close({ restoreFocus: false });
    }

    function onScroll(e) {
      if (!pop) return;
      if (e.target && e.target !== doc && pop.contains(e.target)) return;
      position();
    }

    function onResize() {
      position();
    }

    function open() {
      if (trigger.disabled || selectEl.disabled || pop) return;
      if (activeCselect && activeCselect !== ctrl) activeCselect.close({ restoreFocus: false });
      motionToken += 1;
      if (leavingTimer) {
        win.clearTimeout(leavingTimer);
        leavingTimer = 0;
      }
      doc.querySelectorAll(`.aw-cselect-pop[data-aw-cselect-owner="${uid}"]`).forEach((n) => n.remove());
      pop = markOwned(doc.createElement('div'));
      pop.className = 'aw-cselect-pop';
      pop.id = listId;
      pop.setAttribute('role', 'listbox');
      pop.setAttribute('data-aw-cselect-owner', String(uid));
      if (ariaLabel) pop.setAttribute('aria-label', ariaLabel);
      const themeHost = selectEl.closest?.('[data-aw-theme]') || opts.themeHost || null;
      const themeVal = themeHost?.getAttribute?.('data-aw-theme') || doc.documentElement?.getAttribute?.('data-aw-theme') || '';
      if (themeVal) pop.setAttribute('data-aw-theme', themeVal);
      if (isSelectMotionActive()) {
        pop.setAttribute('data-aw-click-motion', '1');
        pop.setAttribute('data-aw-pop-open', '1');
      }
      pop.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      pop.addEventListener('click', (e) => e.stopPropagation());
      listEl = doc.createElement('div');
      listEl.className = 'aw-cselect-list';
      pop.appendChild(listEl);
      highlight = selectEl.selectedIndex;
      renderItems();
      try { trigger.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
      const fsEl = doc.fullscreenElement;
      const portalHost =
        fsEl && (fsEl.contains(trigger) || fsEl.contains(selectEl))
          ? fsEl
          : opts.portalRoot || doc.body || doc.documentElement;
      portalHost.appendChild(pop);
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('data-open', '1');
      activeCselect = ctrl;
      doc.addEventListener('pointerdown', onDocPointerDown, true);
      win.addEventListener('keydown', onWinKeyDown, true);
      win.addEventListener('resize', onResize);
      doc.addEventListener('scroll', onScroll, true);
      position();
      if (pop) updateHighlight(true);
    }

    function close({ restoreFocus = false } = {}) {
      if (!pop) return;
      doc.removeEventListener('pointerdown', onDocPointerDown, true);
      win.removeEventListener('keydown', onWinKeyDown, true);
      win.removeEventListener('resize', onResize);
      doc.removeEventListener('scroll', onScroll, true);
      const p = pop;
      const token = ++motionToken;
      pop = null;
      listEl = null;
      highlight = -1;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('data-open');
      trigger.removeAttribute('aria-activedescendant');
      if (activeCselect === ctrl) activeCselect = null;
      const animateOut = !reduced && p.getAttribute('data-aw-click-motion') === '1';
      if (!animateOut) {
        try { p.remove(); } catch {}
      } else {
        p.removeAttribute('data-aw-pop-open');
        p.setAttribute('data-leaving', '1');
        leavingTimer = win.setTimeout(() => {
          leavingTimer = 0;
          if (motionToken !== token) return;
          try { p.remove(); } catch {}
        }, 160);
      }
      if (restoreFocus) {
        try { trigger.focus({ preventScroll: true }); } catch {}
      }
    }

    trigger.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (pop) close({ restoreFocus: false });
      else open();
    });
    trigger.addEventListener('keydown', (e) => {
      if (pop) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        open();
      }
    });

    const ctrl = {
      selectEl,
      trigger,
      refresh,
      open,
      close,
      isOpen: () => Boolean(pop),
      destroy() {
        close({ restoreFocus: false });
        try { mo?.disconnect(); } catch {}
        selectEl.removeEventListener('change', onNativeChange);
        selectEl.removeEventListener('input', onNativeChange);
        selectEl.removeEventListener('focus', onNativeFocus);
        try {
          delete selectEl.value;
          delete selectEl.selectedIndex;
        } catch {}
        selectEl.classList.remove('aw-cselect-native');
        if (prevTabIndex === null) selectEl.removeAttribute('tabindex');
        else selectEl.setAttribute('tabindex', prevTabIndex);
        if (prevAriaHidden === null) selectEl.removeAttribute('aria-hidden');
        else selectEl.setAttribute('aria-hidden', prevAriaHidden);
        try { trigger.remove(); } catch {}
        delete selectEl.__awCselect;
      },
    };
    selectEl.__awCselect = ctrl;
    refresh();
    return ctrl;
  }

  /** Enhances every eligible <select> under rootEl (opt out per element with data-aw-cselect="off"). */
  function enhanceSelects(rootEl, opts = {}) {
    if (!rootEl?.querySelectorAll) return [];
    return Array.from(rootEl.querySelectorAll('select'))
      .map((s) => enhanceSelect(s, opts))
      .filter(Boolean);
  }

  function createSettingsModal(options = {}) {
    const doc = options.document || document;
    const mountRoot = options.mountRoot || doc.body;
    const S = Shared || globalThis.AnchorWheelNavShared;

    let backdropEl = null;
    let activeTab = 'modes';
    let activeCatPreview = 'bilateral'; // 'bilateral' | 'tree' (used on narrow screens)
    let focusChannel = 'middle'; // 'middle' | 'tab'
    let initialSavedTheme = 'auto';
    let draft = null;
    let editingRules = [];
    let currentCallbacks = null;
    let isRecordingHotkey = false;
    let isRecordingCloseAllHotkey = false;
    let isRecordingMediaHotkey = false;
    let hotkeyFeedback = '';
    let hotkeyFeedbackTimer = null;
    let closeAllHotkeyFeedback = '';
    let closeAllHotkeyFeedbackTimer = null;
    let mediaHotkeyFeedback = '';
    let mediaHotkeyFeedbackTimer = null;
    let presetFeedback = '';
    let presetFeedbackTone = '';
    let presetFeedbackTimer = null;
    let ffmpegPollTimer = null;
    let updateApplyPollTimer = null;
    let currentUpdateApplyState = null;
    let advTriggerExpanded = false;
    let moreMediaKeysExpanded = false;
    let mediaAdvExpanded = false;
    let docAdvExpanded = false;
    let storageAdvExpanded = false;
    let ffmpegFoldExpanded = false;
    let updateFoldExpanded = false;
    let evictedFoldExpanded = false;
    let recordingMediaKeyTarget = '';
    let savedAnnotSummary = null; // { total, missing, pending }
    let conflictReport = null;
    let conflictScanning = false;
    let conflictError = '';
    let conflictAreaFilter = 'all';
    let expandedConflictIds = new Set();
    let spineHasPlayedIntro = false;
    let previewCtrl = null;
    const lastOnLevelByTheme = {};

    function destroyPreview() {
      if (!previewCtrl) return;
      try { previewCtrl.destroy(); } catch {}
      previewCtrl = null;
    }

    function ensureMotionDraft(d) {
      if (!d) return;
      if (!isPlainObject(d.wheelSoundwaveByTheme)) {
        d.wheelSoundwaveByTheme = normalizeDraftSoundwaveByTheme(d, doc.defaultView);
      }
      if (!isPlainObject(d.wheelMotionLevelByTheme)) {
        d.wheelMotionLevelByTheme = normalizeDraftMotionLevels(d, d.wheelSoundwaveByTheme, doc.defaultView);
      }
      for (const t of APPEAR_THEME_IDS) {
        if (!MOTION_LEVELS.includes(d.wheelMotionLevelByTheme[t])) d.wheelMotionLevelByTheme[t] = DEFAULT_MOTION_BY_THEME[t];
      }
      const ids = getDynamicEffects().map((e) => e.id);
      if (!ids.includes(d.wheelDynamicEffect)) d.wheelDynamicEffect = 'soundwave';
    }

    function currentThemeLevel(d = draft) {
      if (!d) return 'off';
      ensureMotionDraft(d);
      return d.wheelMotionLevelByTheme[d.theme || 'auto'] || 'off';
    }

    /** Keeps legacy boolean fields 100% in sync with the per-theme 3-tier motion map. */
    function syncLegacyFromLevels(d = draft) {
      if (!d) return;
      ensureMotionDraft(d);
      for (const t of NON_SOUNDWAVE_THEMES) {
        d.wheelSoundwaveByTheme[t] = d.wheelMotionLevelByTheme[t] !== 'off';
      }
      d.wheelMotionLevel = currentThemeLevel(d);
      d.wheelSoundwaveEnabled = d.wheelMotionLevel !== 'off';
    }

    function setThemeLevel(themeId, level) {
      if (!draft || !MOTION_LEVELS.includes(level)) return;
      ensureMotionDraft(draft);
      const prev = draft.wheelMotionLevelByTheme[themeId];
      if (prev && prev !== 'off') lastOnLevelByTheme[themeId] = prev;
      draft.wheelMotionLevelByTheme[themeId] = level;
      syncLegacyFromLevels(draft);
    }

    function resolvePreviewThemeAttr() {
      const t = draft?.theme || 'auto';
      if (t !== 'auto') return t;
      return backdropEl?.getAttribute?.('data-aw-theme') || '';
    }

    function resolvePreviewPaletteTheme() {
      const attr = resolvePreviewThemeAttr();
      if (attr && attr !== 'auto') return attr;
      const hostTheme = currentCallbacks?.resolveHostTheme?.() || options.resolveHostTheme?.() || '';
      if (hostTheme && hostTheme !== 'auto') return hostTheme;
      const docTheme = doc.documentElement?.getAttribute?.('data-aw-theme') || '';
      if (docTheme && docTheme !== 'auto') return docTheme;
      const prefersLight = Boolean(doc.defaultView?.matchMedia?.('(prefers-color-scheme: light)')?.matches);
      return prefersLight ? 'crystal' : 'obsidian';
    }
    function clearHotkeyFeedback() {
      clearTimeout(hotkeyFeedbackTimer);
      hotkeyFeedbackTimer = null;
      hotkeyFeedback = '';
    }

    function setHotkeyFeedback(msg, modalEl) {
      clearTimeout(hotkeyFeedbackTimer);
      hotkeyFeedback = msg;
      updateLiveGuides(modalEl);
      if (msg) {
        hotkeyFeedbackTimer = setTimeout(() => {
          hotkeyFeedback = '';
          hotkeyFeedbackTimer = null;
          if (backdropEl) updateLiveGuides(backdropEl.querySelector('.aw-settings-modal'));
        }, 2600);
      }
    }

    function clearCloseAllHotkeyFeedback() {
      clearTimeout(closeAllHotkeyFeedbackTimer);
      closeAllHotkeyFeedbackTimer = null;
      closeAllHotkeyFeedback = '';
    }

    function setCloseAllHotkeyFeedback(msg, modalEl) {
      clearTimeout(closeAllHotkeyFeedbackTimer);
      closeAllHotkeyFeedback = msg;
      updateLiveGuides(modalEl);
      if (msg) {
        closeAllHotkeyFeedbackTimer = setTimeout(() => {
          closeAllHotkeyFeedback = '';
          closeAllHotkeyFeedbackTimer = null;
          if (backdropEl) updateLiveGuides(backdropEl.querySelector('.aw-settings-modal'));
        }, 2600);
      }
    }

    function stopHotkeyRecording(modalEl) {
      let changed = false;
      if (isRecordingHotkey) {
        isRecordingHotkey = false;
        clearHotkeyFeedback();
        changed = true;
      }
      if (isRecordingCloseAllHotkey) {
        isRecordingCloseAllHotkey = false;
        clearCloseAllHotkeyFeedback();
        changed = true;
      }
      if (isRecordingMediaHotkey || recordingMediaKeyTarget) {
        isRecordingMediaHotkey = false;
        recordingMediaKeyTarget = '';
        clearTimeout(mediaHotkeyFeedbackTimer);
        mediaHotkeyFeedbackTimer = null;
        mediaHotkeyFeedback = '';
        changed = true;
      }
      if (changed && modalEl) updateLiveGuides(modalEl);
    }

    function setMediaHotkeyFeedback(msg, modalEl) {
      clearTimeout(mediaHotkeyFeedbackTimer);
      mediaHotkeyFeedback = msg;
      updateLiveGuides(modalEl);
      if (msg) {
        mediaHotkeyFeedbackTimer = setTimeout(() => {
          mediaHotkeyFeedback = '';
          mediaHotkeyFeedbackTimer = null;
          if (backdropEl) updateLiveGuides(backdropEl.querySelector('.aw-settings-modal'));
        }, 2600);
      }
    }

    function clearFfmpegPoll() {
      if (ffmpegPollTimer) {
        clearTimeout(ffmpegPollTimer);
        ffmpegPollTimer = null;
      }
      if (updateApplyPollTimer) {
        clearTimeout(updateApplyPollTimer);
        updateApplyPollTimer = null;
      }
    }

    function clearPresetFeedback() {
      if (presetFeedbackTimer) {
        clearTimeout(presetFeedbackTimer);
        presetFeedbackTimer = null;
      }
      presetFeedback = '';
      presetFeedbackTone = '';
    }

    function close() {
      clearHotkeyFeedback();
      clearCloseAllHotkeyFeedback();
      clearTimeout(mediaHotkeyFeedbackTimer);
      mediaHotkeyFeedbackTimer = null;
      mediaHotkeyFeedback = '';
      clearPresetFeedback();
      clearFfmpegPoll();
      isRecordingHotkey = false;
      isRecordingCloseAllHotkey = false;
      isRecordingMediaHotkey = false;
      recordingMediaKeyTarget = '';
      closeAllCustomSelects();
      destroyPreview();
      if (!backdropEl) return;
      doc.removeEventListener('keydown', onKeyDown, true);
      try { backdropEl.remove(); } catch {}
      backdropEl = null;
      draft = null;
      editingRules = [];
      currentCallbacks = null;
    }

    function onKeyDown(ev) {
      if (!backdropEl) return;
      const modalEl = backdropEl.querySelector('.aw-settings-modal');
      if (isRecordingMediaHotkey || recordingMediaKeyTarget) {
        const targetField = recordingMediaKeyTarget || 'mediaPlayPauseHotkey';
        const fieldMeta = MEDIA_HOTKEY_FIELDS[targetField] || MEDIA_HOTKEY_FIELDS.mediaPlayPauseHotkey;
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        const res = S.eventToMediaHotkeyString
          ? S.eventToMediaHotkeyString(ev, {
              seekBaseOnly: Boolean(fieldMeta.seekBaseOnly),
              allowBareArrows: Boolean(fieldMeta.allowBareArrows),
            })
          : { ok: false, reason: 'unsupported' };
        if (res.ok && res.hotkey) {
          const navHk = S.normalizeHotkeyString ? S.normalizeHotkeyString(draft?.tabCustomHotkey || 'Tab') : (draft?.tabCustomHotkey || 'Tab');
          if (navHk && res.hotkey.toLowerCase() === navHk.toLowerCase()) {
            setMediaHotkeyFeedback(`与导览快捷键（${navHk}）冲突，请换用其他按键`, modalEl);
            return;
          }
          isRecordingMediaHotkey = false;
          recordingMediaKeyTarget = '';
          clearTimeout(mediaHotkeyFeedbackTimer);
          mediaHotkeyFeedbackTimer = null;
          mediaHotkeyFeedback = '';
          if (draft) {
            draft[targetField] = res.hotkey;
            draft.mediaShortcutsEnabled = true;
            if (targetField !== 'mediaPlayPauseHotkey') draft.mediaAuxShortcutsEnabled = true;
          }
          const scEn = modalEl?.querySelector('#aw-sm-media-shortcuts');
          if (scEn) scEn.checked = true;
          updateLiveGuides(modalEl);
          return;
        }
        if (res.reason === 'cancel') {
          stopHotkeyRecording(modalEl);
          return;
        }
        if (res.reason === 'modifier_only') {
          return;
        }
        setMediaHotkeyFeedback(
          fieldMeta.seekBaseOnly
            ? '快进退主键请按单个方向键、字母或标点键（不含修饰键，修饰键留作下方步进档位）'
            : '该按键暂不支持绑定（支持空格键 Space、方向键、字母键、功能键或组合键）',
          modalEl
        );
        return;
      }
      if (isRecordingCloseAllHotkey) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        const res = S.eventToHotkeyString ? S.eventToHotkeyString(ev) : { ok: false, reason: 'unsupported' };
        if (res.ok && res.hotkey) {
          isRecordingCloseAllHotkey = false;
          clearCloseAllHotkeyFeedback();
          if (draft) draft.closeAllTabsHotkey = res.hotkey;
          updateLiveGuides(modalEl);
          return;
        }
        if (res.reason === 'cancel') {
          stopHotkeyRecording(modalEl);
          return;
        }
        if (res.reason === 'modifier_only') {
          return;
        }
        if (res.reason === 'need_modifier') {
          setCloseAllHotkeyFeedback('请搭配 Alt / Ctrl / Shift 组合键（如 Alt+Shift+W），避免打字误关全部标签', modalEl);
          return;
        }
        setCloseAllHotkeyFeedback('该按键暂不支持绑定，请换用组合键或功能键', modalEl);
        return;
      }
      if (isRecordingHotkey) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        const res = S.eventToHotkeyString ? S.eventToHotkeyString(ev) : { ok: false, reason: 'unsupported' };
        if (res.ok && res.hotkey) {
          isRecordingHotkey = false;
          clearHotkeyFeedback();
          if (draft) {
            draft.tabCustomHotkey = res.hotkey;
            draft.tabTriggerEnabled = true;
          }
          focusChannel = 'tab';
          const tabEn = modalEl?.querySelector('#aw-sm-tab-en');
          if (tabEn) tabEn.checked = true;
          updateLiveGuides(modalEl);
          return;
        }
        if (res.reason === 'cancel') {
          stopHotkeyRecording(modalEl);
          return;
        }
        if (res.reason === 'modifier_only') {
          return;
        }
        if (res.reason === 'need_modifier') {
          setHotkeyFeedback('字母或空格键容易误触，请搭配 Alt / Ctrl / Shift，或改用 Tab / ` / F1-F12', modalEl);
          return;
        }
        setHotkeyFeedback('该按键暂不支持绑定，请换用常用功能键或组合键', modalEl);
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        close();
      }
    }

    function applyThemePreview(themeVal) {
      if (!backdropEl) return;
      if (themeVal && themeVal !== 'auto') {
        backdropEl.setAttribute('data-aw-theme', themeVal);
        return;
      }
      const hostTheme = currentCallbacks?.resolveHostTheme?.() || options.resolveHostTheme?.() || '';
      if (hostTheme && hostTheme !== 'auto') {
        backdropEl.setAttribute('data-aw-theme', hostTheme);
        return;
      }
      // When opened in 'auto' mode, inherit the active document theme directly without clobbering it.
      // Only synthesize a host fallback when previewing a switch BACK from a previously saved explicit theme.
      if (initialSavedTheme === 'auto' || !doc.documentElement?.hasAttribute?.('data-aw-theme')) {
        backdropEl.removeAttribute('data-aw-theme');
      } else {
        const prefersLight = Boolean(doc.defaultView?.matchMedia?.('(prefers-color-scheme: light)')?.matches);
        backdropEl.setAttribute('data-aw-theme', prefersLight ? 'crystal' : 'obsidian');
      }
    }

    function parseExtRaw(extRaw) {
      return Array.from(
        new Set(
          String(extRaw || '')
            .split(/[,;\s]+/)
            .map((x) => x.replace(/^\.+/, '').trim().toLowerCase())
            .filter((x) => x && /^[a-z0-9]{1,16}$/.test(x))
        )
      );
    }

    function compileValidRulesFromEditing() {
      const valid = [];
      const seen = new Set();
      for (let i = 0; i < editingRules.length && valid.length < 8; i++) {
        const r = editingRules[i];
        const label = String(r?.label || '').trim().slice(0, 12);
        if (!label || label === '其他') continue;
        const rawId = String(r?.id || `cat_${i + 1}`).toLowerCase().replace(/[^a-z0-9_-]/g, '');
        const id = rawId && rawId !== 'other' && !seen.has(rawId) ? rawId : `cat_${valid.length + 1}`;
        seen.add(id);
        valid.push({ id, label, extensions: parseExtRaw(r.extensionsRaw) });
      }
      return valid;
    }

    function getActiveCardKey() {
      if (!draft) return 'bilateral_wheel';
      if (focusChannel === 'tab') {
        return draft.tabTriggerEnabled !== false && draft.tabMode && draft.tabMode !== 'off'
          ? draft.tabMode
          : '';
      }
      return draft.middleMode && draft.middleMode !== 'off' ? draft.middleMode : '';
    }

    function syncDraftFromDom(modalEl) {
      if (!modalEl || !draft) return;
      const g = (sel) => modalEl.querySelector(sel);
      if (g('#aw-sm-middle')) draft.middleMode = g('#aw-sm-middle').value;
      const prevBtn = draft.wheelTriggerButton || 'middle';
      const prevMod = draft.wheelTriggerModifier || 'none';
      if (g('#aw-sm-trigger-btn')) draft.wheelTriggerButton = g('#aw-sm-trigger-btn').value;
      if (g('#aw-sm-trigger-mod')) draft.wheelTriggerModifier = g('#aw-sm-trigger-mod').value;
      if (draft.wheelTriggerButton === 'left' && draft.wheelTriggerModifier === 'none') {
        if (prevBtn !== 'left') {
          draft.wheelTriggerModifier = 'alt';
          if (g('#aw-sm-trigger-mod')) g('#aw-sm-trigger-mod').value = 'alt';
        } else if (prevMod !== 'none') {
          draft.wheelTriggerButton = 'middle';
          if (g('#aw-sm-trigger-btn')) g('#aw-sm-trigger-btn').value = 'middle';
        } else {
          draft.wheelTriggerModifier = 'alt';
          if (g('#aw-sm-trigger-mod')) g('#aw-sm-trigger-mod').value = 'alt';
        }
      }
      if (g('#aw-sm-pdir')) draft.parentDirection = g('#aw-sm-pdir').value;
      if (g('#aw-sm-main-layout-wheel')) draft.mainChatLayoutWheelEnabled = Boolean(g('#aw-sm-main-layout-wheel').checked);
      const slotSels = modalEl.querySelectorAll('.aw-layout-slot-sel[data-aw-layout-slot]');
      if (slotSels.length) {
        const nextSlots = normalizeDraftLayoutSlots(draft.mainChatLayoutSlots);
        slotSels.forEach((sel) => {
          const sk = sel.getAttribute('data-aw-layout-slot');
          if (sk && VALID_MAIN_LAYOUT_ACTIONS.has(sel.value)) nextSlots[sk] = sel.value;
        });
        draft.mainChatLayoutSlots = nextSlots;
      }
      if (g('#aw-sm-tab-en')) draft.tabTriggerEnabled = Boolean(g('#aw-sm-tab-en').checked);
      if (g('#aw-sm-tab-mode')) draft.tabMode = g('#aw-sm-tab-mode').value;
      if (g('#aw-sm-tab-close')) draft.tabCloseOnSelect = Boolean(g('#aw-sm-tab-close').checked);

      if (g('#aw-sm-scope')) draft.childSourceScope = g('#aw-sm-scope').value;
      if (g('#aw-sm-prev-en')) draft.hoverPreviewEnabled = Boolean(g('#aw-sm-prev-en').checked);
      if (g('#aw-sm-prev-delay')) draft.hoverPreviewDelayMs = Number(g('#aw-sm-prev-delay').value);
      if (g('#aw-sm-prev-anim') && !g('#aw-sm-prev-anim').disabled) {
        draft.videoPreviewAnimated = Boolean(g('#aw-sm-prev-anim').checked);
      }
      if (g('#aw-sm-video-wheel-zoom')) {
        draft.videoWheelZoomEnabled = Boolean(g('#aw-sm-video-wheel-zoom').checked);
      }
      if (g('#aw-sm-fs-side')) {
        const nextSide = normalizeFsSideValue(g('#aw-sm-fs-side').value);
        draft.videoFullscreenStripSide = nextSide;
        draft.videoFullscreenControlMode = normalizeFsModeFromSide(nextSide);
      }
      if (g('#aw-sm-fs-collapsed')) {
        draft.videoFullscreenToolbarCollapsed = Boolean(g('#aw-sm-fs-collapsed').checked);
      }
      if (g('#aw-sm-fs-pin')) {
        draft.videoFullscreenStripPinned = Boolean(g('#aw-sm-fs-pin').checked);
      }
      if (g('#aw-sm-fs-opacity')) {
        draft.videoFullscreenStripOpacity = normalizeFsOpacityValue(g('#aw-sm-fs-opacity').value);
      }
      if (g('#aw-sm-media-shortcuts')) {
        draft.mediaShortcutsEnabled = Boolean(g('#aw-sm-media-shortcuts').checked);
      }
      if (g('#aw-sm-media-aux-keys')) {
        draft.mediaAuxShortcutsEnabled = Boolean(g('#aw-sm-media-aux-keys').checked);
      }
      for (const [sel, key] of [
        ['#aw-sm-seek-base', 'mediaSeekStepBase'],
        ['#aw-sm-seek-shift', 'mediaSeekStepShift'],
        ['#aw-sm-seek-ctrl', 'mediaSeekStepCtrl'],
        ['#aw-sm-seek-alt', 'mediaSeekStepAlt'],
      ]) {
        const inp = g(sel);
        if (inp) {
          const rawStr = String(inp.value ?? '').trim();
          if (rawStr === '') draft[key] = 0;
          else {
            const n = Number(rawStr);
            if (Number.isFinite(n) && n >= 0) draft[key] = Math.min(3600, Math.round(n * 100) / 100);
          }
        }
      }
      if (g('#aw-sm-rich-doc')) draft.richDocPreviewEnabled = Boolean(g('#aw-sm-rich-doc').checked);
      if (g('#aw-sm-rich-strategy')) draft.richDocAutoStrategy = g('#aw-sm-rich-strategy').value;
      if (g('#aw-sm-rich-paper')) draft.richDocPaperMode = Boolean(g('#aw-sm-rich-paper').checked);
      if (g('#aw-sm-limit-width')) draft.sidebarPreviewLimitWidth = Boolean(g('#aw-sm-limit-width').checked);
      if (g('#aw-sm-media-en')) draft.mediaPreviewEnabled = Boolean(g('#aw-sm-media-en').checked);
      if (g('#aw-sm-media-strategy')) draft.mediaPreviewStrategy = g('#aw-sm-media-strategy').value;
      if (g('#aw-sm-media-quality')) draft.mediaPreviewQuality = g('#aw-sm-media-quality').value;
      if (g('#aw-sm-tab-ctx-menu')) draft.tabContextMenuEnabled = Boolean(g('#aw-sm-tab-ctx-menu').checked);
      if (g('#aw-sm-sel-menu')) draft.rightPaneSelectionMenuEnabled = Boolean(g('#aw-sm-sel-menu').checked);

      const ruleRows = modalEl.querySelectorAll('[data-aw-rule-idx]');
      if (ruleRows.length) {
        const nextEditing = [];
        ruleRows.forEach((row, i) => {
          const id = row.getAttribute('data-aw-rule-id') || `cat_${i + 1}`;
          const label = row.querySelector('.aw-sm-rule-label')?.value ?? '';
          const extensionsRaw = row.querySelector('.aw-sm-rule-exts')?.value ?? '';
          nextEditing.push({ id, label, extensionsRaw });
        });
        editingRules = nextEditing;
        const compiled = compileValidRulesFromEditing();
        if (compiled.length) draft.categoryRules = compiled;
      }

      if (g('#aw-sm-max')) draft.maxChildrenPerGroup = Math.max(1, Math.min(30, Number(g('#aw-sm-max').value || 6)));
      if (g('#aw-sm-fold')) draft.foldChildTabsInNativeBar = Boolean(g('#aw-sm-fold').checked);
      if (g('#aw-sm-preserve-tabs')) draft.preventPreviewTabOverwrite = Boolean(g('#aw-sm-preserve-tabs').checked);
      if (g('#aw-sm-auto')) draft.autoAnchorSummaryMd = Boolean(g('#aw-sm-auto').checked);
      if (g('#aw-sm-auto-update')) draft.autoCheckUpdates = Boolean(g('#aw-sm-auto-update').checked);
      if (g('#aw-sm-sectors')) draft.wheelSectors = Number(g('#aw-sm-sectors').value || 8);
      const prevTheme = draft.theme || 'auto';
      const themeSel = g('#aw-sm-theme');
      const swCheckbox = g('#aw-sm-soundwave');
      ensureMotionDraft(draft);
      // Legacy compat checkbox: on/off mirror of the current theme's motion tier (soundwave theme stays locked)
      const applyCompatCheckbox = (t) => {
        if (!swCheckbox || swCheckbox.disabled || t === 'soundwave') return;
        const on = draft.wheelMotionLevelByTheme[t] !== 'off';
        if (Boolean(swCheckbox.checked) !== on) {
          setThemeLevel(t, swCheckbox.checked ? lastOnLevelByTheme[t] || 'full' : 'off');
        }
      };
      if (themeSel) {
        const nextTheme = themeSel.value || 'auto';
        if (nextTheme !== prevTheme) {
          draft.theme = nextTheme;
          applyThemePreview(draft.theme);
          if (swCheckbox) {
            swCheckbox.disabled = nextTheme === 'soundwave';
            swCheckbox.checked = draft.wheelMotionLevelByTheme[nextTheme] !== 'off';
          }
        } else {
          applyThemePreview(draft.theme);
          applyCompatCheckbox(nextTheme);
        }
      } else {
        applyCompatCheckbox(prevTheme);
      }
      syncLegacyFromLevels(draft);
      if (g('#aw-sm-extra')) {
        draft.extraScanDirs = String(g('#aw-sm-extra').value || '')
          .split(/[,;\n]/)
          .map((x) => x.trim())
          .filter(Boolean);
      }
    }

    function updateLiveGuides(modalEl) {
      if (!modalEl || !draft) return;
      const activeKey = getActiveCardKey();
      const trigMeta = S.resolveWheelTriggerButton ? S.resolveWheelTriggerButton(draft) : { id: 'middle', shortLabel: '中键', label: '鼠标中键' };
      const hkRaw = draft.tabCustomHotkey || 'Tab';
      const hkDisplay = S.formatHotkeyLabel ? S.formatHotkeyLabel(hkRaw) : hkRaw;
      const otherMode =
        focusChannel === 'middle'
          ? (draft.tabTriggerEnabled !== false ? draft.tabMode : '')
          : draft.middleMode;
      const otherLabel = focusChannel === 'middle' ? `${hkDisplay} 已绑定` : `${trigMeta.shortLabel}已绑定`;

      modalEl.querySelectorAll('[data-aw-focus-ch]').forEach((btn) => {
        const ch = btn.getAttribute('data-aw-focus-ch');
        btn.setAttribute('data-active', ch === focusChannel ? '1' : '0');
        if (ch === 'middle') {
          btn.textContent = `鼠标呼出（${trigMeta.shortLabel}）`;
        } else if (ch === 'tab') {
          btn.textContent = `快捷键呼出（${hkDisplay}）`;
        }
      });

      const trigHint = modalEl.querySelector('#aw-sm-middle-label');
      if (trigHint) {
        const hasAsciiPrefix = /^[A-Za-z]/.test(trigMeta.label || '');
        trigHint.textContent = hasAsciiPrefix
          ? `按住 ${trigMeta.label} 呼出模式（松手即确认）`
          : `按住${trigMeta.label}呼出模式（松手即确认）`;
      }
      const trigSub = modalEl.querySelector('#aw-sm-trigger-btn-sub');
      if (trigSub) {
        if (trigMeta.id === 'left') {
          trigSub.textContent = `在空白处按住 ${trigMeta.label} 呼出（适配触控板与无中键设备；点链接仍保留原行为）`;
        } else if (trigMeta.modifier && trigMeta.modifier !== 'none') {
          trigSub.textContent = `按住 ${trigMeta.label} 呼出，完全避开 Quicker、鼠标手势与常规右键菜单`;
        } else if (trigMeta.id === 'right') {
          trigSub.textContent = '按住或拖动呼出轮盘；短按保留菜单，按住 Shift + 右键强制打开原生菜单';
        } else if (trigMeta.id === 'side_back' || trigMeta.id === 'side_forward') {
          trigSub.textContent = '在右侧栏按住对应侧键即呼出轮盘，另一颗侧键照常翻页';
        } else {
          trigSub.textContent = '默认中键按住呼出（与 Quicker 冲突时，可加修饰键或改用侧键 / 右键 / 下方快捷键）';
        }
      }

      const tabHold = draft.tabTriggerAction === 'hold';
      const recBtn = modalEl.querySelector('#aw-sm-hotkey-rec');
      if (recBtn) {
        recBtn.setAttribute('data-recording', isRecordingHotkey ? '1' : '0');
        recBtn.textContent = isRecordingHotkey ? '请按下按键…' : hkDisplay;
      }
      const resetBtn = modalEl.querySelector('#aw-sm-hotkey-reset');
      if (resetBtn) {
        resetBtn.hidden = hkRaw === 'Tab' || isRecordingHotkey;
      }
      const hkSub = modalEl.querySelector('#aw-sm-hotkey-sub');
      if (hkSub) {
        if (hotkeyFeedback) {
          hkSub.textContent = hotkeyFeedback;
          hkSub.setAttribute('data-tone', 'warn');
        } else if (isRecordingHotkey) {
          hkSub.textContent = '直接按下目标按键或组合键即可录入，按 Esc 取消录制';
          hkSub.setAttribute('data-tone', 'accent');
        } else if (tabHold) {
          hkSub.textContent = `按住 ${hkDisplay} 原地呼出，滑动光标选好目标后松开即打开（零鼠标按键冲突）`;
          hkSub.removeAttribute('data-tone');
        } else {
          hkSub.textContent = '点击右侧键帽直接按键录入（支持 Tab / ` / F1-F12 或修饰组合键）';
          hkSub.removeAttribute('data-tone');
        }
      }

      const closeAllRaw = typeof draft.closeAllTabsHotkey === 'string' ? draft.closeAllTabsHotkey.trim() : '';
      const closeAllDisp = closeAllRaw ? (S.formatHotkeyLabel ? S.formatHotkeyLabel(closeAllRaw) : closeAllRaw) : '未绑定';
      const closeAllRec = modalEl.querySelector('#aw-sm-closeall-rec');
      if (closeAllRec) {
        closeAllRec.setAttribute('data-recording', isRecordingCloseAllHotkey ? '1' : '0');
        closeAllRec.textContent = isRecordingCloseAllHotkey ? '请按下组合键…' : closeAllDisp;
      }
      const closeAllClear = modalEl.querySelector('#aw-sm-closeall-clear');
      if (closeAllClear) {
        closeAllClear.hidden = !closeAllRaw || isRecordingCloseAllHotkey;
      }
      const closeAllSub = modalEl.querySelector('#aw-sm-closeall-sub');
      if (closeAllSub) {
        if (closeAllHotkeyFeedback) {
          closeAllSub.textContent = closeAllHotkeyFeedback;
          closeAllSub.setAttribute('data-tone', 'warn');
        } else if (isRecordingCloseAllHotkey) {
          closeAllSub.textContent = '直接按下目标组合键即可录入（建议 Alt+Shift+W），按 Esc 取消';
          closeAllSub.setAttribute('data-tone', 'accent');
        } else if (closeAllRaw) {
          closeAllSub.textContent = `按 ${closeAllDisp} 一键关闭右侧全部标签页（存在未保存的就地编辑时自动跳过保护）`;
          closeAllSub.removeAttribute('data-tone');
        } else {
          closeAllSub.textContent = '可选：为「关闭全部标签页」绑定快捷键（右键标签页或点伴随条清理按钮随时可用）';
          closeAllSub.removeAttribute('data-tone');
        }
      }

      modalEl.querySelectorAll('[data-aw-tab-action]').forEach((btn) => {
        const val = btn.getAttribute('data-aw-tab-action');
        btn.setAttribute('data-active', (tabHold ? 'hold' : 'toggle') === val ? '1' : '0');
      });

      const sensId = trigMeta.sensitivity || 'balanced';
      const sensNames = { fast: '跟手', balanced: '均衡', safe: '防误触' };
      modalEl.querySelectorAll('[data-aw-sens]').forEach((btn) => {
        btn.setAttribute('data-active', btn.getAttribute('data-aw-sens') === sensId ? '1' : '0');
      });
      const advSummary = modalEl.querySelector('#aw-sm-adv-trigger-summary');
      const mainLayoutOn = Boolean(draft.mainChatLayoutWheelEnabled);
      if (advSummary) {
        advSummary.textContent = `进阶手势、防冲突与主对话布局轮盘（灵敏度：${sensNames[sensId] || '均衡'}${mainLayoutOn ? ' · 主对话轮盘已开启' : ''}）`;
      }
      const sensSub = modalEl.querySelector('#aw-sm-sens-sub');
      if (sensSub) {
        sensSub.textContent = `当前 ${trigMeta.shortLabel}：按住 ${trigMeta.holdMs}ms 或拖动 ${trigMeta.dragPx}px 即呼出`;
      }
      const mainLayoutSub = modalEl.querySelector('#aw-sm-main-layout-sub');
      if (mainLayoutSub) {
        const bareMiddle = trigMeta.id === 'middle' && (!trigMeta.modifier || trigMeta.modifier === 'none');
        mainLayoutSub.textContent = bareMiddle
          ? `在主对话空白处按住 ${trigMeta.shortLabel} 呼出 5 向布局轮盘（与右侧文档轮盘独立，自动避让输入框与按钮；使用中键将替代主对话中键自动滚屏，如需保留建议改用 Alt+右键或侧键）`
          : `在主对话空白处按住 ${trigMeta.shortLabel} 呼出 5 向布局轮盘（与右侧文档轮盘独立，自动避让输入框与按钮；仅原生窗口生效）`;
      }
      const mainLayoutMap = modalEl.querySelector('#aw-sm-main-layout-map');
      if (mainLayoutMap) {
        mainLayoutMap.hidden = !mainLayoutOn;
      }
      const layoutSlotsReset = modalEl.querySelector('#aw-sm-layout-slots-reset');
      if (layoutSlotsReset) {
        layoutSlotsReset.hidden = isDefaultLayoutSlots(draft.mainChatLayoutSlots);
      }
      const swCtrl = modalEl.querySelector('#aw-sm-soundwave');
      if (swCtrl) {
        swCtrl.disabled = draft.theme === 'soundwave';
        swCtrl.checked = currentThemeLevel() !== 'off';
      }
      refreshAppearanceStudio(modalEl);

      const focusHintEl = modalEl.querySelector('#aw-sm-focus-hint');
      if (focusHintEl) {
        focusHintEl.textContent = !activeKey
          ? '当前查看的呼出通道已关闭，点击下方任意卡片即可重新启用'
          : '点击卡片直接设为当前通道模式，悬停其余卡片可预览动态效果';
      }

      const bilateralUsed =
        draft.middleMode === 'bilateral_wheel' ||
        (draft.tabTriggerEnabled !== false && draft.tabMode === 'bilateral_wheel');
      const treeUsed =
        draft.middleMode === 'ae_tree' ||
        (draft.tabTriggerEnabled !== false && draft.tabMode === 'ae_tree');
      const classicUsed =
        draft.middleMode === 'classic_wheel' ||
        (draft.tabTriggerEnabled !== false && draft.tabMode === 'classic_wheel');

      // Conditional folding: truly collapse inactive sub-panels instead of leaving grayed walls!
      const mouseOff = draft.middleMode === 'off' && !draft.mainChatLayoutWheelEnabled;
      const subMouse = modalEl.querySelector('#aw-sm-sub-mouse');
      if (subMouse) subMouse.hidden = mouseOff;
      const trigRow = modalEl.querySelector('#aw-sm-row-trigger-btn');
      if (trigRow) trigRow.setAttribute('data-dim', mouseOff ? '1' : '0');
      const pdirRow = modalEl.querySelector('#aw-sm-row-pdir');
      if (pdirRow) pdirRow.hidden = !bilateralUsed;
      const secRow = modalEl.querySelector('#aw-sm-row-sectors');
      if (secRow) secRow.hidden = !classicUsed;

      const tabOff = draft.tabTriggerEnabled === false;
      const subTab = modalEl.querySelector('#aw-sm-sub-tab');
      if (subTab) subTab.hidden = tabOff;
      const tabCloseRow = modalEl.querySelector('#aw-sm-row-tab-close');
      if (tabCloseRow) tabCloseRow.hidden = tabOff || tabHold;

      const prevOff = draft.hoverPreviewEnabled === false;
      const ffmpegMissing = Boolean(currentCallbacks?.ffmpegStatus && currentCallbacks.ffmpegStatus.available === false);
      const subHover = modalEl.querySelector('#aw-sm-sub-hover');
      if (subHover) subHover.hidden = prevOff;
      modalEl.querySelector('#aw-sm-row-prev-delay')?.setAttribute('data-dim', prevOff ? '1' : '0');
      const prevAnimRow = modalEl.querySelector('#aw-sm-row-prev-anim');
      const prevAnimInput = modalEl.querySelector('#aw-sm-prev-anim');
      const prevAnimSub = modalEl.querySelector('#aw-sm-prev-anim-sub');
      if (prevAnimRow) prevAnimRow.setAttribute('data-dim', prevOff || ffmpegMissing ? '1' : '0');
      if (prevAnimInput) prevAnimInput.disabled = ffmpegMissing;
      if (prevAnimSub) {
        if (ffmpegMissing) {
          prevAnimSub.innerHTML =
            '需安装 FFmpeg 扩展组件后可用 <button type="button" class="aw-hotkey-reset" data-aw-jump-ffmpeg="1" style="margin-left:4px;pointer-events:auto">去一键安装</button>';
          prevAnimSub.querySelector('[data-aw-jump-ffmpeg="1"]')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            syncDraftFromDom(modalEl);
            activeTab = 'storage';
            ffmpegFoldExpanded = true;
            render();
            setTimeout(() => {
              backdropEl?.querySelector('#aw-sm-ffmpeg-group')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 40);
          });
        } else {
          prevAnimSub.textContent = '先秒出非黑帧截图，后台异步缓存压缩动态图';
        }
      }

      const docOff = draft.richDocPreviewEnabled === false;
      const subDoc = modalEl.querySelector('#aw-sm-sub-doc');
      if (subDoc) subDoc.hidden = docOff;

      const mediaOff = draft.mediaPreviewEnabled === false;
      const mediaScOff = mediaOff || draft.mediaShortcutsEnabled === false;
      const mediaAuxOff = mediaScOff || draft.mediaAuxShortcutsEnabled === false;
      const subMedia = modalEl.querySelector('#aw-sm-sub-media');
      if (subMedia) subMedia.hidden = mediaOff;
      const subMediaSc = modalEl.querySelector('#aw-sm-sub-media-shortcuts');
      if (subMediaSc) subMediaSc.hidden = mediaScOff;
      const subMediaAux = modalEl.querySelector('#aw-sm-sub-media-aux');
      if (subMediaAux) subMediaAux.hidden = mediaAuxOff;

      const fsOpVal = modalEl.querySelector('#aw-sm-fs-opacity-val');
      if (fsOpVal) fsOpVal.textContent = `${Math.round(normalizeFsOpacityValue(draft.videoFullscreenStripOpacity) * 100)}%`;

      // Sync all media hotkey buttons & seek unit badges
      const seekUnit = draft.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames';
      const unitTxt = seekUnit === 'seconds' ? '秒' : '帧';
      modalEl.querySelectorAll('[data-aw-seek-unit]').forEach((btn) => {
        const active = btn.getAttribute('data-aw-seek-unit') === seekUnit;
        btn.setAttribute('data-active', active ? '1' : '0');
      });
      modalEl.querySelectorAll('.aw-seek-unit-badge').forEach((el) => {
        el.textContent = unitTxt;
      });
      modalEl.querySelectorAll('.aw-seek-step-input').forEach((inp) => {
        inp.step = seekUnit === 'seconds' ? '0.5' : '1';
      });

      for (const [field, meta] of Object.entries(MEDIA_HOTKEY_FIELDS)) {
        const rawVal = typeof draft[field] === 'string' ? draft[field] : meta.def;
        const disp = S.formatMediaHotkeyLabel
          ? S.formatMediaHotkeyLabel(rawVal, { allowBareArrows: true })
          : rawVal || '已禁用';
        const isRecThis = Boolean((isRecordingMediaHotkey || recordingMediaKeyTarget) && (recordingMediaKeyTarget || 'mediaPlayPauseHotkey') === field);
        const recEl = modalEl.querySelector(meta.btnId);
        if (recEl) {
          recEl.setAttribute('data-recording', isRecThis ? '1' : '0');
          recEl.textContent = isRecThis ? '请按下按键…' : disp;
        }
        if (meta.resetId) {
          const rstEl = modalEl.querySelector(meta.resetId);
          if (rstEl) rstEl.hidden = rawVal === meta.def || isRecThis;
        }
        if (meta.clearId) {
          const clrEl = modalEl.querySelector(meta.clearId);
          if (clrEl) clrEl.hidden = !rawVal || isRecThis;
        }
      }

      const mSub = modalEl.querySelector('#aw-sm-media-play-sub');
      const mediaHkRaw = typeof draft.mediaPlayPauseHotkey === 'string' ? draft.mediaPlayPauseHotkey : 'Space';
      const activeRecField = isRecordingMediaHotkey || recordingMediaKeyTarget ? recordingMediaKeyTarget || 'mediaPlayPauseHotkey' : '';
      if (mSub) {
        if (mediaHotkeyFeedback) {
          mSub.textContent = mediaHotkeyFeedback;
          mSub.setAttribute('data-tone', 'warn');
        } else if (activeRecField) {
          const fm = MEDIA_HOTKEY_FIELDS[activeRecField];
          mSub.textContent = fm?.seekBaseOnly
            ? `正在录入「${fm.label}」主键：请按单个方向键或字母键，按 Esc 取消`
            : `正在录入「${fm?.label || '快捷键'}」：直接按下按键或组合键，按 Esc 取消`;
          mSub.setAttribute('data-tone', 'accent');
        } else if (!mediaHkRaw) {
          mSub.textContent = '当前已禁用播放/暂停快捷键；点击右侧键帽可重新录入或一键恢复空格';
          mSub.removeAttribute('data-tone');
        } else {
          mSub.textContent = '点击任意键帽可直接按键录入（支持 Space、方向键与组合键），Esc 取消';
          mSub.removeAttribute('data-tone');
        }
      }

      modalEl.querySelectorAll('[data-aw-guide-card]').forEach((card) => {
        const key = card.getAttribute('data-aw-guide-card');
        const isPrimary = key === activeKey;
        card.setAttribute('data-card-state', isPrimary ? 'active' : 'dimmed');
        card.setAttribute('aria-pressed', isPrimary ? 'true' : 'false');

        const chip = card.querySelector('.aw-guide-chip');
        if (chip) {
          if (isPrimary) {
            chip.textContent = focusChannel === 'middle' ? `${trigMeta.shortLabel}使用中` : `${hkDisplay} 使用中`;
            chip.setAttribute('data-tone', 'active');
            chip.hidden = false;
          } else if (key === otherMode && otherMode !== 'off') {
            chip.textContent = otherLabel;
            chip.setAttribute('data-tone', 'secondary');
            chip.hidden = false;
          } else {
            chip.hidden = true;
          }
        }

        const svgHost = card.querySelector('.aw-guide-svg-host');
        if (svgHost) svgHost.innerHTML = S.renderModeGuideSvg(key, draft);
      });

      // Live mini previews on categories tab (mark unused mode visibly so it never misleads)
      const catMini = modalEl.querySelector('#aw-sm-cat-live-preview');
      if (catMini) {
        catMini.setAttribute('data-narrow-active', activeCatPreview);
        const biCol = catMini.querySelector('[data-aw-mini-col="bilateral"]');
        const trCol = catMini.querySelector('[data-aw-mini-col="tree"]');
        if (biCol) {
          biCol.setAttribute('data-unused', bilateralUsed ? '0' : '1');
          biCol.innerHTML = S.renderModeGuideSvg('bilateral_wheel', draft);
        }
        if (trCol) {
          trCol.setAttribute('data-unused', treeUsed ? '0' : '1');
          trCol.innerHTML = S.renderModeGuideSvg('ae_tree', draft);
        }
      }
    }

    // ───────────── Appearance Studio (界面外观) ─────────────
    function themeBadgeFor(level) {
      if (level === 'full') return { text: '动态', tone: 'full' };
      if (level === 'lite') return { text: '轻巧', tone: 'lite' };
      return null;
    }

    function buildAppearanceStudioHtml(s) {
      ensureMotionDraft(s);
      const levels = s.wheelMotionLevelByTheme;
      const effects = getDynamicEffects();
      const themeOpts = THEME_META.map(
        (t) => `<option value="${t.id}" ${s.theme === t.id ? 'selected' : ''}>${t.name}</option>`
      ).join('');
      return `
        <div class="aw-settings-group aw-appear-studio" id="aw-sm-appearance">
          <div class="aw-settings-group-title">界面外观</div>
          <div class="aw-appear-layout">
            <div class="aw-appear-main">
              <div class="aw-appear-sub"><span>主题配色</span><em>点选即可实时预览，保存后全局生效</em></div>
              <div class="aw-theme-grid" role="radiogroup" aria-label="界面主题">
                ${THEME_META.map((t) => {
                  const lv = levels[t.id] || 'off';
                  const badge = themeBadgeFor(lv);
                  return `
                  <button type="button" class="aw-theme-card" role="radio" aria-checked="false" data-aw-theme-card="${t.id}" data-level="${lv}">
                    <span class="aw-theme-preview" data-swatch-level="${lv}">${themeSwatchSvg(t, lv)}</span>
                    <span class="aw-theme-meta">
                      <span class="aw-theme-name">
                        <span class="aw-theme-name-text">${t.name}</span>
                        <span class="aw-theme-tag" data-tone="${badge ? badge.tone : ''}" ${badge ? '' : 'hidden'}>${badge ? badge.text : ''}</span>
                      </span>
                      <span class="aw-theme-desc">${t.desc}</span>
                    </span>
                    <span class="aw-theme-check" aria-hidden="true">${CSELECT_CHECK}</span>
                  </button>`;
                }).join('')}
              </div>

              <div class="aw-motion-tier-row" id="aw-sm-row-panel-scope" data-dim="${(s.theme || 'auto') === 'auto' ? '1' : '0'}">
                <div class="aw-motion-tier-text">
                  <strong>插件预览着色范围</strong>
                  <span id="aw-sm-panel-scope-sub">手动指定深色或浅色主题时，控制插件预览界面的底色范围；跟随宿主时自动继承</span>
                </div>
                <div class="aw-tier-seg aw-tier-seg-2" role="radiogroup" aria-label="插件预览着色范围">
                  <button type="button" class="aw-tier-btn" role="radio" aria-checked="${(s.explicitThemePanelScope || 'controls_only') === 'controls_only' ? 'true' : 'false'}" data-aw-panel-scope="controls_only" data-active="${(s.explicitThemePanelScope || 'controls_only') === 'controls_only' ? '1' : '0'}" ${(s.theme || 'auto') === 'auto' ? 'disabled' : ''}>仅控件与卡片（默认）</button>
                  <button type="button" class="aw-tier-btn" role="radio" aria-checked="${s.explicitThemePanelScope === 'full_panel' ? 'true' : 'false'}" data-aw-panel-scope="full_panel" data-active="${s.explicitThemePanelScope === 'full_panel' ? '1' : '0'}" ${(s.theme || 'auto') === 'auto' ? 'disabled' : ''}>整页铺满</button>
                </div>
              </div>

              <div class="aw-appear-sub"><span>轮盘动态样式</span><em>三种动态共用同一套轮盘造型，只是律动方式不同</em></div>
              <div class="aw-effect-grid" role="radiogroup" aria-label="轮盘动态样式">
                ${effects.map((e) => `
                  <button type="button" class="aw-effect-card" role="radio" aria-checked="false" data-aw-effect-card="${e.id}">
                    <span class="aw-effect-glyph">${effectGlyphSvg(e.id)}</span>
                    <span class="aw-effect-meta">
                      <strong>${e.name}</strong>
                      <span>${e.desc}</span>
                    </span>
                  </button>`).join('')}
              </div>

              <div class="aw-motion-tier-row">
                <div class="aw-motion-tier-text">
                  <strong id="aw-sm-tier-label">动态强度</strong>
                  <span id="aw-sm-tier-explain"></span>
                </div>
                <div class="aw-tier-seg" role="radiogroup" aria-label="动态强度">
                  ${MOTION_LEVELS.map((lv) => `<button type="button" class="aw-tier-btn" role="radio" aria-checked="false" data-aw-motion-tier="${lv}">${MOTION_TIER_META[lv].label}</button>`).join('')}
                </div>
              </div>

              <div class="aw-motion-tier-row" id="aw-sm-row-click-motion">
                <div class="aw-motion-tier-text">
                  <strong>插件预览点击动效</strong>
                  <span>仅对插件预览界面生效（不影响 Antigravity 官方界面）；开启后在插件预览中显示更丰富的交互与展开动画，适合性能充裕的设备。</span>
                </div>
                <div class="aw-tier-seg aw-tier-seg-2" role="radiogroup" aria-label="插件预览点击动效">
                  <button type="button" class="aw-tier-btn" role="radio" aria-checked="${!s.uiClickMotionEnabled ? 'true' : 'false'}" data-aw-click-motion-opt="0" data-active="${!s.uiClickMotionEnabled ? '1' : '0'}">关闭</button>
                  <button type="button" class="aw-tier-btn" role="radio" aria-checked="${s.uiClickMotionEnabled ? 'true' : 'false'}" data-aw-click-motion-opt="1" data-active="${s.uiClickMotionEnabled ? '1' : '0'}">开启</button>
                </div>
              </div>
            </div>

            <div class="aw-appear-preview" aria-label="轮盘实时预览">
              <div class="aw-appear-stage-wrap" id="aw-sm-appear-stage"></div>
              <div class="aw-appear-caption">
                <strong id="aw-sm-appear-status"></strong>
                <span>把光标移到轮盘上，看看偏向不同方向时的动态</span>
              </div>
            </div>
          </div>
          <div class="aw-appear-compat" aria-hidden="true">
            <select id="aw-sm-theme" class="aw-select aw-reactive-ctrl" data-aw-cselect="off" tabindex="-1">${themeOpts}</select>
            <input type="checkbox" id="aw-sm-soundwave" class="aw-reactive-ctrl" tabindex="-1" ${currentThemeLevel(s) !== 'off' ? 'checked' : ''} ${s.theme === 'soundwave' ? 'disabled' : ''} />
          </div>
        </div>
      `;
    }

    function refreshAppearanceStudio(modalEl) {
      const studio = modalEl?.querySelector?.('#aw-sm-appearance');
      if (!studio || !draft) return;
      ensureMotionDraft(draft);
      const theme = draft.theme || 'auto';
      const levels = draft.wheelMotionLevelByTheme;
      const level = levels[theme] || 'off';
      const effect = draft.wheelDynamicEffect;
      const themeMeta = THEME_META.find((t) => t.id === theme) || THEME_META[0];
      const effectMeta = getDynamicEffects().find((e) => e.id === effect) || getDynamicEffects()[0];

      studio.setAttribute('data-level', level);
      studio.querySelectorAll('[data-aw-theme-card]').forEach((card) => {
        const id = card.getAttribute('data-aw-theme-card');
        const on = id === theme;
        card.setAttribute('aria-checked', on ? 'true' : 'false');
        card.setAttribute('data-active', on ? '1' : '0');
        card.tabIndex = on ? 0 : -1;
        const lv = levels[id] || 'off';
        card.setAttribute('data-level', lv);
        const tag = card.querySelector('.aw-theme-tag');
        const badge = themeBadgeFor(lv);
        if (tag) {
          tag.hidden = !badge;
          tag.textContent = badge ? badge.text : '';
          tag.setAttribute('data-tone', badge ? badge.tone : '');
        }
        const pv = card.querySelector('.aw-theme-preview');
        if (pv && pv.getAttribute('data-swatch-level') !== lv) {
          const meta = THEME_META.find((t) => t.id === id);
          if (meta) {
            pv.innerHTML = themeSwatchSvg(meta, lv);
            pv.setAttribute('data-swatch-level', lv);
          }
        }
      });
      studio.querySelectorAll('[data-aw-effect-card]').forEach((card) => {
        const on = card.getAttribute('data-aw-effect-card') === effect;
        card.setAttribute('aria-checked', on ? 'true' : 'false');
        card.setAttribute('data-active', on ? '1' : '0');
        card.setAttribute('data-dim', level === 'off' ? '1' : '0');
        card.tabIndex = on ? 0 : -1;
      });
      studio.querySelectorAll('[data-aw-motion-tier]').forEach((btn) => {
        const on = btn.getAttribute('data-aw-motion-tier') === level;
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        btn.setAttribute('data-active', on ? '1' : '0');
        btn.tabIndex = on ? 0 : -1;
      });
      const tierLabel = studio.querySelector('#aw-sm-tier-label');
      if (tierLabel) tierLabel.textContent = `动态强度（${themeMeta.name}）`;
      const explain = studio.querySelector('#aw-sm-tier-explain');
      if (explain) {
        explain.textContent = `${MOTION_TIER_META[level].hint}每个主题会分别记住自己的强度。`;
      }
      const status = studio.querySelector('#aw-sm-appear-status');
      if (status) {
        status.textContent =
          level === 'off'
            ? `${themeMeta.name} · 动态已关闭`
            : `${themeMeta.name} · ${effectMeta.name} · ${MOTION_TIER_META[level].label}`;
      }
      const isAutoTheme = theme === 'auto';
      const scopeVal = draft.explicitThemePanelScope === 'full_panel' ? 'full_panel' : 'controls_only';
      const scopeRow = studio.querySelector('#aw-sm-row-panel-scope');
      if (scopeRow) scopeRow.setAttribute('data-dim', isAutoTheme ? '1' : '0');
      const scopeSub = studio.querySelector('#aw-sm-panel-scope-sub');
      if (scopeSub) {
        scopeSub.textContent = isAutoTheme
          ? '当前主题为「跟随宿主」，插件预览界面自动继承宿主明暗底色'
          : '手动指定深色或浅色主题时，控制插件预览界面的底色范围；跟随宿主时自动继承';
      }
      studio.querySelectorAll('[data-aw-panel-scope]').forEach((btn) => {
        const val = btn.getAttribute('data-aw-panel-scope');
        const on = val === scopeVal;
        btn.disabled = isAutoTheme;
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        btn.setAttribute('data-active', on ? '1' : '0');
      });
      const clickMotionOn = Boolean(draft.uiClickMotionEnabled);
      studio.querySelectorAll('[data-aw-click-motion-opt]').forEach((btn) => {
        const on = (btn.getAttribute('data-aw-click-motion-opt') === '1') === clickMotionOn;
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        btn.setAttribute('data-active', on ? '1' : '0');
      });
      if (modalEl) {
        if (clickMotionOn) modalEl.setAttribute('data-aw-click-motion', '1');
        else modalEl.removeAttribute('data-aw-click-motion');
      }
      if (backdropEl) {
        if (clickMotionOn) backdropEl.setAttribute('data-aw-click-motion', '1');
        else backdropEl.removeAttribute('data-aw-click-motion');
      }
      previewCtrl?.update();
    }

    function bindAppearanceStudio(modalEl) {
      const studio = modalEl.querySelector('#aw-sm-appearance');
      if (!studio) return;

      const pickTheme = (id) => {
        const sel = modalEl.querySelector('#aw-sm-theme');
        if (!sel || !THEME_META.some((t) => t.id === id)) return;
        if (sel.value !== id) {
          sel.value = id;
          sel.dispatchEvent(new (doc.defaultView?.Event || Event)('change', { bubbles: true }));
        } else {
          updateLiveGuides(modalEl);
        }
      };
      const pickEffect = (id) => {
        if (!draft) return;
        syncDraftFromDom(modalEl);
        draft.wheelDynamicEffect = id;
        if (currentThemeLevel() === 'off') setThemeLevel(draft.theme || 'auto', lastOnLevelByTheme[draft.theme || 'auto'] || 'full');
        syncLegacyFromLevels(draft);
        updateLiveGuides(modalEl);
      };
      const pickTier = (lv) => {
        if (!draft) return;
        syncDraftFromDom(modalEl);
        setThemeLevel(draft.theme || 'auto', lv);
        updateLiveGuides(modalEl);
      };

      // Roving arrow-key navigation within each radiogroup
      const roving = (selector, attr, pick) => {
        const items = Array.from(studio.querySelectorAll(selector));
        items.forEach((el, idx) => {
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            stopHotkeyRecording(modalEl);
            pick(el.getAttribute(attr));
          });
          el.addEventListener('keydown', (e) => {
            const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
            if (!dir) return;
            e.preventDefault();
            e.stopPropagation();
            const next = items[(idx + dir + items.length) % items.length];
            pick(next.getAttribute(attr));
            next.focus();
          });
        });
      };
      roving('[data-aw-theme-card]', 'data-aw-theme-card', pickTheme);
      roving('[data-aw-effect-card]', 'data-aw-effect-card', pickEffect);
      roving('[data-aw-motion-tier]', 'data-aw-motion-tier', pickTier);

      studio.querySelectorAll('[data-aw-panel-scope]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (btn.disabled || !draft) return;
          stopHotkeyRecording(modalEl);
          syncDraftFromDom(modalEl);
          const v = btn.getAttribute('data-aw-panel-scope');
          draft.explicitThemePanelScope = v === 'full_panel' ? 'full_panel' : 'controls_only';
          updateLiveGuides(modalEl);
        });
      });
      studio.querySelectorAll('[data-aw-click-motion-opt]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!draft) return;
          stopHotkeyRecording(modalEl);
          syncDraftFromDom(modalEl);
          draft.uiClickMotionEnabled = btn.getAttribute('data-aw-click-motion-opt') === '1';
          updateLiveGuides(modalEl);
        });
      });

      destroyPreview();
      previewCtrl = createAppearancePreview(studio.querySelector('.aw-appear-preview'), {
        document: doc,
        getThemeAttr: () => resolvePreviewThemeAttr(),
        getPaletteTheme: () => resolvePreviewPaletteTheme(),
        getEffect: () => draft?.wheelDynamicEffect || 'soundwave',
        getLevel: () => currentThemeLevel(),
      });
      refreshAppearanceStudio(modalEl);
    }

    function setPresetFeedback(msg, tone, modalEl) {
      clearPresetFeedback();
      presetFeedback = String(msg || '');
      presetFeedbackTone = tone || '';
      const el = modalEl?.querySelector?.('#aw-sm-preset-feedback');
      if (el) {
        el.textContent = presetFeedback;
        el.hidden = !presetFeedback;
        if (presetFeedbackTone) el.setAttribute('data-tone', presetFeedbackTone);
        else el.removeAttribute('data-tone');
      }
      if (presetFeedback) {
        presetFeedbackTimer = setTimeout(() => {
          presetFeedback = '';
          presetFeedbackTone = '';
          presetFeedbackTimer = null;
          const fb = backdropEl?.querySelector?.('#aw-sm-preset-feedback');
          if (fb) {
            fb.textContent = '';
            fb.hidden = true;
          }
        }, 2800);
      }
    }

    function buildPresetBarHtml() {
      const presets = Array.isArray(S.PRESET_CATEGORY_TEMPLATES) ? S.PRESET_CATEGORY_TEMPLATES : [];
      if (!presets.length) return '';
      const chips = presets
        .map((p) => {
          const st = S.computePresetCategoryStatus
            ? S.computePresetCategoryStatus(editingRules, p)
            : { status: 'missing', missingExts: p.extensions || [] };
          if (st.status === 'complete') {
            return `<button type="button" class="aw-preset-chip" data-aw-preset-id="${S.esc(p.id)}" data-state="complete" disabled title="已完整包含 ${S.esc(p.label)} 预设扩展名">✓ ${S.esc(p.label)}</button>`;
          }
          if (st.status === 'partial') {
            const missPreview = st.missingExts.slice(0, 8).join(', ') + (st.missingExts.length > 8 ? ` 等 ${st.missingExts.length} 项` : '');
            return `<button type="button" class="aw-preset-chip" data-aw-preset-id="${S.esc(p.id)}" data-state="partial" title="无损补全缺失扩展名：${S.esc(missPreview)}">${S.esc(p.label)} · 补全</button>`;
          }
          const extPreview = (p.extensions || []).slice(0, 8).join(', ');
          return `<button type="button" class="aw-preset-chip" data-aw-preset-id="${S.esc(p.id)}" data-state="missing" title="一键添加「${S.esc(p.label)}」分类（${S.esc(extPreview)}…）">+ ${S.esc(p.label)}</button>`;
        })
        .join('');
      return `
        <div class="aw-preset-head">
          <span class="aw-preset-title">快速添加预设</span>
          <span class="aw-preset-feedback" id="aw-sm-preset-feedback" ${presetFeedback ? '' : 'hidden'} ${presetFeedbackTone ? `data-tone="${S.esc(presetFeedbackTone)}"` : ''}>${S.esc(presetFeedback)}</span>
        </div>
        <div class="aw-preset-list">${chips}</div>
      `;
    }

    function bindPresetBarEvents(modalEl) {
      const bar = modalEl?.querySelector?.('#aw-sm-preset-bar');
      if (!bar) return;
      bar.querySelectorAll('[data-aw-preset-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (btn.disabled) return;
          syncDraftFromDom(modalEl);
          const pid = btn.getAttribute('data-aw-preset-id');
          if (!pid || !S.applyPresetCategoryToRules) return;
          const res = S.applyPresetCategoryToRules(editingRules, pid, { maxRules: 8 });
          if (!res.ok) {
            if (res.reason === 'max_reached') {
              setPresetFeedback('已满 8 个自定义分类，请先删减一类后再添加', 'warn', modalEl);
            }
            return;
          }
          editingRules = res.rules.map((r) => ({
            id: r.id,
            label: r.label,
            extensionsRaw: (r.extensions || []).join(', '),
          }));
          const compiled = compileValidRulesFromEditing();
          if (compiled.length && draft) draft.categoryRules = compiled;
          const presetObj = (S.PRESET_CATEGORY_TEMPLATES || []).find((p) => p.id === pid);
          if (res.mode === 'added') {
            const stripNote = res.strippedCount > 0 ? `，已自动从已有分类剔除 ${res.strippedCount} 个重复扩展名` : '';
            setPresetFeedback(`已添加「${presetObj?.label || pid}」${stripNote}`, '', modalEl);
          } else if (res.mode === 'completed') {
            setPresetFeedback(`已为「${presetObj?.label || pid}」无损补全 ${res.addedExts.length} 个扩展名`, '', modalEl);
          }
          renderCategoryRulesDom(modalEl, { focusLast: false });
        });
      });
    }

    function renderPresetBarDom(modalEl) {
      const bar = modalEl?.querySelector?.('#aw-sm-preset-bar');
      if (!bar) return;
      bar.innerHTML = buildPresetBarHtml();
      bindPresetBarEvents(modalEl);
    }

    function buildCategoryRuleRowsHtml() {
      const canDel = editingRules.length > 1;
      const canReorder = editingRules.length > 1;
      return (
        editingRules
          .map(
            (r, i) => `
          <div class="aw-rule-row" data-aw-rule-idx="${i}" data-aw-rule-id="${S.esc(r.id)}">
            <button type="button" class="aw-rule-drag-handle" data-drag-idx="${i}" aria-label="拖动调整分类顺序" title="按住上下拖动调整轮盘分类顺序（或按 Alt+↑ / Alt+↓）" ${canReorder ? '' : 'disabled'}>${S.ICONS.grip || '⋮⋮'}</button>
            <input type="text" class="aw-input aw-sm-rule-label aw-reactive-ctrl" value="${S.esc(r.label)}" maxlength="12" placeholder="分类名" />
            <input type="text" class="aw-input aw-sm-rule-exts aw-reactive-ctrl" value="${S.esc(r.extensionsRaw)}" placeholder="扩展名，如 png, jpg, svg" />
            <button type="button" class="aw-tray-btn aw-sm-del-rule" data-del-idx="${i}" title="删除此分类" ${canDel ? '' : 'disabled'}>${S.ICONS.trash}</button>
          </div>`
          )
          .join('') +
        `<div class="aw-rule-row aw-rule-locked">
          <span class="aw-rule-drag-spacer" aria-hidden="true"></span>
          <input type="text" class="aw-input" value="其他" disabled />
          <input type="text" class="aw-input" value="未归入上述分类的全部文件与文件夹（固定在末尾）" disabled />
          <span class="aw-link-row-badge">固定</span>
        </div>`
      );
    }

    function reindexRuleRowsInDom(listEl) {
      if (!listEl) return;
      const rows = listEl.querySelectorAll('.aw-rule-row[data-aw-rule-idx]');
      rows.forEach((row, idx) => {
        row.setAttribute('data-aw-rule-idx', String(idx));
        const h = row.querySelector('.aw-rule-drag-handle');
        if (h) h.setAttribute('data-drag-idx', String(idx));
        const d = row.querySelector('.aw-sm-del-rule');
        if (d) d.setAttribute('data-del-idx', String(idx));
      });
    }

    function swapRuleOrder(modalEl, fromIdx, toIdx, { rerenderDom = true, focusRowIdx = -1 } = {}) {
      if (fromIdx === toIdx) return false;
      if (fromIdx < 0 || toIdx < 0 || fromIdx >= editingRules.length || toIdx >= editingRules.length) return false;
      const [moved] = editingRules.splice(fromIdx, 1);
      editingRules.splice(toIdx, 0, moved);
      const compiled = compileValidRulesFromEditing();
      if (compiled.length && draft) draft.categoryRules = compiled;
      if (rerenderDom) {
        renderCategoryRulesDom(modalEl, { focusLast: false });
        if (focusRowIdx >= 0) {
          const targetHandle = modalEl.querySelector(`.aw-rule-row[data-aw-rule-idx="${focusRowIdx}"] .aw-rule-drag-handle`);
          targetHandle?.focus();
        }
      } else {
        updateLiveGuides(modalEl);
      }
      return true;
    }

    function bindRuleRowEvents(modalEl) {
      const listEl = modalEl.querySelector('.aw-rule-list');
      modalEl.querySelectorAll('.aw-rule-list .aw-reactive-ctrl').forEach((ctrl) => {
        ctrl.addEventListener('input', () => {
          syncDraftFromDom(modalEl);
          renderPresetBarDom(modalEl);
          updateLiveGuides(modalEl);
        });
      });
      modalEl.querySelectorAll('.aw-rule-row[data-aw-rule-idx]').forEach((row) => {
        row.addEventListener('keydown', (e) => {
          if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
          e.preventDefault();
          e.stopPropagation();
          syncDraftFromDom(modalEl);
          const idx = Number(row.getAttribute('data-aw-rule-idx'));
          const nextIdx = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
          swapRuleOrder(modalEl, idx, nextIdx, { rerenderDom: true, focusRowIdx: nextIdx });
        });
      });
      modalEl.querySelectorAll('.aw-rule-drag-handle').forEach((handle) => {
        handle.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || editingRules.length <= 1 || !listEl) return;
          const row = handle.closest('.aw-rule-row[data-aw-rule-idx]');
          if (!row) return;
          e.preventDefault();
          e.stopPropagation();
          syncDraftFromDom(modalEl);

          let curIdx = Number(row.getAttribute('data-aw-rule-idx'));
          row.setAttribute('data-dragging', '1');
          listEl.setAttribute('data-reordering', '1');
          try { handle.setPointerCapture?.(e.pointerId); } catch {}

          const onMove = (mv) => {
            mv.preventDefault();
            const customRows = Array.from(listEl.querySelectorAll('.aw-rule-row[data-aw-rule-idx]'));
            if (curIdx > 0) {
              const prevRow = customRows[curIdx - 1];
              const prevRect = prevRow?.getBoundingClientRect();
              if (prevRect && mv.clientY < prevRect.top + prevRect.height * 0.52) {
                listEl.insertBefore(row, prevRow);
                reindexRuleRowsInDom(listEl);
                swapRuleOrder(modalEl, curIdx, curIdx - 1, { rerenderDom: false });
                curIdx -= 1;
                return;
              }
            }
            if (curIdx < customRows.length - 1) {
              const nextRow = customRows[curIdx + 1];
              const nextRect = nextRow?.getBoundingClientRect();
              if (nextRect && mv.clientY > nextRect.top + nextRect.height * 0.48) {
                listEl.insertBefore(nextRow, row);
                reindexRuleRowsInDom(listEl);
                swapRuleOrder(modalEl, curIdx, curIdx + 1, { rerenderDom: false });
                curIdx += 1;
              }
            }
          };

          const finishDrag = () => {
            doc.removeEventListener('pointermove', onMove, true);
            doc.removeEventListener('pointerup', finishDrag, true);
            doc.removeEventListener('pointercancel', finishDrag, true);
            row.removeAttribute('data-dragging');
            listEl.removeAttribute('data-reordering');
            try { handle.releasePointerCapture?.(e.pointerId); } catch {}
            syncDraftFromDom(modalEl);
            updateLiveGuides(modalEl);
          };

          doc.addEventListener('pointermove', onMove, true);
          doc.addEventListener('pointerup', finishDrag, true);
          doc.addEventListener('pointercancel', finishDrag, true);
        });
      });
      modalEl.querySelectorAll('.aw-sm-del-rule').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFromDom(modalEl);
          const idx = Number(btn.getAttribute('data-del-idx'));
          if (editingRules.length > 1 && idx >= 0 && idx < editingRules.length) {
            editingRules.splice(idx, 1);
            const compiled = compileValidRulesFromEditing();
            if (compiled.length) draft.categoryRules = compiled;
            renderCategoryRulesDom(modalEl, { focusLast: false });
          }
        });
      });
    }

    function renderCategoryRulesDom(modalEl, { focusLast = false } = {}) {
      const listEl = modalEl.querySelector('.aw-rule-list');
      const bodyEl = modalEl.querySelector('.aw-settings-body');
      const prevScroll = bodyEl ? bodyEl.scrollTop : 0;
      if (listEl) {
        listEl.innerHTML = buildCategoryRuleRowsHtml();
        bindRuleRowEvents(modalEl);
      }
      const addBtn = modalEl.querySelector('#aw-sm-add-rule');
      if (addBtn) {
        addBtn.disabled = editingRules.length >= 8;
      }
      const countBadge = modalEl.querySelector('#aw-sm-rule-count');
      if (countBadge) {
        countBadge.textContent = `${editingRules.length}/8 类 + 兜底`;
      }
      renderPresetBarDom(modalEl);
      updateLiveGuides(modalEl);
      if (bodyEl) {
        bodyEl.scrollTop = prevScroll;
      }
      if (focusLast && listEl) {
        const inputs = listEl.querySelectorAll('.aw-sm-rule-label');
        const lastInput = inputs[inputs.length - 1];
        if (lastInput) {
          lastInput.focus();
          lastInput.select();
          lastInput.scrollIntoView({ block: 'nearest' });
        }
      }
    }

    function renderFfmpegBoxHtml(st) {
      const info = st && typeof st === 'object' ? st : null;
      if (!info) {
        return `
          <div class="aw-ffmpeg-card">
            <div class="aw-ffmpeg-head">
              <strong>组件状态</strong>
              <span class="aw-ffmpeg-badge" data-tone="missing">暂未获取状态</span>
            </div>
            <div class="aw-ffmpeg-desc">当前独立预览环境未连接到组件状态接口。</div>
          </div>
        `;
      }
      if (info.downloading) {
        const pct = Math.max(0, Math.min(100, Math.round(Number(info.percent || 0))));
        const dlText =
          info.totalBytes > 0
            ? `${S.formatBytes ? S.formatBytes(info.downloadedBytes) : `${info.downloadedBytes} B`} / ${S.formatBytes ? S.formatBytes(info.totalBytes) : `${info.totalBytes} B`}`
            : info.downloadedBytes > 0
            ? (S.formatBytes ? S.formatBytes(info.downloadedBytes) : `${info.downloadedBytes} B`)
            : '';
        return `
          <div class="aw-ffmpeg-card">
            <div class="aw-ffmpeg-head">
              <strong>组件状态</strong>
              <span class="aw-ffmpeg-badge" data-tone="busy">正在下载 ${pct}%</span>
            </div>
            <div class="aw-ffmpeg-prog-wrap">
              <div class="aw-ffmpeg-prog-meta">
                <span>${S.esc(info.step || '正在下载组件...')}</span>
                <span>${pct}%${dlText ? ` · ${S.esc(dlText)}` : ''}</span>
              </div>
              <div class="aw-ffmpeg-prog-track"><div class="aw-ffmpeg-prog-fill" style="width:${pct}%"></div></div>
            </div>
            <div class="aw-ffmpeg-actions">
              <button type="button" class="aw-ghost-btn" id="aw-sm-ffmpeg-cancel">取消</button>
            </div>
          </div>
        `;
      }
      if (info.available && info.source === 'system') {
        return `
          <div class="aw-ffmpeg-card">
            <div class="aw-ffmpeg-head">
              <strong>组件状态</strong>
              <span class="aw-ffmpeg-badge" data-tone="ready">已就绪（检测到系统已安装 FFmpeg，无需额外下载）</span>
            </div>
            <div class="aw-ffmpeg-desc">ProRes / MKV / AVI 转码、视频进度条缩略图预览与 3 秒动态预览均已自动就绪。</div>
          </div>
        `;
      }
      if (info.available && info.source === 'managed') {
        const sizeLabel = info.managedSizeText || '独立组件';
        return `
          <div class="aw-ffmpeg-card">
            <div class="aw-ffmpeg-head">
              <strong>组件状态</strong>
              <span class="aw-ffmpeg-badge" data-tone="ready">已安装独立组件（占用 ${S.esc(sizeLabel)}）</span>
            </div>
            <div class="aw-ffmpeg-desc">组件保存在插件独立数据目录中，更新插件不会丢失，也可随时卸载回收磁盘空间。</div>
            <div class="aw-ffmpeg-actions">
              ${currentCallbacks?.onRemoveFfmpeg ? '<button type="button" class="aw-ghost-btn" id="aw-sm-ffmpeg-remove">卸载并清理空间</button>' : ''}
            </div>
          </div>
        `;
      }
      return `
        <div class="aw-ffmpeg-card">
          <div class="aw-ffmpeg-head">
            <strong>组件状态</strong>
            <span class="aw-ffmpeg-badge" data-tone="missing">未安装</span>
          </div>
          <div class="aw-ffmpeg-desc">
            免安装已可用：常见 MP4 / WebM 视频播放、常规 MP3 / M4A / OGG / WAV 音频播放与波形图、A-B 循环与 200% 音量增益。<br/>
            安装该独立组件后解锁：ProRes / MKV / AVI / MOV 兼容转码、视频进度条缩略图预览与 3 秒动态预览。
          </div>
          ${info.error ? `<div class="aw-ffmpeg-err">${S.esc(info.error)}</div>` : ''}
          <div class="aw-ffmpeg-actions">
            ${
              currentCallbacks?.onDownloadFfmpeg && info.supported !== false
                ? '<button type="button" class="aw-primary-btn" id="aw-sm-ffmpeg-download">一键下载扩展组件</button>'
                : info.unsupportedReason
                ? `<span class="aw-ffmpeg-err">${S.esc(info.unsupportedReason)}</span>`
                : ''
            }
          </div>
        </div>
      `;
    }

    function refreshFfmpegCardDom(modalEl) {
      const box = modalEl?.querySelector?.('#aw-sm-ffmpeg-box');
      if (box) {
        box.innerHTML = renderFfmpegBoxHtml(currentCallbacks?.ffmpegStatus || null);
        bindFfmpegBoxEvents(modalEl);
      }
      updateLiveGuides(modalEl);
    }

    function scheduleFfmpegPoll(modalEl) {
      clearFfmpegPoll();
      if (!backdropEl || !currentCallbacks?.onGetFfmpegStatus) return;
      if (!currentCallbacks?.ffmpegStatus?.downloading) return;
      ffmpegPollTimer = setTimeout(async () => {
        ffmpegPollTimer = null;
        if (!backdropEl || !currentCallbacks?.onGetFfmpegStatus) return;
        try {
          const st = await currentCallbacks.onGetFfmpegStatus(false);
          if (st && st.ok && currentCallbacks) {
            currentCallbacks.ffmpegStatus = st;
            const curModal = backdropEl?.querySelector?.('.aw-settings-modal');
            if (curModal) refreshFfmpegCardDom(curModal);
            if (st.downloading) scheduleFfmpegPoll(curModal);
          }
        } catch {}
      }, 420);
    }

    function bindFfmpegBoxEvents(modalEl) {
      const dlBtn = modalEl?.querySelector?.('#aw-sm-ffmpeg-download');
      if (dlBtn) {
        dlBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!currentCallbacks?.onDownloadFfmpeg) return;
          dlBtn.disabled = true;
          try {
            const res = await currentCallbacks.onDownloadFfmpeg();
            if (res?.status && currentCallbacks) {
              currentCallbacks.ffmpegStatus = res.status;
            } else if (res?.ok && currentCallbacks) {
              currentCallbacks.ffmpegStatus = { ...(currentCallbacks.ffmpegStatus || {}), downloading: true, step: '正在连接下载源...', percent: 2 };
            }
            refreshFfmpegCardDom(modalEl);
            if (currentCallbacks?.ffmpegStatus?.downloading) scheduleFfmpegPoll(modalEl);
          } catch (err) {
            if (currentCallbacks) {
              currentCallbacks.ffmpegStatus = { ...(currentCallbacks.ffmpegStatus || {}), downloading: false, error: String(err?.message || err) };
            }
            refreshFfmpegCardDom(modalEl);
          }
        });
      }

      const cancelBtn = modalEl?.querySelector?.('#aw-sm-ffmpeg-cancel');
      if (cancelBtn) {
        cancelBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          clearFfmpegPoll();
          if (!currentCallbacks?.onCancelFfmpegDownload) return;
          cancelBtn.disabled = true;
          try {
            const res = await currentCallbacks.onCancelFfmpegDownload();
            if (res?.status && currentCallbacks) currentCallbacks.ffmpegStatus = res.status;
            refreshFfmpegCardDom(modalEl);
          } catch {}
        });
      }

      const removeBtn = modalEl?.querySelector?.('#aw-sm-ffmpeg-remove');
      if (removeBtn) {
        removeBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          clearFfmpegPoll();
          if (!currentCallbacks?.onRemoveFfmpeg) return;
          removeBtn.disabled = true;
          try {
            const res = await currentCallbacks.onRemoveFfmpeg();
            if (res?.status && currentCallbacks) currentCallbacks.ffmpegStatus = res.status;
            refreshFfmpegCardDom(modalEl);
          } catch {}
        });
      }

      if (currentCallbacks?.ffmpegStatus?.downloading) {
        scheduleFfmpegPoll(modalEl);
      }
    }

    function stopUpdateApplyPolling() {
      if (updateApplyPollTimer) {
        clearTimeout(updateApplyPollTimer);
        updateApplyPollTimer = null;
      }
    }

    function scheduleUpdateApplyPolling(modalEl) {
      stopUpdateApplyPolling();
      if (!backdropEl || typeof currentCallbacks?.onGetUpdateApplyStatus !== 'function') return;
      updateApplyPollTimer = setTimeout(async () => {
        updateApplyPollTimer = null;
        if (!backdropEl) return;
        try {
          const st = await currentCallbacks.onGetUpdateApplyStatus();
          if (!backdropEl) return;
          if (st && typeof st === 'object') {
            currentUpdateApplyState = st;
            refreshUpdateBoxDom(modalEl);
            if (st.applying) scheduleUpdateApplyPolling(modalEl);
          }
        } catch {}
      }, 320);
    }

    function refreshUpdateBoxDom(modalEl) {
      const box = modalEl?.querySelector?.('#aw-sm-update-box');
      if (!box) return;
      const pluginVer = currentCallbacks?.versionInfo?.version || '';
      const fallbackRel = currentCallbacks?.versionInfo?.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases';
      box.innerHTML = renderUpdateBoxHtml(
        currentCallbacks?.updateInfo || null,
        pluginVer,
        fallbackRel,
        draft?.ignoredUpdateVersion || '',
        currentUpdateApplyState
      );
      bindUpdateBoxButtons(modalEl);
    }

    async function triggerOneClickUpdate(modalEl) {
      if (!modalEl || typeof currentCallbacks?.onApplyUpdate !== 'function') return;
      if (currentUpdateApplyState?.applying) return;
      const latestVer = currentCallbacks?.updateInfo?.latestVersion || '';
      currentUpdateApplyState = {
        phase: 'checking',
        applying: true,
        targetVersion: latestVer,
        percent: 8,
        message: latestVer ? `正在启动一键更新至 v${latestVer}...` : '正在准备一键更新...',
        error: '',
      };
      refreshUpdateBoxDom(modalEl);
      scheduleUpdateApplyPolling(modalEl);
      try {
        const res = await currentCallbacks.onApplyUpdate({ confirm: true });
        stopUpdateApplyPolling();
        if (!backdropEl) return;
        if (res?.updateInfo && currentCallbacks) {
          currentCallbacks.updateInfo = res.updateInfo;
        }
        if (res?.applyState) {
          currentUpdateApplyState = res.applyState;
        } else if (res?.ok && res.applied) {
          const ver = res.installedVersion || res.targetVersion || latestVer;
          currentUpdateApplyState = {
            phase: 'completed',
            applying: false,
            installedVersion: ver,
            targetVersion: ver,
            percent: 100,
            message: `已一键更新至 v${ver}（原有设置、分组与批注已完整保留）`,
            error: '',
            restartRecommended: true,
          };
        } else if (res?.ok && res.upToDate) {
          currentUpdateApplyState = {
            phase: 'idle',
            applying: false,
            percent: 100,
            message: '',
            error: '',
          };
        } else {
          currentUpdateApplyState = {
            phase: 'error',
            applying: false,
            targetVersion: latestVer,
            percent: 0,
            message: res?.error || '一键更新失败，可重试或手动下载安装包',
            error: res?.error || '一键更新失败',
          };
        }
        refreshUpdateBoxDom(modalEl);
      } catch (err) {
        stopUpdateApplyPolling();
        if (!backdropEl) return;
        const msg = String(err?.message || err || '一键更新失败');
        currentUpdateApplyState = {
          phase: 'error',
          applying: false,
          targetVersion: latestVer,
          percent: 0,
          message: msg,
          error: msg,
        };
        refreshUpdateBoxDom(modalEl);
      }
    }

    function renderUpdateBoxHtml(upd, pluginVer, fallbackReleasesUrl, ignoredVer = '', applyState = null) {
      const releasesUrl = upd?.releasesUrl || fallbackReleasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases';
      const stApply = applyState || upd?.applyState || null;
      const canInvokeApply = typeof currentCallbacks?.onApplyUpdate === 'function';

      if (stApply?.applying) {
        const pct = Math.max(4, Math.min(100, Number(stApply.percent) || 10));
        const label = stApply.message || (stApply.targetVersion ? `正在更新至 v${stApply.targetVersion}...` : '正在下载并安装更新...');
        return `
          <div class="aw-update-progress-wrap">
            <div class="aw-update-status-row">
              <span><strong>${S.esc(label)}</strong></span>
              <span>${pct}%</span>
            </div>
            <div class="aw-update-progress-bar"><div class="aw-update-progress-fill" style="width:${pct}%"></div></div>
            <div class="aw-update-subhint">自动核验 SHA-256 完整性并备份旧版，个人设置、分组与批注数据保持不变。</div>
          </div>
        `;
      }

      if (stApply?.phase === 'completed' && stApply.installedVersion) {
        const canReloadUi = typeof currentCallbacks?.onReloadFrontend === 'function';
        return `
          <div class="aw-update-done-banner">
            <div class="aw-update-status-row">
              <span><strong>已一键更新至 v${S.esc(stApply.installedVersion)}</strong> · 原有设置、分组与批注已完整保留</span>
              <a class="aw-inline-link" href="${S.esc(upd?.releaseUrl || releasesUrl)}" target="_blank" rel="noopener">查看更新日志</a>
            </div>
            <div class="aw-update-subhint">请在 Antigravity 左侧「插件管理」将锚点轮盘关闭再重新开启一次，以同步启用新版后台与界面。</div>
            ${
              canReloadUi
                ? `<div class="aw-update-actions"><button type="button" class="aw-primary-btn" id="aw-sm-reload-ui">立即刷新当前界面</button></div>`
                : ''
            }
          </div>
        `;
      }

      if (!upd) {
        return `
          <div class="aw-update-status-row">
            <span>当前版本 <strong>v${S.esc(pluginVer)}</strong> · 点击右侧按钮即可检查并一键升级新版</span>
            <a class="aw-inline-link" href="${S.esc(releasesUrl)}" target="_blank" rel="noopener">查看 Releases</a>
          </div>
        `;
      }
      if (!upd.ok) {
        return `
          <div class="aw-update-status-row">
            <span>${S.esc(upd.error || '更新检查暂不可用')}</span>
            <a class="aw-inline-link" href="${S.esc(upd.releaseUrl || releasesUrl)}" target="_blank" rel="noopener">前往 Releases 页</a>
          </div>
        `;
      }
      const dateStr = upd.publishedAt ? String(upd.publishedAt).slice(0, 10) : '';
      const targetAgy = upd.targetAntigravity ? ` · 适配 ${S.esc(upd.targetAntigravity)}` : '';
      const st = S.computeUpdateStateClient
        ? S.computeUpdateStateClient(upd, ignoredVer)
        : { updateAvailable: Boolean(upd.updateAvailable), isIgnored: Boolean(upd.isIgnored), ignoredVersion: ignoredVer };

      if (st.updateAvailable) {
        const isGitBlocked = upd.selfUpdateBlockedReason === 'git_checkout' || upd.canSelfUpdate === false;
        const applyErrHtml =
          stApply?.phase === 'error' && stApply.error
            ? `<div class="aw-update-err-banner">一键更新未完成：${S.esc(stApply.error)}</div>`
            : '';
        return `
          <div class="aw-update-status-row">
            <span><strong>发现新版本 v${S.esc(upd.latestVersion)}</strong>（当前 v${S.esc(upd.currentVersion)}${dateStr ? ` · ${S.esc(dateStr)}` : ''}${targetAgy}）</span>
            ${st.isIgnored ? `<span class="aw-update-ignored-tag">已忽略 v${S.esc(upd.latestVersion)} · 更高版本发布时恢复提醒</span>` : ''}
          </div>
          ${upd.bodySnippet ? `<div class="aw-update-notes">${S.esc(upd.bodySnippet)}</div>` : ''}
          ${applyErrHtml}
          <div class="aw-update-actions">
            ${
              canInvokeApply && !isGitBlocked
                ? `<button type="button" class="aw-primary-btn" id="aw-sm-apply-update">${stApply?.phase === 'error' ? '重试一键更新' : `一键更新至 v${S.esc(upd.latestVersion)}`}</button>`
                : `<a class="aw-primary-btn aw-inline-link" href="${S.esc(upd.releaseUrl || releasesUrl)}" target="_blank" rel="noopener">下载 v${S.esc(upd.latestVersion)}</a>`
            }
            ${
              canInvokeApply && !isGitBlocked
                ? `<a class="aw-ghost-btn aw-inline-link" href="${S.esc(upd.releaseUrl || releasesUrl)}" target="_blank" rel="noopener">手动下载</a>`
                : ''
            }
            ${
              st.isIgnored
                ? `<button type="button" class="aw-ghost-btn" id="aw-sm-unignore-update">取消忽略</button>`
                : `<button type="button" class="aw-ghost-btn" id="aw-sm-ignore-update" data-aw-ignore-ver="${S.esc(upd.latestVersion)}">忽略此版本</button>`
            }
            ${isGitBlocked ? `<button type="button" class="aw-ghost-btn" id="aw-sm-copy-update-cmd">复制更新命令</button>` : ''}
          </div>
          ${
            isGitBlocked
              ? `<div class="aw-update-subhint">检测到当前运行在 Git 源码开发目录中，已禁用原地覆盖以保护未提交代码；可通过命令或安装包升级。</div>`
              : ''
          }
        `;
      }
      return `
        <div class="aw-update-status-row">
          <span><strong>已是最新版本 v${S.esc(upd.currentVersion || pluginVer)}</strong>${dateStr ? `（最新 Release 发布于 ${S.esc(dateStr)}${targetAgy}）` : ''}</span>
          <a class="aw-inline-link" href="${S.esc(upd.releaseUrl || releasesUrl)}" target="_blank" rel="noopener">查看更新日志</a>
        </div>
      `;
    }

    function bindUpdateBoxButtons(modalEl) {
      const box = modalEl.querySelector('#aw-sm-update-box');
      const pluginVer = currentCallbacks?.versionInfo?.version || '';
      const fallbackRel = currentCallbacks?.versionInfo?.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases';

      const applyBtn = modalEl.querySelector('#aw-sm-apply-update');
      if (applyBtn) {
        applyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          void triggerOneClickUpdate(modalEl);
        });
      }

      const reloadUiBtn = modalEl.querySelector('#aw-sm-reload-ui');
      if (reloadUiBtn) {
        reloadUiBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          close();
          void currentCallbacks?.onReloadFrontend?.();
        });
      }

      const ignoreBtn = modalEl.querySelector('#aw-sm-ignore-update');
      if (ignoreBtn) {
        ignoreBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const ver = ignoreBtn.getAttribute('data-aw-ignore-ver') || currentCallbacks?.updateInfo?.latestVersion || '';
          if (!ver) return;
          if (draft) draft.ignoredUpdateVersion = ver;
          if (currentCallbacks?.onIgnoreUpdate) {
            const res = await currentCallbacks.onIgnoreUpdate(ver);
            if (res?.updateInfo || res?.update) {
              currentCallbacks.updateInfo = res.updateInfo || res.update;
            }
          }
          if (box) {
            box.innerHTML = renderUpdateBoxHtml(currentCallbacks?.updateInfo || null, pluginVer, fallbackRel, draft?.ignoredUpdateVersion || ver, currentUpdateApplyState);
            bindUpdateBoxButtons(modalEl);
          }
        });
      }

      const unignoreBtn = modalEl.querySelector('#aw-sm-unignore-update');
      if (unignoreBtn) {
        unignoreBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (draft) draft.ignoredUpdateVersion = '';
          if (currentCallbacks?.onIgnoreUpdate) {
            const res = await currentCallbacks.onIgnoreUpdate('');
            if (res?.updateInfo || res?.update) {
              currentCallbacks.updateInfo = res.updateInfo || res.update;
            }
          }
          if (box) {
            box.innerHTML = renderUpdateBoxHtml(currentCallbacks?.updateInfo || null, pluginVer, fallbackRel, '', currentUpdateApplyState);
            bindUpdateBoxButtons(modalEl);
          }
        });
      }

      const copyBtn = modalEl.querySelector('#aw-sm-copy-update-cmd');
      if (copyBtn) {
        copyBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cmd = 'git pull && npm run install:plugin';
          try {
            doc.defaultView?.navigator?.clipboard?.writeText?.(cmd);
            copyBtn.textContent = '已复制命令';
            setTimeout(() => { copyBtn.textContent = '复制更新命令'; }, 1600);
          } catch {
            copyBtn.textContent = cmd;
          }
        });
      }
    }

    function applyCardSelection(modalEl, key) {
      if (!draft) return;
      if (key === 'ae_tree') {
        focusChannel = 'tab';
        draft.tabTriggerEnabled = true;
        draft.tabMode = 'ae_tree';
      } else if (focusChannel === 'tab') {
        draft.tabTriggerEnabled = true;
        draft.tabMode = key;
      } else {
        draft.middleMode = key;
      }

      const midSel = modalEl.querySelector('#aw-sm-middle');
      const tabEn = modalEl.querySelector('#aw-sm-tab-en');
      const tabSel = modalEl.querySelector('#aw-sm-tab-mode');
      if (midSel) midSel.value = draft.middleMode || 'bilateral_wheel';
      if (tabEn) tabEn.checked = draft.tabTriggerEnabled !== false;
      if (tabSel) tabSel.value = draft.tabMode || 'ae_tree';
      updateLiveGuides(modalEl);
    }

    function render() {
      if (!backdropEl || !draft) return;
      const modal = backdropEl.querySelector('.aw-settings-modal');
      if (!modal) return;
      closeAllCustomSelects();
      destroyPreview();
      ensureMotionDraft(draft);

      const s = draft;
      const evicted = Array.isArray(currentCallbacks?.evicted) ? currentCallbacks.evicted : [];
      const cdp = currentCallbacks?.cdpStatus || null;

      let tabBody = '';
      if (activeTab === 'modes') {
        tabBody = `
          <div class="aw-focus-bar">
            <div class="aw-tray">
              <button type="button" class="aw-tray-btn" data-aw-focus-ch="middle" data-active="${focusChannel === 'middle' ? '1' : '0'}">鼠标呼出（中键）</button>
              <button type="button" class="aw-tray-btn" data-aw-focus-ch="tab" data-active="${focusChannel === 'tab' ? '1' : '0'}">快捷键呼出（Tab）</button>
            </div>
            <span class="aw-focus-hint" id="aw-sm-focus-hint">点击卡片直接设为当前通道模式，悬停其余卡片可预览动态效果</span>
          </div>

          <div class="aw-guide-grid">
            ${CARD_META.map(
              (c) => `
              <button type="button" class="aw-guide-card" data-aw-guide-card="${c.key}" data-card-state="dimmed">
                <div class="aw-guide-head">
                  <strong>${c.title}</strong>
                  <span class="aw-guide-chip" hidden></span>
                </div>
                <div class="aw-guide-svg-host">${S.renderModeGuideSvg(c.key, s)}</div>
                <div class="aw-guide-meta">
                  <span>${c.desc}</span>
                </div>
              </button>`
            ).join('')}
          </div>

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">呼出方式与核心触发</div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong id="aw-sm-middle-label">按住鼠标中键呼出模式（松手即确认）</strong>
                <span>仅呈现可划选目标，移到空白或圈外松手取消</span>
              </div>
              <select id="aw-sm-middle" class="aw-select aw-reactive-ctrl">
                <option value="bilateral_wheel" ${s.middleMode === 'bilateral_wheel' ? 'selected' : ''}>双侧分类轮盘</option>
                <option value="classic_wheel" ${s.middleMode === 'classic_wheel' ? 'selected' : ''}>母页分组轮盘</option>
                <option value="off" ${s.middleMode === 'off' ? 'selected' : ''}>关闭鼠标呼出</option>
              </select>
            </div>
            <div class="aw-sub-panel" id="aw-sm-sub-mouse" ${s.middleMode === 'off' && !s.mainChatLayoutWheelEnabled ? 'hidden' : ''}>
              <div class="aw-form-row" id="aw-sm-row-trigger-btn">
                <div class="aw-form-label">
                  <strong>鼠标触发按键</strong>
                  <span id="aw-sm-trigger-btn-sub">默认中键按住呼出（与 Quicker 冲突时，可加修饰键或改用侧键 / 右键 / 下方快捷键）</span>
                </div>
                <div class="aw-combo-ctrl">
                  <select id="aw-sm-trigger-mod" class="aw-select aw-reactive-ctrl" aria-label="修饰键">
                    <option value="none" ${(s.wheelTriggerModifier || 'none') === 'none' ? 'selected' : ''}>无修饰</option>
                    <option value="alt" ${s.wheelTriggerModifier === 'alt' ? 'selected' : ''}>${S.isMacPlatform?.() ? 'Option' : 'Alt'}</option>
                    <option value="shift" ${s.wheelTriggerModifier === 'shift' ? 'selected' : ''}>Shift</option>
                    <option value="ctrl" ${s.wheelTriggerModifier === 'ctrl' ? 'selected' : ''}>Ctrl</option>
                  </select>
                  <span class="aw-combo-plus" aria-hidden="true">+</span>
                  <select id="aw-sm-trigger-btn" class="aw-select aw-reactive-ctrl" aria-label="鼠标按键">
                    <option value="middle" ${(s.wheelTriggerButton || 'middle') === 'middle' ? 'selected' : ''}>鼠标中键</option>
                    <option value="right" ${s.wheelTriggerButton === 'right' ? 'selected' : ''}>鼠标右键</option>
                    <option value="side_back" ${s.wheelTriggerButton === 'side_back' ? 'selected' : ''}>侧键 1（后退）</option>
                    <option value="side_forward" ${s.wheelTriggerButton === 'side_forward' ? 'selected' : ''}>侧键 2（前进）</option>
                    <option value="left" ${s.wheelTriggerButton === 'left' ? 'selected' : ''}>鼠标左键（空白区）</option>
                  </select>
                </div>
              </div>
            </div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong>启用快捷键呼出导览</strong>
                <span>阅读文档时生效，聊天框、搜索框与代码编辑框内自动放行</span>
              </div>
              <input type="checkbox" id="aw-sm-tab-en" class="aw-reactive-ctrl" ${s.tabTriggerEnabled !== false ? 'checked' : ''} />
            </div>
            <div class="aw-sub-panel" id="aw-sm-sub-tab" ${s.tabTriggerEnabled === false ? 'hidden' : ''}>
              <div class="aw-form-row" id="aw-sm-row-tab-mode">
                <div class="aw-form-label">
                  <strong>快捷键呼出的视图样式</strong>
                  <span>可配合下方「按住松手」实现零鼠标冲突轮盘划选</span>
                </div>
                <select id="aw-sm-tab-mode" class="aw-select aw-reactive-ctrl">
                  <option value="ae_tree" ${s.tabMode === 'ae_tree' ? 'selected' : ''}>竖向层级树</option>
                  <option value="bilateral_wheel" ${s.tabMode === 'bilateral_wheel' ? 'selected' : ''}>双侧分类轮盘</option>
                  <option value="classic_wheel" ${s.tabMode === 'classic_wheel' ? 'selected' : ''}>母页分组轮盘</option>
                </select>
              </div>
              <div class="aw-form-row" id="aw-sm-row-tab-key">
                <div class="aw-form-label">
                  <strong>快捷键与呼出方式</strong>
                  <span id="aw-sm-hotkey-sub">点击右侧键帽直接按键录入（支持 Tab / \` / F1-F12 或修饰组合键）</span>
                </div>
                <div class="aw-hotkey-ctrl">
                  <button type="button" id="aw-sm-hotkey-rec" class="aw-hotkey-btn" data-recording="0" title="点击后直接按下新快捷键，Esc 取消">${S.esc(S.formatHotkeyLabel ? S.formatHotkeyLabel(s.tabCustomHotkey || 'Tab') : (s.tabCustomHotkey || 'Tab'))}</button>
                  <button type="button" id="aw-sm-hotkey-reset" class="aw-hotkey-reset" title="恢复为默认 Tab 键" ${(s.tabCustomHotkey || 'Tab') === 'Tab' ? 'hidden' : ''}>恢复</button>
                  <div class="aw-tray" role="group" aria-label="快捷键呼出方式">
                    <button type="button" class="aw-tray-btn" data-aw-tab-action="toggle" data-active="${s.tabTriggerAction !== 'hold' ? '1' : '0'}">按一下开关</button>
                    <button type="button" class="aw-tray-btn" data-aw-tab-action="hold" data-active="${s.tabTriggerAction === 'hold' ? '1' : '0'}">按住松手</button>
                  </div>
                </div>
              </div>
              <div class="aw-form-row" id="aw-sm-row-tab-close">
                <div class="aw-form-label">
                  <strong>点选跳转后自动收起浮层</strong>
                  <span>关闭时可连续点选多个文档对比，直到再按快捷键关闭</span>
                </div>
                <input type="checkbox" id="aw-sm-tab-close" class="aw-reactive-ctrl" ${s.tabCloseOnSelect ? 'checked' : ''} />
              </div>
            </div>
            <details class="aw-settings-fold" id="aw-sm-adv-trigger" ${advTriggerExpanded ? 'open' : ''}>
              <summary id="aw-sm-adv-trigger-summary">轮盘方向、扇区数、灵敏度与主对话布局轮盘（默认折叠）</summary>
              <div class="aw-settings-fold-body">
                <div class="aw-form-row" id="aw-sm-row-pdir">
                  <div class="aw-form-label">
                    <strong>双侧轮盘中「母页」所在方向</strong>
                    <span>调节后上方双侧轮盘示意图立即同步旋转</span>
                  </div>
                  <select id="aw-sm-pdir" class="aw-select aw-reactive-ctrl">
                    <option value="left" ${s.parentDirection === 'left' ? 'selected' : ''}>左侧返回母页（右侧展开子页）</option>
                    <option value="right" ${s.parentDirection === 'right' ? 'selected' : ''}>右侧返回母页（左侧展开子页）</option>
                    <option value="top" ${s.parentDirection === 'top' ? 'selected' : ''}>上方返回母页（下方展开子页）</option>
                    <option value="bottom" ${s.parentDirection === 'bottom' ? 'selected' : ''}>下方返回母页（上方展开子页）</option>
                  </select>
                </div>
                <div class="aw-form-row" id="aw-sm-row-sectors">
                  <div class="aw-form-label">
                    <strong>母页分组轮盘每页扇区数</strong>
                    <span>仅在启用「母页分组轮盘」时生效，上方右侧卡片实时同步</span>
                  </div>
                  <select id="aw-sm-sectors" class="aw-select aw-reactive-ctrl">
                    <option value="4" ${Number(s.wheelSectors) === 4 ? 'selected' : ''}>4 扇区</option>
                    <option value="6" ${Number(s.wheelSectors) === 6 ? 'selected' : ''}>6 扇区</option>
                    <option value="8" ${Number(s.wheelSectors || 8) === 8 ? 'selected' : ''}>8 扇区</option>
                  </select>
                </div>
                <div class="aw-form-row">
                  <div class="aw-form-label">
                    <strong>鼠标按住触发灵敏度</strong>
                    <span id="aw-sm-sens-sub">当前中键：按住 115ms 或拖动 8px 即呼出</span>
                  </div>
                  <div class="aw-tray" role="group" aria-label="触发灵敏度">
                    <button type="button" class="aw-tray-btn" data-aw-sens="fast" data-active="${s.wheelHoldSensitivity === 'fast' ? '1' : '0'}">跟手</button>
                    <button type="button" class="aw-tray-btn" data-aw-sens="balanced" data-active="${(s.wheelHoldSensitivity || 'balanced') === 'balanced' ? '1' : '0'}">均衡</button>
                    <button type="button" class="aw-tray-btn" data-aw-sens="safe" data-active="${s.wheelHoldSensitivity === 'safe' ? '1' : '0'}">防误触</button>
                  </div>
                </div>
                <div class="aw-form-row">
                  <div class="aw-form-label">
                    <strong>启用主对话窗口 5 向布局轮盘（默认关闭）</strong>
                    <span id="aw-sm-main-layout-sub">在主对话空白处按住中键呼出 5 向布局轮盘（与右侧文档轮盘独立，自动避让输入框与按钮；仅原生窗口生效）</span>
                  </div>
                  <input type="checkbox" id="aw-sm-main-layout-wheel" class="aw-reactive-ctrl" ${s.mainChatLayoutWheelEnabled ? 'checked' : ''} />
                </div>
                <div class="aw-layout-slot-editor" id="aw-sm-main-layout-map" ${s.mainChatLayoutWheelEnabled ? '' : 'hidden'}>
                  <div class="aw-layout-slot-head">
                    <span>5 向扇区自定义（选已用项自动对调）</span>
                    <button type="button" class="aw-hotkey-reset" id="aw-sm-layout-slots-reset" ${isDefaultLayoutSlots(s.mainChatLayoutSlots) ? 'hidden' : ''}>恢复默认</button>
                  </div>
                  <div class="aw-layout-slot-grid">
                    <div class="aw-layout-slot-col">
                      ${buildLayoutSlotRowHtml('top_left', '左上', normalizeDraftLayoutSlots(s.mainChatLayoutSlots).top_left)}
                      ${buildLayoutSlotRowHtml('mid_left', '左中', normalizeDraftLayoutSlots(s.mainChatLayoutSlots).mid_left)}
                      ${buildLayoutSlotRowHtml('bottom_left', '左下', normalizeDraftLayoutSlots(s.mainChatLayoutSlots).bottom_left)}
                    </div>
                    <div class="aw-layout-slot-col">
                      ${buildLayoutSlotRowHtml('top_right', '右上', normalizeDraftLayoutSlots(s.mainChatLayoutSlots).top_right)}
                      ${buildLayoutSlotRowHtml('bottom_right', '右下', normalizeDraftLayoutSlots(s.mainChatLayoutSlots).bottom_right)}
                    </div>
                  </div>
                </div>
                <div class="aw-fold-note">与 Quicker / MouseInc / WGestures 等全局工具共存时，可改用修饰键组合，或用「按住快捷键松手」（快捷键仅作用于右侧文档导览）；也支持在 Quicker / 鼠标宏中向 Antigravity 发送上方自定义快捷键实现联动。</div>
              </div>
            </details>
          </div>
        `;
      } else if (activeTab === 'categories') {
        tabBody = `
          <div class="aw-mini-preview-narrow-bar">
            <span class="aw-focus-hint">分类实时示意图</span>
            <div class="aw-tray">
              <button type="button" class="aw-tray-btn" data-aw-cat-prev="bilateral" data-active="${activeCatPreview === 'bilateral' ? '1' : '0'}">双侧轮盘</button>
              <button type="button" class="aw-tray-btn" data-aw-cat-prev="tree" data-active="${activeCatPreview === 'tree' ? '1' : '0'}">层级树</button>
            </div>
          </div>
          <div class="aw-mini-preview-strip" id="aw-sm-cat-live-preview" data-narrow-active="${activeCatPreview}">
            <div class="aw-mini-preview-col" data-aw-mini-col="bilateral">${S.renderModeGuideSvg('bilateral_wheel', s)}</div>
            <div class="aw-mini-preview-col" data-aw-mini-col="tree">${S.renderModeGuideSvg('ae_tree', s)}</div>
          </div>

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">双侧轮盘自定义分类规则</div>
            <div class="aw-rule-header">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap">
                <span class="aw-focus-hint">按住每行左侧 ⋮⋮ 手柄上下拖动即可调整扇区顺序</span>
                <span class="aw-link-row-badge" id="aw-sm-rule-count">${editingRules.length}/8 类 + 兜底</span>
              </div>
              <div class="aw-rule-header-actions">
                <button type="button" class="aw-ghost-btn" id="aw-sm-reset-rules" title="将草稿重置为默认的 图片 / 视频 / 音频 / 文档 四分类（点底部保存才生效）">恢复默认四分类</button>
                <button type="button" class="aw-ghost-btn" id="aw-sm-add-rule" ${editingRules.length >= 8 ? 'disabled' : ''}>${S.ICONS.plus} 自定义分类</button>
              </div>
            </div>
            <div class="aw-preset-bar" id="aw-sm-preset-bar">${buildPresetBarHtml()}</div>
            <div class="aw-rule-list">${buildCategoryRuleRowsHtml()}</div>
          </div>

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">子页展示范围</div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong>默认展示的子页范围</strong>
                <span>浮层顶部仍可随时一键切换</span>
              </div>
              <select id="aw-sm-scope" class="aw-select aw-reactive-ctrl">
                <option value="opened_and_outlinks" ${s.childSourceScope !== 'opened_only' ? 'selected' : ''}>已打开子标签 + 文中本地链接（已打开置顶）</option>
                <option value="opened_only" ${s.childSourceScope === 'opened_only' ? 'selected' : ''}>仅显示已打开或归入分组的子标签</option>
              </select>
            </div>
          </div>
        `;
      } else if (activeTab === 'preview') {
        const fmtHk = (k, def) => {
          const val = typeof s[k] === 'string' ? s[k] : def;
          return S.esc(S.formatMediaHotkeyLabel ? S.formatMediaHotkeyLabel(val, { allowBareArrows: true }) : val || '已禁用');
        };
        const seekUnit = s.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames';
        const unitLabel = seekUnit === 'seconds' ? '秒' : '帧';
        const annotSummaryText = savedAnnotSummary
          ? savedAnnotSummary.total > 0
            ? `已保存 ${savedAnnotSummary.total} 个文件（其中 ${savedAnnotSummary.pending} 个含待发批注${savedAnnotSummary.missing > 0 ? ` · ${savedAnnotSummary.missing} 个原文件已移除` : ''}）`
            : '当前暂无本地批注存档'
          : '批注自动保存在本地，支持文件改名后指纹无感恢复';
        tabBody = `
          <div class="aw-settings-group">
            <div class="aw-settings-group-title">侧边栏预览尺寸</div>
            <div class="aw-form-row" id="aw-sm-row-limit-width">
              <div class="aw-form-label">
                <strong>限制侧边栏视频、图片与文档的最大宽度</strong>
                <span>默认关闭，拉宽侧边栏时视频、图片、幻灯片、Adobe 预览与文档会随窗口持续变宽；开启后恢复旧版居中宽度上限（视频 980px / PPT 880px / 图片 70vh 等）</span>
              </div>
              <input type="checkbox" id="aw-sm-limit-width" class="aw-reactive-ctrl" ${s.sidebarPreviewLimitWidth === true ? 'checked' : ''} />
            </div>
          </div>

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">悬停内容快览</div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong>开启光标悬停内容预览</strong>
                <span>仅在轮盘与层级树浮层生效；显示文档开头摘要、图片缩略图与视频画面</span>
              </div>
              <input type="checkbox" id="aw-sm-prev-en" class="aw-reactive-ctrl" ${s.hoverPreviewEnabled !== false ? 'checked' : ''} />
            </div>
            <div class="aw-sub-panel" id="aw-sm-sub-hover" ${s.hoverPreviewEnabled === false ? 'hidden' : ''}>
              <div class="aw-form-row" id="aw-sm-row-prev-delay">
                <div class="aw-form-label">
                  <strong>悬停触发延迟</strong>
                  <span>减少快速扫过时的干扰</span>
                </div>
                <select id="aw-sm-prev-delay" class="aw-select aw-reactive-ctrl">
                  <option value="120" ${Number(s.hoverPreviewDelayMs) <= 150 ? 'selected' : ''}>120 毫秒（灵敏）</option>
                  <option value="250" ${Number(s.hoverPreviewDelayMs) > 150 && Number(s.hoverPreviewDelayMs) <= 320 ? 'selected' : ''}>250 毫秒（推荐）</option>
                  <option value="450" ${Number(s.hoverPreviewDelayMs) > 320 ? 'selected' : ''}>450 毫秒（稳重）</option>
                </select>
              </div>
              <div class="aw-form-row" id="aw-sm-row-prev-anim">
                <div class="aw-form-label">
                  <strong>视频跳过黑帧生成 3 秒动态预览</strong>
                  <span id="aw-sm-prev-anim-sub">${currentCallbacks?.ffmpegStatus && currentCallbacks.ffmpegStatus.available === false ? '需安装 FFmpeg 扩展组件后可用（可在「外观与高级」页一键下载）' : '先秒出非黑帧截图，后台异步缓存压缩动态图'}</span>
                </div>
                <input type="checkbox" id="aw-sm-prev-anim" class="aw-reactive-ctrl" ${s.videoPreviewAnimated !== false ? 'checked' : ''} ${currentCallbacks?.ffmpegStatus && currentCallbacks.ffmpegStatus.available === false ? 'disabled' : ''} />
              </div>
            </div>
          </div>

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">文档与工程文件预览</div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong>启用右侧栏文档与工程文件预览</strong>
                <span>支持 Word / Excel / PPT 真实画布、Adobe 工程、Notebook、SQLite、三维模型与压缩包</span>
              </div>
              <input type="checkbox" id="aw-sm-rich-doc" class="aw-reactive-ctrl" ${s.richDocPreviewEnabled !== false ? 'checked' : ''} />
            </div>
            <div class="aw-sub-panel" id="aw-sm-sub-doc" ${s.richDocPreviewEnabled === false ? 'hidden' : ''}>
              <div class="aw-form-row" id="aw-sm-row-rich-strategy">
                <div class="aw-form-label">
                  <strong>文档插件预览与官方预览的优先关系</strong>
                  <span>官方优先模式下，文本代码等默认保持官方预览，仅在官方无法预览该格式时接管</span>
                </div>
                <select id="aw-sm-rich-strategy" class="aw-select aw-reactive-ctrl">
                  <option value="auto_yield" ${(s.richDocAutoStrategy || 'auto_yield') === 'auto_yield' ? 'selected' : ''}>官方优先（推荐：仅在官方无法预览时接管）</option>
                  <option value="always_plugin" ${s.richDocAutoStrategy === 'always_plugin' ? 'selected' : ''}>始终默认进入插件预览</option>
                  <option value="manual_only" ${s.richDocAutoStrategy === 'manual_only' ? 'selected' : ''}>仅手动点击时开启</option>
                </select>
              </div>
              <details class="aw-settings-fold" id="aw-sm-doc-adv-fold" ${docAdvExpanded ? 'open' : ''}>
                <summary>文档外观与划词右键菜单（进阶）</summary>
                <div class="aw-settings-fold-body">
                  <div class="aw-form-row" id="aw-sm-row-rich-paper">
                    <div class="aw-form-label">
                      <strong>Word 等文稿默认采用纸面原稿外观</strong>
                      <span>关闭时与 Antigravity 官方平铺底色一致；开启则显示白纸黑字页框</span>
                    </div>
                    <input type="checkbox" id="aw-sm-rich-paper" class="aw-reactive-ctrl" ${s.richDocPaperMode ? 'checked' : ''} />
                  </div>
                  <div class="aw-form-row">
                    <div class="aw-form-label">
                      <strong>右侧顶栏标签页右键菜单</strong>
                      <span>右键标签页提供关闭全部/左侧/右侧标签与定位操作；关闭后让出给系统或其他插件</span>
                    </div>
                    <input type="checkbox" id="aw-sm-tab-ctx-menu" class="aw-reactive-ctrl" ${s.tabContextMenuEnabled !== false ? 'checked' : ''} />
                  </div>
                  <div class="aw-form-row">
                    <div class="aw-form-label">
                      <strong>右侧栏选中文字时启用快捷右键菜单</strong>
                      <span>提供复制、引用选中片段到对话框、进入侧栏编辑并定位（不影响左侧聊天右键菜单）</span>
                    </div>
                    <input type="checkbox" id="aw-sm-sel-menu" class="aw-reactive-ctrl" ${s.rightPaneSelectionMenuEnabled !== false ? 'checked' : ''} />
                  </div>
                </div>
              </details>
            </div>
          </div>

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">音视频插件预览与快捷键</div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong>启用音视频插件预览</strong>
                <span>仅对插件预览界面生效；支持波形、A-B 循环、增益、视频逐帧与持久化画面圈选批注</span>
              </div>
              <input type="checkbox" id="aw-sm-media-en" class="aw-reactive-ctrl" ${s.mediaPreviewEnabled !== false ? 'checked' : ''} />
            </div>
            <div class="aw-sub-panel" id="aw-sm-sub-media" ${s.mediaPreviewEnabled === false ? 'hidden' : ''}>
              <div class="aw-form-row" id="aw-sm-row-media-strategy">
                <div class="aw-form-label">
                  <strong>音视频插件预览策略</strong>
                  <span>与文档策略独立，可单独设定音视频何时自动进入插件预览</span>
                </div>
                <select id="aw-sm-media-strategy" class="aw-select aw-reactive-ctrl">
                  <option value="auto_yield" ${(s.mediaPreviewStrategy || 'auto_yield') === 'auto_yield' ? 'selected' : ''}>官方优先（推荐：无法解码、需转码或大音频时接管）</option>
                  <option value="always_plugin" ${s.mediaPreviewStrategy === 'always_plugin' ? 'selected' : ''}>始终默认进入插件预览</option>
                  <option value="manual_only" ${s.mediaPreviewStrategy === 'manual_only' ? 'selected' : ''}>仅手动点击顶栏按钮开启</option>
                </select>
              </div>
              <div class="aw-form-row" id="aw-sm-row-media-quality">
                <div class="aw-form-label">
                  <strong>音视频默认预览画质与流控</strong>
                  <span>可在右侧栏播放器内随时按文件临时切换；「极速」更省内存与带宽，「原画」积极预缓冲并保留 4K 转码</span>
                </div>
                <select id="aw-sm-media-quality" class="aw-select aw-reactive-ctrl">
                  <option value="fast" ${s.mediaPreviewQuality === 'fast' ? 'selected' : ''}>极速流畅（2MB 轻量分片 · 4K 自动 720p 速览）</option>
                  <option value="balanced" ${(s.mediaPreviewQuality || 'balanced') === 'balanced' ? 'selected' : ''}>均衡标准（推荐 · 4MB 分片 · 兼容原画直出）</option>
                  <option value="high" ${s.mediaPreviewQuality === 'high' ? 'selected' : ''}>原画高保真（8MB 积极预缓冲 · 最高 4K / 320k）</option>
                </select>
              </div>
              <div class="aw-form-row" id="aw-sm-row-fs-side">
                <div class="aw-form-label">
                  <strong>全屏工具条默认停靠边</strong>
                  <span>全屏时可按住把手拖动吸附到四边任意位置；底边与顶边为紧凑横条，左右两侧为窄竖条</span>
                </div>
                <select id="aw-sm-fs-side" class="aw-select aw-reactive-ctrl">
                  <option value="bottom" ${normalizeFsSideValue(s.videoFullscreenStripSide, s.videoFullscreenControlMode) === 'bottom' ? 'selected' : ''}>底边（默认）</option>
                  <option value="right" ${normalizeFsSideValue(s.videoFullscreenStripSide, s.videoFullscreenControlMode) === 'right' ? 'selected' : ''}>右侧</option>
                  <option value="left" ${normalizeFsSideValue(s.videoFullscreenStripSide, s.videoFullscreenControlMode) === 'left' ? 'selected' : ''}>左侧</option>
                  <option value="top" ${normalizeFsSideValue(s.videoFullscreenStripSide, s.videoFullscreenControlMode) === 'top' ? 'selected' : ''}>顶边</option>
                </select>
              </div>
              <div class="aw-form-row" id="aw-sm-row-media-shortcuts">
                <div class="aw-form-label">
                  <strong>启用音视频插件预览快捷键</strong>
                  <span>仅在插件预览的音视频区域内生效，输入文字时自动放行；关闭时自动收起下属键位配置</span>
                </div>
                <input type="checkbox" id="aw-sm-media-shortcuts" class="aw-reactive-ctrl" ${s.mediaShortcutsEnabled !== false ? 'checked' : ''} />
              </div>

              <div class="aw-sub-panel aw-sub-panel-nested" id="aw-sm-sub-media-shortcuts" ${s.mediaShortcutsEnabled === false ? 'hidden' : ''}>
                <div class="aw-form-row" id="aw-sm-row-media-play-key">
                  <div class="aw-form-label">
                    <strong>播放 / 暂停快捷键</strong>
                    <span id="aw-sm-media-play-sub">点击任意键帽可直接按键录入（支持 Space、方向键与组合键），Esc 取消</span>
                  </div>
                  <div class="aw-hotkey-ctrl">
                    <button type="button" id="aw-sm-media-play-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaPlayPauseHotkey" data-recording="0" title="点击后直接按下播放/暂停快捷键，Esc 取消">${fmtHk('mediaPlayPauseHotkey', 'Space')}</button>
                    <button type="button" id="aw-sm-media-play-reset" class="aw-hotkey-reset" data-aw-mhk-reset="mediaPlayPauseHotkey" title="恢复为空格键 Space" ${(typeof s.mediaPlayPauseHotkey === 'string' ? s.mediaPlayPauseHotkey : 'Space') === 'Space' ? 'hidden' : ''}>恢复空格</button>
                    <button type="button" id="aw-sm-media-play-clear" class="aw-hotkey-reset" data-aw-mhk-clear="mediaPlayPauseHotkey" title="清空并禁用播放/暂停快捷键" ${!(typeof s.mediaPlayPauseHotkey === 'string' ? s.mediaPlayPauseHotkey : 'Space') ? 'hidden' : ''}>清空禁用</button>
                  </div>
                </div>
                <div class="aw-form-row" id="aw-sm-row-media-aux-keys">
                  <div class="aw-form-label">
                    <strong>启用快进退与辅助快捷键</strong>
                    <span>开启后可自定义快进退按键、单按及修饰键步进量，以及逐帧/倍速/全屏键</span>
                  </div>
                  <input type="checkbox" id="aw-sm-media-aux-keys" class="aw-reactive-ctrl" ${s.mediaAuxShortcutsEnabled !== false ? 'checked' : ''} />
                </div>

                <div class="aw-seek-config-card" id="aw-sm-sub-media-aux" ${s.mediaAuxShortcutsEnabled === false ? 'hidden' : ''}>
                  <div class="aw-seek-config-top">
                    <div class="aw-seek-keys-pair">
                      <span class="aw-seek-lbl">快退键</span>
                      <button type="button" id="aw-sm-media-seek-back-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaSeekBackHotkey" data-recording="0" title="点击录入快退主键（默认 ←）">${fmtHk('mediaSeekBackHotkey', 'ArrowLeft')}</button>
                      <span class="aw-seek-lbl">快进键</span>
                      <button type="button" id="aw-sm-media-seek-fwd-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaSeekFwdHotkey" data-recording="0" title="点击录入快进主键（默认 →）">${fmtHk('mediaSeekFwdHotkey', 'ArrowRight')}</button>
                    </div>
                    <div class="aw-seek-unit-bar">
                      <div class="aw-tray" role="group" aria-label="快进退步进单位">
                        <button type="button" class="aw-tray-btn" data-aw-seek-unit="frames" data-active="${seekUnit === 'frames' ? '1' : '0'}">按帧</button>
                        <button type="button" class="aw-tray-btn" data-aw-seek-unit="seconds" data-active="${seekUnit === 'seconds' ? '1' : '0'}">按秒</button>
                      </div>
                      <button type="button" class="aw-seek-preset-btn" id="aw-sm-seek-preset-frame" title="填入剪辑逐帧默认：5 / 1 / 30 / 150 帧">逐帧预设</button>
                      <button type="button" class="aw-seek-preset-btn" id="aw-sm-seek-preset-pot" title="填入 PotPlayer 看片默认：5 / 1 / 30 / 60 秒">PotPlayer 预设</button>
                    </div>
                  </div>
                  <div class="aw-seek-step-grid">
                    <label class="aw-seek-step-cell">
                      <span>单按快进退</span>
                      <div class="aw-seek-input-wrap">
                        <input type="number" id="aw-sm-seek-base" class="aw-input aw-reactive-ctrl aw-seek-step-input" min="0" max="3600" step="${seekUnit === 'seconds' ? '0.5' : '1'}" value="${s.mediaSeekStepBase ?? 5}" />
                        <span class="aw-seek-unit-badge">${unitLabel}</span>
                      </div>
                    </label>
                    <label class="aw-seek-step-cell">
                      <span>Shift + 键</span>
                      <div class="aw-seek-input-wrap">
                        <input type="number" id="aw-sm-seek-shift" class="aw-input aw-reactive-ctrl aw-seek-step-input" min="0" max="3600" step="${seekUnit === 'seconds' ? '0.5' : '1'}" value="${s.mediaSeekStepShift ?? 1}" />
                        <span class="aw-seek-unit-badge">${unitLabel}</span>
                      </div>
                    </label>
                    <label class="aw-seek-step-cell">
                      <span>Ctrl + 键</span>
                      <div class="aw-seek-input-wrap">
                        <input type="number" id="aw-sm-seek-ctrl" class="aw-input aw-reactive-ctrl aw-seek-step-input" min="0" max="3600" step="${seekUnit === 'seconds' ? '0.5' : '1'}" value="${s.mediaSeekStepCtrl ?? 30}" />
                        <span class="aw-seek-unit-badge">${unitLabel}</span>
                      </div>
                    </label>
                    <label class="aw-seek-step-cell">
                      <span>Alt + 键</span>
                      <div class="aw-seek-input-wrap">
                        <input type="number" id="aw-sm-seek-alt" class="aw-input aw-reactive-ctrl aw-seek-step-input" min="0" max="3600" step="${seekUnit === 'seconds' ? '0.5' : '1'}" value="${s.mediaSeekStepAlt ?? 150}" />
                        <span class="aw-seek-unit-badge">${unitLabel}</span>
                      </div>
                    </label>
                  </div>
                  <div class="aw-seek-step-hint">任一档位填 0 即停用该修饰键组合；按帧模式在纯音频文件下自动按 30fps 等效换算。</div>

                  <details class="aw-settings-fold aw-settings-fold-inner" id="aw-sm-more-media-keys" ${moreMediaKeysExpanded ? 'open' : ''}>
                    <summary>更多音视频快捷键（逐帧步进 / 全屏 / 倍速，按需展开）</summary>
                    <div class="aw-settings-fold-body">
                      <div class="aw-aux-keys-grid">
                        <div class="aw-aux-key-item">
                          <span>上一帧</span>
                          <div class="aw-hotkey-ctrl">
                            <button type="button" id="aw-sm-media-frame-back-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaFrameBackHotkey" data-recording="0">${fmtHk('mediaFrameBackHotkey', 'Comma')}</button>
                            <button type="button" class="aw-hotkey-reset" data-aw-mhk-clear="mediaFrameBackHotkey" title="清空禁用">清空</button>
                          </div>
                        </div>
                        <div class="aw-aux-key-item">
                          <span>下一帧</span>
                          <div class="aw-hotkey-ctrl">
                            <button type="button" id="aw-sm-media-frame-fwd-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaFrameFwdHotkey" data-recording="0">${fmtHk('mediaFrameFwdHotkey', 'Period')}</button>
                            <button type="button" class="aw-hotkey-reset" data-aw-mhk-clear="mediaFrameFwdHotkey" title="清空禁用">清空</button>
                          </div>
                        </div>
                        <div class="aw-aux-key-item">
                          <span>切换全屏</span>
                          <div class="aw-hotkey-ctrl">
                            <button type="button" id="aw-sm-media-fs-key-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaFullscreenHotkey" data-recording="0">${fmtHk('mediaFullscreenHotkey', '')}</button>
                            <button type="button" class="aw-hotkey-reset" data-aw-mhk-clear="mediaFullscreenHotkey" title="清空禁用">清空</button>
                          </div>
                        </div>
                        <div class="aw-aux-key-item">
                          <span>降低倍速</span>
                          <div class="aw-hotkey-ctrl">
                            <button type="button" id="aw-sm-media-spd-down-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaSpeedDownHotkey" data-recording="0">${fmtHk('mediaSpeedDownHotkey', '')}</button>
                            <button type="button" class="aw-hotkey-reset" data-aw-mhk-clear="mediaSpeedDownHotkey" title="清空禁用">清空</button>
                          </div>
                        </div>
                        <div class="aw-aux-key-item">
                          <span>提高倍速</span>
                          <div class="aw-hotkey-ctrl">
                            <button type="button" id="aw-sm-media-spd-up-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaSpeedUpHotkey" data-recording="0">${fmtHk('mediaSpeedUpHotkey', '')}</button>
                            <button type="button" class="aw-hotkey-reset" data-aw-mhk-clear="mediaSpeedUpHotkey" title="清空禁用">清空</button>
                          </div>
                        </div>
                        <div class="aw-aux-key-item">
                          <span>恢复 1.0×</span>
                          <div class="aw-hotkey-ctrl">
                            <button type="button" id="aw-sm-media-spd-reset-rec" class="aw-hotkey-btn" data-aw-mhk-field="mediaSpeedResetHotkey" data-recording="0">${fmtHk('mediaSpeedResetHotkey', '')}</button>
                            <button type="button" class="aw-hotkey-reset" data-aw-mhk-clear="mediaSpeedResetHotkey" title="清空禁用">清空</button>
                          </div>
                        </div>
                      </div>
                      <div style="display:flex;justify-content:flex-end;margin-top:4px">
                        <button type="button" class="aw-hotkey-reset" id="aw-sm-media-keys-reset-all">恢复全部音视频快捷键默认</button>
                      </div>
                    </div>
                  </details>
                </div>
              </div>

              <details class="aw-settings-fold" id="aw-sm-media-adv-fold" ${mediaAdvExpanded ? 'open' : ''}>
                <summary>视频画布缩放、全屏工具条外观与批注存档（进阶）</summary>
                <div class="aw-settings-fold-body">
                  <div class="aw-form-row" id="aw-sm-row-video-wheel-zoom">
                    <div class="aw-form-label">
                      <strong>在视频画面上用鼠标滚轮直接缩放</strong>
                      <span>默认开启，以光标位置为中心无级放大 1×～5×；关闭后仅按住 Ctrl+滚轮时缩放</span>
                    </div>
                    <input type="checkbox" id="aw-sm-video-wheel-zoom" class="aw-reactive-ctrl" ${s.videoWheelZoomEnabled !== false ? 'checked' : ''} />
                  </div>
                  <div id="aw-sm-fs-strip-adv">
                    <div class="aw-form-row">
                      <div class="aw-form-label">
                        <strong>进入全屏时收起为贴边细条</strong>
                        <span>默认展开为紧凑全屏工具条；开启后进入全屏先收起为贴边细条，点击再展开</span>
                      </div>
                      <input type="checkbox" id="aw-sm-fs-collapsed" class="aw-reactive-ctrl" ${s.videoFullscreenToolbarCollapsed ? 'checked' : ''} />
                    </div>
                    <div class="aw-form-row">
                      <div class="aw-form-label">
                        <strong>固定全屏工具条</strong>
                        <span>开启后播放空闲时不降低全屏工具条不透明度；关闭时闲置自动变淡减少干扰</span>
                      </div>
                      <input type="checkbox" id="aw-sm-fs-pin" class="aw-reactive-ctrl" ${s.videoFullscreenStripPinned ? 'checked' : ''} />
                    </div>
                    <div class="aw-form-row">
                      <div class="aw-form-label">
                        <strong>全屏工具条不透明度</strong>
                        <span>调节展开态全屏工具条的表面不透明度（35%～100%）</span>
                      </div>
                      <div class="aw-range-ctrl">
                        <input type="range" id="aw-sm-fs-opacity" class="aw-reactive-ctrl" min="0.35" max="1" step="0.01" value="${normalizeFsOpacityValue(s.videoFullscreenStripOpacity)}" />
                        <span class="aw-range-val" id="aw-sm-fs-opacity-val">${Math.round(normalizeFsOpacityValue(s.videoFullscreenStripOpacity) * 100)}%</span>
                      </div>
                    </div>
                  </div>
                  <div class="aw-form-row">
                    <div class="aw-form-label">
                      <strong>本地音视频批注存档</strong>
                      <span id="aw-sm-annot-summary">${S.esc(annotSummaryText)}</span>
                    </div>
                    ${
                      currentCallbacks?.onPruneMissingAnnotations
                        ? '<button type="button" class="aw-ghost-btn" id="aw-sm-prune-missing-annot">清理已删除文件的失效存档</button>'
                        : '<span class="aw-link-row-badge">自动持久化</span>'
                    }
                  </div>
                </div>
              </details>
            </div>
          </div>
        `;
      } else if (activeTab === 'storage') {
        const ffStatus = currentCallbacks?.ffmpegStatus || null;
        const ffBadge = ffStatus?.downloading
          ? `下载中 ${Math.round(ffStatus.percent || 0)}%`
          : ffStatus?.available
          ? '已就绪'
          : '未安装';
        const pluginVerBadge = currentCallbacks?.versionInfo?.version ? `v${currentCallbacks.versionInfo.version}` : '';
        const hasNewUpdate = Boolean(
          currentCallbacks?.updateInfo?.ok &&
            (S.computeUpdateStateClient
              ? S.computeUpdateStateClient(currentCallbacks.updateInfo, s.ignoredUpdateVersion || '').updateAvailable &&
                !S.computeUpdateStateClient(currentCallbacks.updateInfo, s.ignoredUpdateVersion || '').isIgnored
              : currentCallbacks.updateInfo.updateAvailable)
        );
        const shouldOpenUpdate = updateFoldExpanded || hasNewUpdate;
        const shouldOpenFfmpeg = ffmpegFoldExpanded || Boolean(ffStatus?.downloading || (ffStatus && ffStatus.available === false));
        tabBody = `
          ${buildAppearanceStudioHtml(s)}

          <div class="aw-settings-group">
            <div class="aw-settings-group-title">全局文件检索与常用标签收纳</div>
            <div class="aw-form-row">
              <div class="aw-form-label">
                <strong>全局文件检索</strong>
                <span>按文件格式、关键词、工作区与时间范围，跨全部历史对话查找曾经打开或生成的本地文件</span>
              </div>
              <button type="button" id="aw-sm-open-file-finder" class="aw-ghost-btn">${S.ICONS.search || ''}<span>打开全局文件检索</span></button>
            </div>
            <div class="aw-form-row">
              <div class="aw-form-label"><strong>原生顶栏自动折叠子标签</strong><span>把子文件收入母页数字徽章，腾出标签栏空间</span></div>
              <input type="checkbox" id="aw-sm-fold" ${s.foldChildTabsInNativeBar !== false ? 'checked' : ''} />
            </div>
            <div class="aw-form-row">
              <div class="aw-form-label"><strong>点击对话文件时不覆盖当前标签页</strong><span>自动保留右侧栏临时预览标签，连续打开多个文件时逐个并列打开</span></div>
              <input type="checkbox" id="aw-sm-preserve-tabs" ${s.preventPreviewTabOverwrite !== false ? 'checked' : ''} />
            </div>
            <div class="aw-form-row" id="aw-sm-row-closeall-key">
              <div class="aw-form-label">
                <strong>一键关闭全部标签页快捷键</strong>
                <span id="aw-sm-closeall-sub">可选：为「关闭全部标签页」绑定快捷键（右键标签页或点伴随条清理按钮随时可用）</span>
              </div>
              <div class="aw-hotkey-ctrl">
                <button type="button" id="aw-sm-closeall-rec" class="aw-hotkey-btn" data-recording="0" title="点击后直接按下组合键，Esc 取消">${S.esc(s.closeAllTabsHotkey ? (S.formatHotkeyLabel ? S.formatHotkeyLabel(s.closeAllTabsHotkey) : s.closeAllTabsHotkey) : '未绑定')}</button>
                <button type="button" id="aw-sm-closeall-clear" class="aw-hotkey-reset" title="清除快捷键绑定" ${s.closeAllTabsHotkey ? '' : 'hidden'}>清除</button>
              </div>
            </div>
            <details class="aw-settings-fold" id="aw-sm-storage-adv-fold" ${storageAdvExpanded ? 'open' : ''}>
              <summary>子文件上限、母页识别与额外扫描目录（进阶）</summary>
              <div class="aw-settings-fold-body">
                ${
                  cdp !== null
                    ? `<div class="aw-form-row">
                        <div class="aw-form-label"><strong>原生侧栏连接状态</strong><span>${cdp.connected ? `已连接主窗口（端口 ${cdp.port}）` : '当前未连接调试端口'}</span></div>
                        ${!cdp.connected && currentCallbacks?.onGenerateLauncher ? '<button type="button" id="aw-sm-launcher" class="aw-ghost-btn">生成调试启动器</button>' : `<span class="aw-link-row-badge">${cdp.connected ? '已在线' : '离线'}</span>`}
                      </div>`
                    : ''
                }
                <div class="aw-form-row">
                  <div class="aw-form-label"><strong>每组保留子文件上限</strong><span>超出后自动清理最早未读且未加锁项</span></div>
                  <input type="number" id="aw-sm-max" class="aw-input" style="width:72px" min="1" max="30" value="${s.maxChildrenPerGroup ?? 6}" />
                </div>
                <div class="aw-form-row">
                  <div class="aw-form-label"><strong>汇总型文档自动设为母页</strong><span>含 3 个以上本地链接的 Markdown 文档自动建立分组</span></div>
                  <input type="checkbox" id="aw-sm-auto" ${s.autoAnchorSummaryMd ? 'checked' : ''} />
                </div>
                <div class="aw-form-row" style="flex-direction:column;align-items:stretch;gap:6px">
                  <div class="aw-form-label"><strong>额外扫描目录（逗号分隔）</strong><span>纳入工作区外的 Obsidian 库等双向链接索引</span></div>
                  <input type="text" id="aw-sm-extra" class="aw-input" value="${S.esc((s.extraScanDirs || []).join(', '))}" placeholder="例如 C:\\Users\\...\\Obsidian 或 /Users/.../Obsidian" />
                </div>
              </div>
            </details>
          </div>

          <details class="aw-settings-fold aw-settings-group-fold" id="aw-sm-ffmpeg-group" ${shouldOpenFfmpeg ? 'open' : ''}>
            <summary><span>音视频解码扩展（FFmpeg）</span><span class="aw-link-row-badge">${S.esc(ffBadge)}</span></summary>
            <div class="aw-settings-fold-body">
              <div id="aw-sm-ffmpeg-box">${renderFfmpegBoxHtml(currentCallbacks?.ffmpegStatus || null)}</div>
            </div>
          </details>

          <details class="aw-settings-fold aw-settings-group-fold" id="aw-sm-update-fold" ${shouldOpenUpdate ? 'open' : ''}>
            <summary><span>版本更新与 Antigravity 适配</span><span class="aw-link-row-badge">${S.esc(hasNewUpdate ? `发现新版本 v${currentCallbacks.updateInfo.latestVersion}` : pluginVerBadge || '检查更新')}</span></summary>
            <div class="aw-settings-fold-body">
            ${(() => {
              const pluginVer = currentCallbacks?.versionInfo?.version || '';
              const fallbackRel = currentCallbacks?.versionInfo?.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases';
              const compat = currentCallbacks?.compatInfo || {};
              const localAgy = compat?.localAntigravity || currentCallbacks?.updateInfo?.localAntigravity || null;
              const agyVerText = localAgy?.installedVersion ? `Antigravity ${localAgy.installedVersion}` : '未自动识别（便携版或自定义路径）';
              const testedRange = compat?.testedRange || 'Antigravity 2.34.x';
              const level = localAgy?.compatLevel || 'unknown';
              const levelLabel =
                level === 'verified'
                  ? '已验证适配'
                  : level === 'same_major'
                  ? '同大版本待测'
                  : level === 'untested'
                  ? '跨版本提醒'
                  : '参考基准';
              const levelTone = level === 'verified' ? 'verified' : 'warn';
              const diag = currentCallbacks?.hostDiag || null;
              const diagOk = diag && diag.hasRedux && diag.hasBrowserCtx && diag.hasRightPane && diag.hasContentWrap;
              const missingHooks = diag
                ? [
                    !diag.hasRedux && '状态同步',
                    !diag.hasBrowserCtx && '文件上下文',
                    !diag.hasRouter && '页面跳转',
                    !diag.hasRightPane && '右侧栏容器',
                    !diag.hasContentWrap && '文档内容区',
                  ].filter(Boolean)
                : [];
              return `
                <div class="aw-compat-grid">
                  <div class="aw-compat-item">
                    <span>插件版本 / 已验证宿主</span>
                    <strong>${pluginVer ? `v${S.esc(pluginVer)} · ` : ''}${S.esc(testedRange)}</strong>
                  </div>
                  <div class="aw-compat-item">
                    <span>本机 Antigravity 状态</span>
                    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                      <strong>${S.esc(agyVerText)}</strong>
                      <span class="aw-compat-pill" data-level="${levelTone}">${levelLabel}</span>
                    </div>
                  </div>
                </div>
                ${
                  diag
                    ? `<div class="aw-compat-diag">${
                        diagOk
                          ? '原生侧边栏连接自检：文档面板、标签切换与侧栏容器均正常就绪。'
                          : `原生侧边栏部分连接未就绪（${S.esc(missingHooks.join('、') || '侧栏容器')}）：若软件刚升级导致侧栏异常，可使用官方侧栏「锚点轮盘工作台」并检查插件更新。`
                      }</div>`
                    : `<div class="aw-compat-diag">${S.esc(
                        compat?.nativeEnhancerNotice ||
                          '原生侧栏增强依赖窗口调试接口，Antigravity 大版本升级后可能需要随插件同步更新；独立侧栏「锚点轮盘工作台」基于官方接口，跨版本更稳定。'
                      )}</div>`
                }
                <div class="aw-form-row">
                  <div class="aw-form-label"><strong>启动时与后台静默检查 GitHub 更新</strong><span>发现未忽略的新版本时温和推送提醒；可跳过某一版本，待下个新版发布再恢复提示</span></div>
                  <input type="checkbox" id="aw-sm-auto-update" ${s.autoCheckUpdates !== false ? 'checked' : ''} />
                </div>
                <div class="aw-form-row">
                  <div class="aw-form-label"><strong>检查 GitHub Releases 最新版本</strong><span>支持在插件内一键检查并原地升级，自动校验 SHA-256 并保留全部个人数据</span></div>
                  <button type="button" id="aw-sm-check-update" class="aw-ghost-btn">${currentCallbacks?.onCheckUpdate ? '立即检查更新' : '打开 Releases'}</button>
                </div>
                <div class="aw-update-box" id="aw-sm-update-box">
                  ${renderUpdateBoxHtml(currentCallbacks?.updateInfo || null, pluginVer, fallbackRel, s.ignoredUpdateVersion || '', currentUpdateApplyState)}
                </div>
              `;
            })()}
            </div>
          </details>

          <details class="aw-settings-fold aw-settings-group-fold" id="aw-sm-evicted-fold" ${evictedFoldExpanded ? 'open' : ''}>
            <summary><span>最近自动清理的文件（点击恢复）</span><span class="aw-link-row-badge">${evicted.length} 项</span></summary>
            <div class="aw-settings-fold-body">
            ${
              evicted.length
                ? evicted
                    .slice(0, 5)
                    .map(
                      (r) => `
                  <button type="button" class="aw-link-row" data-aw-sm-restore="${S.esc(r.path)}" data-aw-sm-rgrp="${S.esc(r.groupId || '')}">
                    <div class="aw-link-row-top">
                      <span class="aw-link-row-title">${S.esc(r.title)}</span>
                      <span class="aw-link-row-badge">恢复</span>
                    </div>
                  </button>`
                    )
                    .join('')
                : '<div class="aw-link-row-snippet">暂无被自动清理的文件。</div>'
            }
            </div>
          </details>
        `;
      } else if (activeTab === 'conflicts') {
        const rep = conflictReport;
        const summary = rep?.summary || (S.summarizeConflictItemsClient ? S.summarizeConflictItemsClient(rep?.items || [], draft?.ignoredConflictIds || []) : {
          totalActive: 0, actionableCount: 0, confirmedCount: 0, potentialCount: 0, noticeCount: 0,
          ignoredCount: 0, shouldExpandTab: false, highestSeverity: 'none', affectedAreas: [], activeItems: [], ignoredItems: [],
        });
        const allActive = Array.isArray(summary.activeItems) ? summary.activeItems : [];
        const ignoredItems = Array.isArray(summary.ignoredItems) ? summary.ignoredItems : [];
        const areaCounts = { all: allActive.length, interaction: 0, tabs: 0, preview: 0, appearance: 0 };
        for (const it of allActive) {
          const itemAreas = Array.isArray(it.areas) && it.areas.length ? it.areas : [it.area || 'interaction'];
          for (const a of new Set(itemAreas)) {
            if (Object.prototype.hasOwnProperty.call(areaCounts, a)) areaCounts[a]++;
          }
        }
        if (conflictAreaFilter !== 'all' && !areaCounts[conflictAreaFilter]) {
          conflictAreaFilter = 'all';
        }
        const visibleItems =
          conflictAreaFilter === 'all'
            ? allActive
            : allActive.filter((it) => {
                const itemAreas = Array.isArray(it.areas) && it.areas.length ? it.areas : [it.area || 'interaction'];
                return itemAreas.includes(conflictAreaFilter);
              });

        const heroSev = conflictError
          ? 'error'
          : conflictScanning && !rep
          ? 'scanning'
          : summary.highestSeverity || 'none';
        const scanScopeText = rep
          ? rep.backendAvailable === false
            ? '当前仅完成页面运行状态检测（重新开关一次本插件后可同步扫描本机其他插件）'
            : `已扫描 ${rep.scannedCount || 0} 个已启用插件${rep.hasRuntimeProbe ? '与当前页面' : ''}`
          : '正在检查已启用插件与当前页面…';
        let heroTitle = '当前没有发现插件冲突';
        let heroSub = scanScopeText;
        if (conflictScanning && !rep) {
          heroTitle = '正在检查已启用插件与当前页面…';
          heroSub = '请稍候';
        } else if (conflictError) {
          heroTitle = '暂时无法完成插件冲突检测';
          heroSub = conflictError;
        } else if (summary.confirmedCount > 0) {
          heroTitle =
            summary.potentialCount > 0
              ? `发现 ${summary.confirmedCount} 项明确冲突，另有 ${summary.potentialCount} 项可能重叠`
              : `发现 ${summary.confirmedCount} 项明确冲突`;
          heroSub = scanScopeText;
        } else if (summary.potentialCount > 0) {
          heroTitle = `发现 ${summary.potentialCount} 项可能冲突`;
          heroSub = scanScopeText;
        } else if (summary.noticeCount > 0) {
          heroTitle = `未发现明确冲突（有 ${summary.noticeCount} 项轻度留意）`;
          heroSub = scanScopeText;
        }

        const renderConflictCard = (it) => {
          const isOpen = expandedConflictIds.has(it.id);
          const baseSevLabel = CONFLICT_SEVERITY_LABELS[it.severity] || '轻度留意';
          const sevLabel = it.liveCaught ? `${baseSevLabel} · 刚才触发` : baseSevLabel;
          const primaryArea = CONFLICT_AREA_LABELS[it.area] || '常规交互';
          const sourceName = it.sourceName || '其他插件';
          const evList = Array.isArray(it.evidence) ? it.evidence : [];
          const sugList = Array.isArray(it.suggestions) ? it.suggestions : [];
          return `
            <article class="aw-cf-card" data-aw-cf-card="${S.esc(it.id)}" data-severity="${S.esc(it.severity || 'notice')}" data-open="${isOpen ? '1' : '0'}">
              <button type="button" class="aw-cf-card-head" data-aw-cf-toggle="${S.esc(it.id)}" aria-expanded="${isOpen ? 'true' : 'false'}">
                <span class="aw-cf-card-spine" aria-hidden="true"></span>
                <span class="aw-cf-card-main">
                  <span class="aw-cf-card-top">
                    <span class="aw-cf-card-title">${S.esc(it.title || '插件功能重叠')}</span>
                    <span class="aw-cf-meta-tag" data-kind="${it.liveCaught ? 'live' : 'sev'}" data-severity="${S.esc(it.severity || 'notice')}">${S.esc(sevLabel)}</span>
                    <span class="aw-cf-card-source">${S.esc(sourceName)} · ${S.esc(primaryArea)}</span>
                  </span>
                  <span class="aw-cf-card-summary">${S.esc(it.summary || '')}</span>
                </span>
                <span class="aw-cf-card-chevron">
                  <span class="aw-cf-chevron-txt">${isOpen ? '收起' : '详情'}</span>
                  ${S.ICONS.chevronDown}
                </span>
              </button>
              <div class="aw-cf-detail-wrap">
                <div class="aw-cf-detail-inner">
                  <div class="aw-cf-detail-body">
                    ${it.why ? `<div class="aw-cf-detail-block"><div class="aw-cf-detail-label">为什么会冲突</div><p class="aw-cf-detail-text">${S.esc(it.why)}</p></div>` : ''}
                    ${
                      evList.length || it.switchName
                        ? `<div class="aw-cf-detail-block"><div class="aw-cf-detail-label">来源与当前状态</div><ul class="aw-cf-detail-list">${evList.map((line) => `<li>${S.esc(line)}</li>`).join('')}</ul></div>`
                        : ''
                    }
                    ${
                      sugList.length
                        ? `<div class="aw-cf-detail-block"><div class="aw-cf-detail-label">可以这样处理</div><ul class="aw-cf-detail-list">${sugList.map((line) => `<li>${S.esc(line)}</li>`).join('')}</ul></div>`
                        : ''
                    }
                    <div class="aw-cf-detail-actions">
                      ${
                        it.quickAction?.kind === 'disable_own_ctx_menu'
                          ? `<button type="button" class="aw-ghost-btn aw-cf-act-btn aw-cf-act-primary" data-aw-cf-disable-own-ctx="1">${S.esc(it.quickAction.label || '停用本插件右键菜单')}</button>`
                          : it.quickAction?.targetTab
                          ? `<button type="button" class="aw-ghost-btn aw-cf-act-btn aw-cf-act-primary" data-aw-cf-jump-tab="${S.esc(it.quickAction.targetTab)}" data-aw-cf-jump-sel="${S.esc(it.quickAction.focusSelector || '')}">${S.esc(it.quickAction.label || '前往相关设置')}</button>`
                          : ''
                      }
                      <button type="button" class="aw-ghost-btn aw-cf-act-btn" data-aw-cf-ignore="${S.esc(it.id)}">忽略此项</button>
                    </div>
                  </div>
                </div>
              </div>
            </article>
          `;
        };

        tabBody = `
          <div class="aw-cf-stage">
            <div class="aw-cf-hero" data-severity="${S.esc(heroSev)}">
              <div class="aw-cf-hero-lead">
                <span class="aw-cf-hero-spine" aria-hidden="true"></span>
                <div class="aw-cf-hero-copy">
                  <strong class="aw-cf-hero-title">${S.esc(heroTitle)}</strong>
                  <span class="aw-cf-hero-sub">${S.esc(heroSub)}</span>
                </div>
              </div>
              <div class="aw-cf-hero-actions">
                <button type="button" class="aw-ghost-btn aw-cf-rescan-btn" id="aw-sm-cf-rescan" ${conflictScanning ? 'disabled' : ''}>
                  ${S.ICONS.refresh || ''}
                  <span>${conflictScanning ? '检测中…' : '重新检测'}</span>
                </button>
              </div>
            </div>

            ${
              allActive.length > 0
                ? `<div class="aw-cf-area-bar" role="tablist" aria-label="按受影响功能筛选">
                    ${CONFLICT_AREAS.map((a) => {
                      const cnt = areaCounts[a.id] || 0;
                      const isSel = conflictAreaFilter === a.id;
                      const areaItems =
                        a.id === 'all'
                          ? []
                          : allActive.filter((it) =>
                              (Array.isArray(it.areas) ? it.areas : [it.area]).includes(a.id)
                            );
                      const areaSev = areaItems.some((it) => it.severity === 'confirmed')
                        ? 'confirmed'
                        : areaItems.some((it) => it.severity === 'potential')
                        ? 'potential'
                        : '';
                      return `<button type="button" class="aw-cf-area-btn" data-aw-cf-area="${a.id}" data-active="${isSel ? '1' : '0'}" data-empty="${cnt === 0 ? '1' : '0'}" ${cnt === 0 && a.id !== 'all' ? 'disabled' : ''}>
                        ${areaSev ? `<span class="aw-cf-area-dot" data-severity="${areaSev}" aria-hidden="true"></span>` : ''}
                        <span>${S.esc(a.label)}</span>
                        ${cnt > 0 ? `<span class="aw-cf-area-num">${cnt}</span>` : ''}
                      </button>`;
                    }).join('')}
                  </div>`
                : ''
            }

            ${
              conflictError
                ? `<div class="aw-cf-empty" data-tone="error">
                    <div class="aw-cf-empty-title">未能读取冲突检测结果</div>
                    <div class="aw-cf-empty-desc">${S.esc(conflictError)}</div>
                    <button type="button" class="aw-ghost-btn" id="aw-sm-cf-retry">重试检测</button>
                  </div>`
                : visibleItems.length > 0
                ? `<div class="aw-cf-list">${visibleItems.map(renderConflictCard).join('')}</div>`
                : !conflictScanning
                ? `<div class="aw-cf-empty">
                    <div class="aw-cf-empty-head">
                      ${S.ICONS.checkCircle || ''}
                      <span>各项日常交互均已通过排查</span>
                    </div>
                    <div class="aw-cf-check-grid">
                      <div class="aw-cf-check-item">${S.ICONS.checkCircle || ''}<span>右键菜单与鼠标中键/侧键</span></div>
                      <div class="aw-cf-check-item">${S.ICONS.checkCircle || ''}<span>快捷键与中文输入法</span></div>
                      <div class="aw-cf-check-item">${S.ICONS.checkCircle || ''}<span>右侧标签栏与文档预览</span></div>
                      <div class="aw-cf-check-item">${S.ICONS.checkCircle || ''}<span>全局样式与界面连接</span></div>
                    </div>
                  </div>`
                : ''
            }

            ${
              ignoredItems.length > 0
                ? `<details class="aw-settings-fold aw-cf-ignored-fold" id="aw-sm-cf-ignored-fold">
                    <summary><span>已忽略的提醒</span><span class="aw-link-row-badge">${ignoredItems.length} 项</span></summary>
                    <div class="aw-settings-fold-body">
                      <div class="aw-cf-ignored-list">
                        ${ignoredItems
                          .map(
                            (it) => `<div class="aw-cf-ignored-row">
                              <div class="aw-cf-ignored-info">
                                <strong>${S.esc(it.title || it.id)}</strong>
                                <span>${S.esc(it.sourceName || '其他插件')} · ${S.esc(CONFLICT_SEVERITY_LABELS[it.severity] || '留意')}</span>
                              </div>
                              <button type="button" class="aw-ghost-btn aw-cf-act-btn" data-aw-cf-restore="${S.esc(it.id)}">恢复显示</button>
                            </div>`
                          )
                          .join('')}
                      </div>
                      <div class="aw-cf-ignored-foot">
                        <button type="button" class="aw-ghost-btn aw-cf-act-btn" id="aw-sm-cf-restore-all">全部恢复显示</button>
                      </div>
                    </div>
                  </details>`
                : ''
            }
          </div>
        `;
      }

      const footHintText = FOOTER_HINTS[activeTab] !== undefined ? FOOTER_HINTS[activeTab] : FOOTER_HINTS.modes;
      const cfSum =
        conflictReport?.summary ||
        (S.summarizeConflictItemsClient
          ? S.summarizeConflictItemsClient(conflictReport?.items || [], draft?.ignoredConflictIds || [])
          : { actionableCount: 0, confirmedCount: 0, potentialCount: 0, shouldExpandTab: false, highestSeverity: 'none' });
      const spineShouldExpand = activeTab === 'conflicts' || Boolean(cfSum.shouldExpandTab);
      const spineAnimateIntro = spineShouldExpand && !spineHasPlayedIntro && activeTab !== 'conflicts';
      const spineInitialExpanded = spineAnimateIntro ? false : spineShouldExpand;
      const spineSeverity =
        cfSum.confirmedCount > 0 ? 'confirmed' : cfSum.potentialCount > 0 ? 'potential' : cfSum.noticeCount > 0 ? 'notice' : 'calm';
      const spineLabel = cfSum.actionableCount > 0 ? '插件冲突' : '冲突检测';
      const spineTooltip =
        cfSum.actionableCount > 0
          ? `检测到 ${cfSum.actionableCount} 项插件冲突（点击查看原因与来源）`
          : '插件冲突检测 · 当前正常（点击展开查看或重新检测）';

      modal.innerHTML = `
        <div class="aw-settings-head">
          <div class="aw-settings-head-title">
            ${S.ICONS.wheel}
            <span class="aw-popover-title">锚点轮盘设置与交互图解</span>
          </div>
          <div class="aw-settings-head-nav">
            <div class="aw-tray aw-settings-head-tabs">
              <button type="button" class="aw-tray-btn" data-aw-sm-tab="modes" data-active="${activeTab === 'modes' ? '1' : '0'}">交互模式与图解</button>
              <button type="button" class="aw-tray-btn" data-aw-sm-tab="categories" data-active="${activeTab === 'categories' ? '1' : '0'}">轮盘分类</button>
              <button type="button" class="aw-tray-btn" data-aw-sm-tab="preview" data-active="${activeTab === 'preview' ? '1' : '0'}">内容预览</button>
              <button type="button" class="aw-tray-btn" data-aw-sm-tab="storage" data-active="${activeTab === 'storage' ? '1' : '0'}">外观与高级</button>
            </div>
            <button type="button"
              class="aw-conflict-spine-tab"
              id="aw-sm-conflict-spine"
              data-aw-sm-conflict-tab="1"
              data-active="${activeTab === 'conflicts' ? '1' : '0'}"
              data-expanded="${spineInitialExpanded ? '1' : '0'}"
              data-severity="${spineSeverity}"
              data-peek-label="${S.esc(cfSum.actionableCount > 0 ? `发现 ${cfSum.actionableCount} 项冲突` : '冲突检测 · 正常')}"
              title="${S.esc(spineTooltip)}"
              aria-label="${S.esc(spineTooltip)}">
              <span class="aw-conflict-spine-bar" aria-hidden="true"></span>
              <span class="aw-conflict-spine-content">
                <span class="aw-conflict-spine-inner">
                  <span class="aw-conflict-spine-label">${S.esc(spineLabel)}</span>
                  ${cfSum.actionableCount > 0 ? `<span class="aw-conflict-spine-count">${cfSum.actionableCount}</span>` : ''}
                </span>
              </span>
            </button>
          </div>
          <button type="button" class="aw-tray-btn aw-settings-close-btn" id="aw-sm-close" title="关闭">${S.ICONS.close}</button>
        </div>
        <div class="aw-settings-body">${tabBody}</div>
        <div class="aw-settings-foot">
          <span class="aw-settings-foot-hint">${S.esc(footHintText)}</span>
          <div class="aw-settings-foot-actions">
            <button type="button" class="aw-ghost-btn" id="aw-sm-cancel">取消</button>
            <button type="button" class="aw-primary-btn" id="aw-sm-save">保存并应用</button>
          </div>
        </div>
      `;

      if (spineAnimateIntro) {
        spineHasPlayedIntro = true;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const sp = modal.querySelector('#aw-sm-conflict-spine');
            if (sp && sp.isConnected) sp.setAttribute('data-expanded', '1');
          });
        });
      } else if (spineShouldExpand) {
        spineHasPlayedIntro = true;
      }

      // Apply strict single-active / rest-dimmed tri-state right after mount
      updateLiveGuides(modal);

      modal.querySelectorAll('[data-aw-focus-ch]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFromDom(modal);
          focusChannel = btn.getAttribute('data-aw-focus-ch') || 'middle';
          updateLiveGuides(modal);
        });
      });

      modal.querySelectorAll('[data-aw-cat-prev]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          activeCatPreview = btn.getAttribute('data-aw-cat-prev') || 'bilateral';
          modal.querySelectorAll('[data-aw-cat-prev]').forEach((b) => {
            b.setAttribute('data-active', b.getAttribute('data-aw-cat-prev') === activeCatPreview ? '1' : '0');
          });
          modal.querySelector('#aw-sm-cat-live-preview')?.setAttribute('data-narrow-active', activeCatPreview);
        });
      });

      modal.querySelectorAll('[data-aw-guide-card]').forEach((card) => {
        card.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFromDom(modal);
          applyCardSelection(modal, card.getAttribute('data-aw-guide-card'));
        });
      });

      modal.querySelectorAll('.aw-reactive-ctrl').forEach((ctrl) => {
        if (ctrl.closest('.aw-rule-list')) return; // bound by bindRuleRowEvents
        const evtName =
          ctrl.tagName === 'INPUT' && (ctrl.type === 'text' || ctrl.type === 'number' || ctrl.type === 'range')
            ? 'input'
            : 'change';
        ctrl.addEventListener(evtName, () => {
          stopHotkeyRecording(modal);
          syncDraftFromDom(modal);
          if (['aw-sm-middle', 'aw-sm-trigger-btn', 'aw-sm-trigger-mod'].includes(ctrl.id)) focusChannel = 'middle';
          else if (['aw-sm-tab-mode', 'aw-sm-tab-en', 'aw-sm-tab-close'].includes(ctrl.id)) focusChannel = 'tab';
          updateLiveGuides(modal);
        });
      });

      modal.querySelector('#aw-sm-hotkey-rec')?.addEventListener('click', (e) => {
        e.stopPropagation();
        syncDraftFromDom(modal);
        focusChannel = 'tab';
        if (isRecordingHotkey) {
          stopHotkeyRecording(modal);
        } else {
          stopHotkeyRecording(modal);
          clearHotkeyFeedback();
          isRecordingHotkey = true;
          updateLiveGuides(modal);
        }
      });

      modal.querySelector('#aw-sm-hotkey-reset')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        if (draft) draft.tabCustomHotkey = 'Tab';
        focusChannel = 'tab';
        updateLiveGuides(modal);
      });

      modal.querySelector('#aw-sm-closeall-rec')?.addEventListener('click', (e) => {
        e.stopPropagation();
        syncDraftFromDom(modal);
        if (isRecordingCloseAllHotkey) {
          stopHotkeyRecording(modal);
        } else {
          stopHotkeyRecording(modal);
          clearCloseAllHotkeyFeedback();
          isRecordingCloseAllHotkey = true;
          updateLiveGuides(modal);
        }
      });

      modal.querySelector('#aw-sm-closeall-clear')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        if (draft) draft.closeAllTabsHotkey = '';
        updateLiveGuides(modal);
      });

      // Generalized media hotkey recorders (Play/Pause, Seek Back/Fwd, Frame Back/Fwd, Fullscreen, Speed)
      modal.querySelectorAll('[data-aw-mhk-field]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFromDom(modal);
          const field = btn.getAttribute('data-aw-mhk-field') || 'mediaPlayPauseHotkey';
          if (isRecordingMediaHotkey && recordingMediaKeyTarget === field) {
            stopHotkeyRecording(modal);
          } else {
            stopHotkeyRecording(modal);
            isRecordingMediaHotkey = true;
            recordingMediaKeyTarget = field;
            updateLiveGuides(modal);
          }
        });
      });

      modal.querySelectorAll('[data-aw-mhk-reset]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stopHotkeyRecording(modal);
          const field = btn.getAttribute('data-aw-mhk-reset');
          const fm = field ? MEDIA_HOTKEY_FIELDS[field] : null;
          if (draft && fm) draft[field] = fm.def;
          updateLiveGuides(modal);
        });
      });

      modal.querySelectorAll('[data-aw-mhk-clear]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stopHotkeyRecording(modal);
          const field = btn.getAttribute('data-aw-mhk-clear');
          if (draft && field && MEDIA_HOTKEY_FIELDS[field]) draft[field] = '';
          updateLiveGuides(modal);
        });
      });

      const syncSeekInputsFromDraft = () => {
        if (!draft) return;
        const map = {
          '#aw-sm-seek-base': draft.mediaSeekStepBase,
          '#aw-sm-seek-shift': draft.mediaSeekStepShift,
          '#aw-sm-seek-ctrl': draft.mediaSeekStepCtrl,
          '#aw-sm-seek-alt': draft.mediaSeekStepAlt,
        };
        for (const [sel, v] of Object.entries(map)) {
          const inp = modal.querySelector(sel);
          if (inp) inp.value = String(v ?? 0);
        }
      };

      modal.querySelectorAll('[data-aw-seek-unit]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stopHotkeyRecording(modal);
          syncDraftFromDom(modal);
          const unit = btn.getAttribute('data-aw-seek-unit') === 'seconds' ? 'seconds' : 'frames';
          if (draft && draft.mediaSeekUnit !== unit) {
            draft.mediaSeekUnit = unit;
            // Smart default suggestion when switching between frames & seconds if still at previous preset values
            if (unit === 'seconds' && draft.mediaSeekStepBase === 5 && draft.mediaSeekStepAlt === 150) {
              draft.mediaSeekStepBase = 5;
              draft.mediaSeekStepShift = 1;
              draft.mediaSeekStepCtrl = 30;
              draft.mediaSeekStepAlt = 60;
              syncSeekInputsFromDraft();
            } else if (unit === 'frames' && draft.mediaSeekStepBase === 5 && draft.mediaSeekStepAlt === 60) {
              draft.mediaSeekStepBase = 5;
              draft.mediaSeekStepShift = 1;
              draft.mediaSeekStepCtrl = 30;
              draft.mediaSeekStepAlt = 150;
              syncSeekInputsFromDraft();
            }
          }
          updateLiveGuides(modal);
        });
      });

      modal.querySelector('#aw-sm-seek-preset-frame')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        if (!draft) return;
        draft.mediaSeekUnit = 'frames';
        draft.mediaSeekBackHotkey = 'ArrowLeft';
        draft.mediaSeekFwdHotkey = 'ArrowRight';
        draft.mediaSeekStepBase = 5;
        draft.mediaSeekStepShift = 1;
        draft.mediaSeekStepCtrl = 30;
        draft.mediaSeekStepAlt = 150;
        syncSeekInputsFromDraft();
        updateLiveGuides(modal);
      });

      modal.querySelector('#aw-sm-seek-preset-pot')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        if (!draft) return;
        draft.mediaSeekUnit = 'seconds';
        draft.mediaSeekBackHotkey = 'ArrowLeft';
        draft.mediaSeekFwdHotkey = 'ArrowRight';
        draft.mediaSeekStepBase = 5;
        draft.mediaSeekStepShift = 1;
        draft.mediaSeekStepCtrl = 30;
        draft.mediaSeekStepAlt = 60;
        draft.mediaFrameBackHotkey = 'D';
        draft.mediaFrameFwdHotkey = 'F';
        syncSeekInputsFromDraft();
        updateLiveGuides(modal);
      });

      modal.querySelector('#aw-sm-media-keys-reset-all')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        if (!draft) return;
        for (const [k, fm] of Object.entries(MEDIA_HOTKEY_FIELDS)) {
          draft[k] = fm.def;
        }
        draft.mediaSeekUnit = 'frames';
        draft.mediaSeekStepBase = 5;
        draft.mediaSeekStepShift = 1;
        draft.mediaSeekStepCtrl = 30;
        draft.mediaSeekStepAlt = 150;
        syncSeekInputsFromDraft();
        updateLiveGuides(modal);
      });

      modal.querySelector('#aw-sm-prune-missing-annot')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!currentCallbacks?.onPruneMissingAnnotations) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const res = await currentCallbacks.onPruneMissingAnnotations();
          const removed = Number(res?.removedCount || 0);
          const sumEl = modal.querySelector('#aw-sm-annot-summary');
          if (sumEl) {
            sumEl.textContent = removed > 0 ? `已清理 ${removed} 份已删除文件的失效存档` : '当前没有需要清理的失效存档';
          }
          if (currentCallbacks?.onListAnnotations) {
            const listRes = await currentCallbacks.onListAnnotations().catch(() => null);
            if (listRes?.ok && Array.isArray(listRes.records)) {
              savedAnnotSummary = {
                total: listRes.records.length,
                pending: listRes.records.filter((r) => r.pendingCount > 0).length,
                missing: listRes.records.filter((r) => !r.fileExists).length,
              };
            }
          }
        } catch {} finally {
          btn.disabled = false;
        }
      });

      modal.querySelector('#aw-sm-open-file-finder')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const cb = currentCallbacks?.onOpenFileFinder;
        close();
        cb?.();
      });

      modal.querySelectorAll('[data-aw-tab-action]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stopHotkeyRecording(modal);
          syncDraftFromDom(modal);
          if (draft) draft.tabTriggerAction = btn.getAttribute('data-aw-tab-action') === 'hold' ? 'hold' : 'toggle';
          focusChannel = 'tab';
          updateLiveGuides(modal);
        });
      });

      modal.querySelectorAll('[data-aw-sens]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stopHotkeyRecording(modal);
          syncDraftFromDom(modal);
          const val = btn.getAttribute('data-aw-sens');
          if (draft && ['fast', 'balanced', 'safe'].includes(val)) draft.wheelHoldSensitivity = val;
          focusChannel = 'middle';
          updateLiveGuides(modal);
        });
      });

      modal.querySelector('#aw-sm-adv-trigger')?.addEventListener('toggle', (e) => {
        advTriggerExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-more-media-keys')?.addEventListener('toggle', (e) => {
        moreMediaKeysExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-media-adv-fold')?.addEventListener('toggle', (e) => {
        mediaAdvExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-doc-adv-fold')?.addEventListener('toggle', (e) => {
        docAdvExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-storage-adv-fold')?.addEventListener('toggle', (e) => {
        storageAdvExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-ffmpeg-group')?.addEventListener('toggle', (e) => {
        ffmpegFoldExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-update-fold')?.addEventListener('toggle', (e) => {
        updateFoldExpanded = Boolean(e.currentTarget?.open);
      });
      modal.querySelector('#aw-sm-evicted-fold')?.addEventListener('toggle', (e) => {
        evictedFoldExpanded = Boolean(e.currentTarget?.open);
      });

      modal.querySelectorAll('.aw-layout-slot-sel[data-aw-layout-slot]').forEach((sel) => {
        sel.addEventListener('change', () => {
          stopHotkeyRecording(modal);
          if (!draft) return;
          const slotKey = sel.getAttribute('data-aw-layout-slot');
          const nextVal = sel.value;
          if (!slotKey || !VALID_MAIN_LAYOUT_ACTIONS.has(nextVal)) return;
          const slots = normalizeDraftLayoutSlots(draft.mainChatLayoutSlots);
          const prevVal = slots[slotKey];
          if (nextVal !== 'none' && nextVal !== prevVal) {
            const dupKey = MAIN_LAYOUT_SLOT_KEYS.find((k) => k !== slotKey && slots[k] === nextVal);
            if (dupKey) {
              slots[dupKey] = prevVal;
              const dupSel = modal.querySelector(`.aw-layout-slot-sel[data-aw-layout-slot="${dupKey}"]`);
              if (dupSel) dupSel.value = prevVal;
            }
          }
          slots[slotKey] = nextVal;
          draft.mainChatLayoutSlots = slots;
          const resetBtnEl = modal.querySelector('#aw-sm-layout-slots-reset');
          if (resetBtnEl) resetBtnEl.hidden = isDefaultLayoutSlots(slots);
        });
      });

      modal.querySelector('#aw-sm-layout-slots-reset')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        if (!draft) return;
        const fresh = { ...DEFAULT_MAIN_LAYOUT_SLOTS };
        draft.mainChatLayoutSlots = fresh;
        modal.querySelectorAll('.aw-layout-slot-sel[data-aw-layout-slot]').forEach((sel) => {
          const sk = sel.getAttribute('data-aw-layout-slot');
          if (sk && fresh[sk]) sel.value = fresh[sk];
        });
        const resetBtnEl = modal.querySelector('#aw-sm-layout-slots-reset');
        if (resetBtnEl) resetBtnEl.hidden = true;
      });

      if (activeTab === 'categories') {
        bindRuleRowEvents(modal);
        bindPresetBarEvents(modal);
      }

      modal.querySelector('#aw-sm-reset-rules')?.addEventListener('click', (e) => {
        e.stopPropagation();
        syncDraftFromDom(modal);
        const defs = Array.isArray(S.DEFAULT_CATEGORY_RULES) ? S.DEFAULT_CATEGORY_RULES : [];
        editingRules = defs.map((r) => ({
          id: r.id,
          label: r.label,
          extensionsRaw: (r.extensions || []).join(', '),
        }));
        const compiled = compileValidRulesFromEditing();
        if (compiled.length && draft) draft.categoryRules = compiled;
        setPresetFeedback('已重置为默认四分类草稿，点底部「保存并应用」生效', '', modal);
        renderCategoryRulesDom(modal, { focusLast: false });
      });

      modal.querySelectorAll('[data-aw-sm-tab]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          stopHotkeyRecording(modal);
          syncDraftFromDom(modal);
          activeTab = btn.getAttribute('data-aw-sm-tab');
          render();
        });
      });

      modal.querySelector('#aw-sm-conflict-spine')?.addEventListener('click', (e) => {
        e.stopPropagation();
        stopHotkeyRecording(modal);
        syncDraftFromDom(modal);
        activeTab = 'conflicts';
        render();
      });

      modal.querySelector('#aw-sm-add-rule')?.addEventListener('click', (e) => {
        e.stopPropagation();
        syncDraftFromDom(modal);
        if (editingRules.length < 8) {
          const nextNum = editingRules.length + 1;
          editingRules.push({
            id: `custom_${Date.now().toString(36).slice(-4)}_${nextNum}`,
            label: `分类${nextNum}`,
            extensionsRaw: 'log',
          });
          const compiled = compileValidRulesFromEditing();
          if (compiled.length) draft.categoryRules = compiled;
          renderCategoryRulesDom(modal, { focusLast: true });
        }
      });

      bindUpdateBoxButtons(modal);

      modal.querySelector('#aw-sm-check-update')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const box = modal.querySelector('#aw-sm-update-box');
        const pluginVer = currentCallbacks?.versionInfo?.version || '';
        const fallbackRel = currentCallbacks?.versionInfo?.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases';
        if (!currentCallbacks?.onCheckUpdate) {
          doc.defaultView?.open?.(fallbackRel, '_blank', 'noopener');
          return;
        }
        btn.disabled = true;
        const prevText = btn.textContent;
        btn.textContent = '检查中...';
        try {
          const res = await currentCallbacks.onCheckUpdate(true);
          if (currentCallbacks) currentCallbacks.updateInfo = res;
          if (res?.applyState && !currentUpdateApplyState?.applying) {
            currentUpdateApplyState = res.applyState;
          }
          if (box) {
            box.innerHTML = renderUpdateBoxHtml(res, pluginVer, fallbackRel, draft?.ignoredUpdateVersion || '', currentUpdateApplyState);
            bindUpdateBoxButtons(modal);
          }
        } catch (err) {
          if (box) {
            box.innerHTML = renderUpdateBoxHtml({ ok: false, error: String(err?.message || err) }, pluginVer, fallbackRel, draft?.ignoredUpdateVersion || '', currentUpdateApplyState);
          }
        } finally {
          btn.disabled = false;
          btn.textContent = prevText;
        }
      });

      modal.querySelector('#aw-sm-launcher')?.addEventListener('click', async () => {
        await currentCallbacks?.onGenerateLauncher?.();
      });

      modal.querySelectorAll('[data-aw-sm-restore]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const p = btn.getAttribute('data-aw-sm-restore');
          const gid = btn.getAttribute('data-aw-sm-rgrp');
          close();
          await currentCallbacks?.onRestoreEvicted?.(p, gid);
        });
      });

      modal.querySelector('#aw-sm-close')?.addEventListener('click', close);
      modal.querySelector('#aw-sm-cancel')?.addEventListener('click', close);
      modal.querySelector('#aw-sm-save')?.addEventListener('click', async () => {
        syncDraftFromDom(modal);
        const compiled = compileValidRulesFromEditing();
        if (compiled.length) draft.categoryRules = compiled;
        syncLegacyFromLevels(draft);
        const win = doc.defaultView;
        writeLocalSoundwaveMap(win, draft.wheelSoundwaveByTheme);
        writeLsValue(win, LS_MOTION_MAP_KEY, draft.wheelMotionLevelByTheme);
        writeLsValue(win, LS_EFFECT_KEY, draft.wheelDynamicEffect);
        const payload = {
          ...draft,
          theme: draft.theme || 'auto',
          explicitThemePanelScope: draft.explicitThemePanelScope === 'full_panel' ? 'full_panel' : 'controls_only',
          sidebarPreviewLimitWidth: Boolean(draft.sidebarPreviewLimitWidth),
          videoWheelZoomEnabled: draft.videoWheelZoomEnabled !== false,
          videoFullscreenStripSide: normalizeFsSideValue(draft.videoFullscreenStripSide, draft.videoFullscreenControlMode),
          videoFullscreenControlMode: normalizeFsModeFromSide(
            normalizeFsSideValue(draft.videoFullscreenStripSide, draft.videoFullscreenControlMode)
          ),
          videoFullscreenStripOffset: normalizeFsOffsetValue(draft.videoFullscreenStripOffset),
          videoFullscreenToolbarCollapsed: Boolean(draft.videoFullscreenToolbarCollapsed),
          videoFullscreenStripPinned: Boolean(draft.videoFullscreenStripPinned),
          videoFullscreenStripOpacity: normalizeFsOpacityValue(draft.videoFullscreenStripOpacity),
          mediaShortcutsEnabled: draft.mediaShortcutsEnabled !== false,
          mediaPlayPauseHotkey: typeof draft.mediaPlayPauseHotkey === 'string' ? draft.mediaPlayPauseHotkey : 'Space',
          mediaAuxShortcutsEnabled: draft.mediaAuxShortcutsEnabled !== false,
          mediaSeekBackHotkey: typeof draft.mediaSeekBackHotkey === 'string' ? draft.mediaSeekBackHotkey : 'ArrowLeft',
          mediaSeekFwdHotkey: typeof draft.mediaSeekFwdHotkey === 'string' ? draft.mediaSeekFwdHotkey : 'ArrowRight',
          mediaSeekUnit: draft.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames',
          mediaSeekStepBase: Math.max(0, Number(draft.mediaSeekStepBase ?? 5) || 0),
          mediaSeekStepShift: Math.max(0, Number(draft.mediaSeekStepShift ?? 1) || 0),
          mediaSeekStepCtrl: Math.max(0, Number(draft.mediaSeekStepCtrl ?? 30) || 0),
          mediaSeekStepAlt: Math.max(0, Number(draft.mediaSeekStepAlt ?? 150) || 0),
          mediaFrameBackHotkey: typeof draft.mediaFrameBackHotkey === 'string' ? draft.mediaFrameBackHotkey : 'Comma',
          mediaFrameFwdHotkey: typeof draft.mediaFrameFwdHotkey === 'string' ? draft.mediaFrameFwdHotkey : 'Period',
          mediaFullscreenHotkey: typeof draft.mediaFullscreenHotkey === 'string' ? draft.mediaFullscreenHotkey : '',
          mediaSpeedDownHotkey: typeof draft.mediaSpeedDownHotkey === 'string' ? draft.mediaSpeedDownHotkey : '',
          mediaSpeedUpHotkey: typeof draft.mediaSpeedUpHotkey === 'string' ? draft.mediaSpeedUpHotkey : '',
          mediaSpeedResetHotkey: typeof draft.mediaSpeedResetHotkey === 'string' ? draft.mediaSpeedResetHotkey : '',
          uiClickMotionEnabled: Boolean(draft.uiClickMotionEnabled),
          wheelDynamicEffect: draft.wheelDynamicEffect,
          wheelMotionLevelByTheme: { ...draft.wheelMotionLevelByTheme },
          wheelMotionLevel: currentThemeLevel(draft),
          wheelSoundwaveEnabled: currentThemeLevel(draft) !== 'off',
          wheelSoundwaveByTheme: { ...(draft.wheelSoundwaveByTheme || {}) },
        };
        const cb = currentCallbacks?.onSave;
        close();
        await cb?.(payload);
      });

      if (activeTab === 'storage') {
        bindAppearanceStudio(modal);
        bindFfmpegBoxEvents(modal);
      }
      if (activeTab === 'conflicts') {
        const runRescan = async () => {
          if (conflictScanning || typeof currentCallbacks?.onScanConflicts !== 'function') return;
          conflictScanning = true;
          conflictError = '';
          render();
          try {
            const nextRep = await currentCallbacks.onScanConflicts(true);
            if (nextRep && nextRep.ok !== false) {
              conflictReport = nextRep;
              conflictError = '';
            } else {
              conflictError = nextRep?.error || '未能完成本地插件冲突检查';
            }
          } catch (err) {
            conflictError = String(err?.message || err || '检查时出现异常');
          } finally {
            conflictScanning = false;
            if (backdropEl) render();
          }
        };
        modal.querySelector('#aw-sm-cf-rescan')?.addEventListener('click', (e) => {
          e.stopPropagation();
          void runRescan();
        });
        modal.querySelector('#aw-sm-cf-retry')?.addEventListener('click', (e) => {
          e.stopPropagation();
          void runRescan();
        });
        modal.querySelectorAll('[data-aw-cf-area]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (btn.disabled) return;
            conflictAreaFilter = btn.getAttribute('data-aw-cf-area') || 'all';
            render();
          });
        });
        modal.querySelectorAll('[data-aw-cf-toggle]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.getAttribute('data-aw-cf-toggle') || '';
            if (!id) return;
            const card = btn.closest('.aw-cf-card');
            const nextOpen = !expandedConflictIds.has(id);
            if (nextOpen) expandedConflictIds.add(id);
            else expandedConflictIds.delete(id);
            if (card) {
              card.setAttribute('data-open', nextOpen ? '1' : '0');
              btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
              const txt = btn.querySelector('.aw-cf-chevron-txt');
              if (txt) txt.textContent = nextOpen ? '收起' : '详情';
            }
          });
        });
        modal.querySelectorAll('[data-aw-cf-disable-own-ctx]').forEach((btn) => {
          btn.addEventListener('click', async (e) => {
            e.stopPropagation();
            btn.disabled = true;
            btn.textContent = '正在关闭…';
            try {
              if (draft) {
                draft.tabContextMenuEnabled = false;
                draft.rightPaneSelectionMenuEnabled = false;
              }
              if (typeof currentCallbacks?.onDisableOwnRightClick === 'function') {
                const res = await currentCallbacks.onDisableOwnRightClick();
                if (res?.settings && draft) {
                  draft.tabContextMenuEnabled = Boolean(res.settings.tabContextMenuEnabled);
                  draft.rightPaneSelectionMenuEnabled = Boolean(res.settings.rightPaneSelectionMenuEnabled);
                }
                if (res?.conflictReport) {
                  conflictReport = res.conflictReport;
                }
              } else if (typeof currentCallbacks?.onSave === 'function' && draft) {
                await currentCallbacks.onSave({ ...draft });
                if (typeof currentCallbacks?.onScanConflicts === 'function') {
                  const nextRep = await currentCallbacks.onScanConflicts(true);
                  if (nextRep && nextRep.ok !== false) conflictReport = nextRep;
                }
              }
            } finally {
              if (backdropEl) render();
            }
          });
        });
        modal.querySelectorAll('[data-aw-cf-jump-tab]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const targetTab = btn.getAttribute('data-aw-cf-jump-tab') || 'modes';
            const sel = btn.getAttribute('data-aw-cf-jump-sel') || '';
            activeTab = targetTab;
            render();
            if (sel) {
              requestAnimationFrame(() => {
                const targetEl = modal.querySelector(sel);
                if (targetEl) {
                  targetEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
                  targetEl.setAttribute('data-aw-cf-pulse', '1');
                  setTimeout(() => {
                    try { targetEl.removeAttribute('data-aw-cf-pulse'); } catch {}
                  }, 1400);
                }
              });
            }
          });
        });
        const applyIgnoreOp = async (payload) => {
          if (typeof currentCallbacks?.onIgnoreConflict === 'function') {
            const res = await currentCallbacks.onIgnoreConflict(payload);
            if (res?.settings && draft) {
              draft.ignoredConflictIds = [...(res.settings.ignoredConflictIds || [])];
              draft.mutedConflictToastIds = [...(res.settings.mutedConflictToastIds || [])];
            }
            if (res?.conflictReport) {
              conflictReport = res.conflictReport;
            }
          } else if (draft) {
            const curIds = new Set(draft.ignoredConflictIds || []);
            if (payload.restoreAll) curIds.clear();
            else if (payload.id) {
              if (payload.ignored === false) curIds.delete(payload.id);
              else curIds.add(payload.id);
            }
            draft.ignoredConflictIds = Array.from(curIds);
            if (conflictReport && S.summarizeConflictItemsClient) {
              conflictReport = {
                ...conflictReport,
                ignoredConflictIds: draft.ignoredConflictIds,
                summary: S.summarizeConflictItemsClient(conflictReport.items || [], draft.ignoredConflictIds),
              };
            }
          }
          if (backdropEl) render();
        };
        modal.querySelectorAll('[data-aw-cf-ignore]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.getAttribute('data-aw-cf-ignore') || '';
            if (!id) return;
            expandedConflictIds.delete(id);
            void applyIgnoreOp({ conflictId: id, id, ignored: true });
          });
        });
        modal.querySelectorAll('[data-aw-cf-restore]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.getAttribute('data-aw-cf-restore') || '';
            if (!id) return;
            void applyIgnoreOp({ conflictId: id, id, ignored: false });
          });
        });
        modal.querySelector('#aw-sm-cf-restore-all')?.addEventListener('click', (e) => {
          e.stopPropagation();
          void applyIgnoreOp({ restoreAll: true });
        });
      }
      if (draft?.uiClickMotionEnabled) {
        modal.setAttribute('data-aw-click-motion', '1');
        backdropEl?.setAttribute?.('data-aw-click-motion', '1');
      } else {
        modal.removeAttribute('data-aw-click-motion');
        backdropEl?.removeAttribute?.('data-aw-click-motion');
      }
      enhanceSelects(modal, { themeHost: backdropEl });
    }

    function open({
      settings,
      evicted = [],
      cdpStatus = null,
      versionInfo = null,
      compatInfo = null,
      hostDiag = null,
      updateInfo = null,
      ffmpegStatus = null,
      conflictReport: initialConflictReport = null,
      initialTab = 'modes',
      initialFocusChannel = 'middle',
      focusUpdateSection = false,
      autoApplyUpdate = false,
      resolveHostTheme = null,
      onSave,
      onRestoreEvicted,
      onGenerateLauncher,
      onCheckUpdate,
      onIgnoreUpdate,
      onApplyUpdate,
      onGetUpdateApplyStatus,
      onReloadFrontend,
      onGetFfmpegStatus,
      onDownloadFfmpeg,
      onCancelFfmpegDownload,
      onRemoveFfmpeg,
      onOpenFileFinder,
      onListAnnotations,
      onPruneMissingAnnotations,
      onScanConflicts,
      onIgnoreConflict,
      onDisableOwnRightClick,
    }) {
      close();
      activeTab = initialTab || 'modes';
      activeCatPreview = 'bilateral';
      focusChannel = initialFocusChannel === 'tab' ? 'tab' : 'middle';
      conflictReport = initialConflictReport || null;
      conflictScanning = false;
      conflictError = '';
      conflictAreaFilter = 'all';
      expandedConflictIds = new Set();
      spineHasPlayedIntro = false;
      advTriggerExpanded = false;
      moreMediaKeysExpanded = false;
      mediaAdvExpanded = false;
      docAdvExpanded = false;
      storageAdvExpanded = false;
      ffmpegFoldExpanded = false;
      updateFoldExpanded = Boolean(focusUpdateSection || autoApplyUpdate);
      evictedFoldExpanded = false;
      currentUpdateApplyState = updateInfo?.applyState || null;
      savedAnnotSummary = null;
      isRecordingHotkey = false;
      isRecordingCloseAllHotkey = false;
      isRecordingMediaHotkey = false;
      recordingMediaKeyTarget = '';
      clearHotkeyFeedback();
      clearCloseAllHotkeyFeedback();
      clearPresetFeedback();
      initialSavedTheme = settings?.theme || options.theme || 'auto';
      const sanitizedRules = S.sanitizeRulesClient(settings?.categoryRules).map((r) => ({ ...r, extensions: [...r.extensions] }));
      editingRules = sanitizedRules.map((r) => ({
        id: r.id,
        label: r.label,
        extensionsRaw: (r.extensions || []).join(', '),
      }));
      const soundwaveByTheme = normalizeDraftSoundwaveByTheme(settings, doc.defaultView);
      draft = {
        ...settings,
        closeAllTabsHotkey: typeof settings?.closeAllTabsHotkey === 'string' ? settings.closeAllTabsHotkey : '',
        explicitThemePanelScope: settings?.explicitThemePanelScope === 'full_panel' ? 'full_panel' : 'controls_only',
        sidebarPreviewLimitWidth: Boolean(settings?.sidebarPreviewLimitWidth),
        videoWheelZoomEnabled: settings?.videoWheelZoomEnabled !== false,
        videoFullscreenStripSide: normalizeFsSideValue(settings?.videoFullscreenStripSide, settings?.videoFullscreenControlMode),
        videoFullscreenControlMode: normalizeFsModeFromSide(
          normalizeFsSideValue(settings?.videoFullscreenStripSide, settings?.videoFullscreenControlMode)
        ),
        videoFullscreenStripOffset: normalizeFsOffsetValue(settings?.videoFullscreenStripOffset),
        videoFullscreenToolbarCollapsed: Boolean(settings?.videoFullscreenToolbarCollapsed),
        videoFullscreenStripPinned: Boolean(settings?.videoFullscreenStripPinned),
        videoFullscreenStripOpacity: normalizeFsOpacityValue(settings?.videoFullscreenStripOpacity),
        mediaShortcutsEnabled: settings?.mediaShortcutsEnabled !== false,
        mediaPlayPauseHotkey: typeof settings?.mediaPlayPauseHotkey === 'string' ? settings.mediaPlayPauseHotkey : 'Space',
        mediaAuxShortcutsEnabled: settings?.mediaAuxShortcutsEnabled !== false,
        mediaSeekBackHotkey: typeof settings?.mediaSeekBackHotkey === 'string' ? settings.mediaSeekBackHotkey : 'ArrowLeft',
        mediaSeekFwdHotkey: typeof settings?.mediaSeekFwdHotkey === 'string' ? settings.mediaSeekFwdHotkey : 'ArrowRight',
        mediaSeekUnit: settings?.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames',
        mediaSeekStepBase: settings?.mediaSeekStepBase !== undefined ? Math.max(0, Number(settings.mediaSeekStepBase) || 0) : 5,
        mediaSeekStepShift: settings?.mediaSeekStepShift !== undefined ? Math.max(0, Number(settings.mediaSeekStepShift) || 0) : 1,
        mediaSeekStepCtrl: settings?.mediaSeekStepCtrl !== undefined ? Math.max(0, Number(settings.mediaSeekStepCtrl) || 0) : 30,
        mediaSeekStepAlt: settings?.mediaSeekStepAlt !== undefined ? Math.max(0, Number(settings.mediaSeekStepAlt) || 0) : 150,
        mediaFrameBackHotkey: typeof settings?.mediaFrameBackHotkey === 'string' ? settings.mediaFrameBackHotkey : 'Comma',
        mediaFrameFwdHotkey: typeof settings?.mediaFrameFwdHotkey === 'string' ? settings.mediaFrameFwdHotkey : 'Period',
        mediaFullscreenHotkey: typeof settings?.mediaFullscreenHotkey === 'string' ? settings.mediaFullscreenHotkey : '',
        mediaSpeedDownHotkey: typeof settings?.mediaSpeedDownHotkey === 'string' ? settings.mediaSpeedDownHotkey : '',
        mediaSpeedUpHotkey: typeof settings?.mediaSpeedUpHotkey === 'string' ? settings.mediaSpeedUpHotkey : '',
        mediaSpeedResetHotkey: typeof settings?.mediaSpeedResetHotkey === 'string' ? settings.mediaSpeedResetHotkey : '',
        uiClickMotionEnabled: Boolean(settings?.uiClickMotionEnabled),
        categoryRules: sanitizedRules,
        extraScanDirs: [...(settings?.extraScanDirs || [])],
        mainChatLayoutSlots: normalizeDraftLayoutSlots(settings?.mainChatLayoutSlots),
        wheelSoundwaveByTheme: soundwaveByTheme,
      };
      draft.wheelMotionLevelByTheme = normalizeDraftMotionLevels(settings, soundwaveByTheme, doc.defaultView);
      draft.wheelDynamicEffect = normalizeDraftEffect(settings, doc.defaultView);
      for (const k of Object.keys(lastOnLevelByTheme)) delete lastOnLevelByTheme[k];
      syncLegacyFromLevels(draft);
      currentCallbacks = {
        evicted,
        cdpStatus,
        versionInfo,
        compatInfo,
        hostDiag,
        updateInfo,
        ffmpegStatus,
        resolveHostTheme,
        onSave,
        onRestoreEvicted,
        onGenerateLauncher,
        onCheckUpdate,
        onIgnoreUpdate,
        onApplyUpdate,
        onGetUpdateApplyStatus,
        onReloadFrontend,
        onGetFfmpegStatus,
        onDownloadFfmpeg,
        onCancelFfmpegDownload,
        onRemoveFfmpeg,
        onOpenFileFinder,
        onListAnnotations,
        onPruneMissingAnnotations,
        onScanConflicts,
        onIgnoreConflict,
        onDisableOwnRightClick,
      };

      if (typeof onScanConflicts === 'function') {
        conflictScanning = !conflictReport;
        void Promise.resolve(onScanConflicts(false))
          .then((res) => {
            if (!backdropEl) return;
            conflictScanning = false;
            if (res && res.ok !== false) {
              const prevExpand = Boolean(conflictReport?.summary?.shouldExpandTab);
              conflictReport = res;
              conflictError = '';
              const nextExpand = Boolean(res?.summary?.shouldExpandTab);
              if (activeTab === 'conflicts') {
                render();
              } else {
                const sp = backdropEl.querySelector('#aw-sm-conflict-spine');
                if (sp) {
                  const cfS = res.summary || { actionableCount: 0, confirmedCount: 0, potentialCount: 0, noticeCount: 0, shouldExpandTab: false };
                  const sev = cfS.confirmedCount > 0 ? 'confirmed' : cfS.potentialCount > 0 ? 'potential' : cfS.noticeCount > 0 ? 'notice' : 'calm';
                  const lbl = cfS.actionableCount > 0 ? '插件冲突' : '冲突检测';
                  const tip = cfS.actionableCount > 0
                    ? `检测到 ${cfS.actionableCount} 项插件冲突（点击查看原因与来源）`
                    : '插件冲突检测 · 当前正常（点击展开查看或重新检测）';
                  sp.setAttribute('data-severity', sev);
                  sp.setAttribute('data-peek-label', cfS.actionableCount > 0 ? `发现 ${cfS.actionableCount} 项冲突` : '冲突检测 · 正常');
                  sp.title = tip;
                  sp.setAttribute('aria-label', tip);
                  const inner = sp.querySelector('.aw-conflict-spine-inner');
                  if (inner) {
                    inner.innerHTML = `<span class="aw-conflict-spine-label">${S.esc(lbl)}</span>${cfS.actionableCount > 0 ? `<span class="aw-conflict-spine-count">${cfS.actionableCount}</span>` : ''}`;
                  }
                  if (nextExpand && !prevExpand) {
                    requestAnimationFrame(() => {
                      if (sp.isConnected) sp.setAttribute('data-expanded', '1');
                    });
                  } else {
                    sp.setAttribute('data-expanded', nextExpand ? '1' : '0');
                  }
                  if (nextExpand) spineHasPlayedIntro = true;
                }
              }
            } else if (activeTab === 'conflicts') {
              conflictError = res?.error || '未能完成冲突检测';
              render();
            }
          })
          .catch((err) => {
            if (!backdropEl) return;
            conflictScanning = false;
            if (activeTab === 'conflicts') {
              conflictError = String(err?.message || err || '检查时出现异常');
              render();
            }
          });
      }

      if (typeof onListAnnotations === 'function') {
        void Promise.resolve(onListAnnotations())
          .then((res) => {
            if (!backdropEl || !res?.ok || !Array.isArray(res.records)) return;
            savedAnnotSummary = {
              total: res.records.length,
              pending: res.records.filter((r) => r.pendingCount > 0).length,
              missing: res.records.filter((r) => !r.fileExists).length,
            };
            const sumEl = backdropEl.querySelector('#aw-sm-annot-summary');
            if (sumEl) {
              sumEl.textContent =
                savedAnnotSummary.total > 0
                  ? `已保存 ${savedAnnotSummary.total} 个文件（其中 ${savedAnnotSummary.pending} 个含待发批注${savedAnnotSummary.missing > 0 ? ` · ${savedAnnotSummary.missing} 个原文件已移除` : ''}）`
                  : '当前暂无本地批注存档';
            }
          })
          .catch(() => {});
      }

      backdropEl = S.markNode(doc.createElement('div'));
      backdropEl.className = 'aw-settings-backdrop';
      applyThemePreview(settings?.theme || options.theme || 'auto');
      backdropEl.addEventListener('click', (e) => {
        if (e.target === backdropEl) close();
      });

      const modal = S.markNode(doc.createElement('div'));
      modal.className = 'aw-settings-modal';
      modal.addEventListener('click', (e) => {
        e.stopPropagation();
        if ((isRecordingHotkey || isRecordingCloseAllHotkey || isRecordingMediaHotkey || recordingMediaKeyTarget) && !e.target?.closest?.('.aw-hotkey-btn')) {
          stopHotkeyRecording(modal);
        }
      });
      modal.addEventListener('mousedown', (e) => e.stopPropagation());
      backdropEl.appendChild(modal);
      mountRoot.appendChild(backdropEl);
      render();
      if (focusUpdateSection || autoApplyUpdate) {
        requestAnimationFrame(() => {
          modal.querySelector('#aw-sm-update-box')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          if (autoApplyUpdate && typeof onApplyUpdate === 'function') {
            void triggerOneClickUpdate(modal);
          }
        });
      }
      doc.addEventListener('keydown', onKeyDown, true);
    }

    return {
      open,
      close,
      isOpen: () => Boolean(backdropEl),
      updateFfmpegStatus(nextSt) {
        if (!backdropEl || !currentCallbacks || !nextSt) return;
        currentCallbacks.ffmpegStatus = nextSt;
        const modal = backdropEl.querySelector('.aw-settings-modal');
        if (modal) refreshFfmpegCardDom(modal);
      },
      updateApplyProgress(nextApplyState, nextUpdateInfo = null) {
        if (!backdropEl || !currentCallbacks) return;
        if (nextUpdateInfo) currentCallbacks.updateInfo = nextUpdateInfo;
        if (nextApplyState) currentUpdateApplyState = nextApplyState;
        const modal = backdropEl.querySelector('.aw-settings-modal');
        if (modal) refreshUpdateBoxDom(modal);
      },
      updateConflictReport(nextReport) {
        if (!backdropEl || !nextReport) return;
        conflictReport = nextReport;
        if (activeTab === 'conflicts') {
          render();
          return;
        }
        const sp = backdropEl.querySelector('#aw-sm-conflict-spine');
        if (!sp) return;
        const cfS = nextReport.summary || { actionableCount: 0, confirmedCount: 0, potentialCount: 0, noticeCount: 0, shouldExpandTab: false };
        const sev = cfS.confirmedCount > 0 ? 'confirmed' : cfS.potentialCount > 0 ? 'potential' : cfS.noticeCount > 0 ? 'notice' : 'calm';
        const lbl = cfS.actionableCount > 0 ? '插件冲突' : '冲突检测';
        sp.setAttribute('data-severity', sev);
        sp.setAttribute('data-peek-label', cfS.actionableCount > 0 ? `发现 ${cfS.actionableCount} 项冲突` : '冲突检测 · 正常');
        const inner = sp.querySelector('.aw-conflict-spine-inner');
        if (inner) {
          inner.innerHTML = `<span class="aw-conflict-spine-label">${S.esc(lbl)}</span>${cfS.actionableCount > 0 ? `<span class="aw-conflict-spine-count">${cfS.actionableCount}</span>` : ''}`;
        }
        sp.setAttribute('data-expanded', cfS.shouldExpandTab ? '1' : '0');
      },
    };
  }

  try {
    const S0 = Shared || globalThis.AnchorWheelNavShared;
    if (S0 && typeof S0 === 'object' && Object.isExtensible(S0)) {
      S0.enhanceSelect = enhanceSelect;
      S0.enhanceSelects = enhanceSelects;
      S0.closeAllCustomSelects = closeAllCustomSelects;
    }
  } catch {}

  return { createSettingsModal, enhanceSelect, enhanceSelects, closeAllCustomSelects };
});
