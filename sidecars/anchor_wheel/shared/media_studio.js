// Shared Media Plugin Preview (Audio Waveform Deck & Video Director Monitor)
// Unified across Mode 1 (Native Side-Pane Overlay) and Mode 2 (Standalone Workbench).
// Zero external dependencies · 6 optical themes · 380px~1440px responsive · tabular-nums.
(function (root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./nav_shared.js') : root.AnchorWheelNavShared
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelMediaStudio = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const LS_VIDEO_WAVE_PREF_KEY = 'aw_video_wave_pref_v1';
  const LS_FS_STRIP_POS_KEY = 'aw_video_fs_strip_pos_v1';
  const LS_FS_PANEL_SIZE_KEY = 'aw_video_fs_panel_size_v1';
  const LS_FS_PANEL_POS_KEY = 'aw_video_fs_panel_pos_v1';
  const LS_FS_SCRUB_WIDTH_KEY = 'aw_video_fs_scrub_width_v1';
  const LS_FS_SCRUB_STATE_KEY = 'aw_video_fs_scrub_state_v1';
  const SPEED_STEPS = Object.freeze([0.5, 0.75, 1, 1.25, 1.5, 2]);
  const FRAME_MATCH_TOL_SEC = 0.045;
  const FS_IDLE_HIDE_MS = 2600;
  const VALID_FS_EDGES = new Set(['bottom', 'top', 'left', 'right']);

  function clampUnitRatio(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return null;
    return Math.round(Math.max(0, Math.min(1, n)) * 10000) / 10000;
  }

  function computeStageRatioPos(left, top, itemW, itemH, stageW, stageH, margin = 8) {
    const availX = Math.max(0, stageW - itemW - margin * 2);
    const availY = Math.max(0, stageH - itemH - margin * 2);
    return {
      rx: availX > 0 ? clampUnitRatio((left - margin) / availX) : 0.5,
      ry: availY > 0 ? clampUnitRatio((top - margin) / availY) : 0.5,
    };
  }

  function projectStageRatioPos(ratio, itemW, itemH, stageW, stageH, margin = 8) {
    const availX = Math.max(0, stageW - itemW - margin * 2);
    const availY = Math.max(0, stageH - itemH - margin * 2);
    const rx = clampUnitRatio(ratio?.rx);
    const ry = clampUnitRatio(ratio?.ry);
    return {
      x: Math.round(margin + (rx !== null ? rx : 0.5) * availX),
      y: Math.round(margin + (ry !== null ? ry : 0.5) * availY),
    };
  }

  const MEDIA_ICONS = Object.freeze({
    play:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M7.5 5.25a1 1 0 0 1 1.52-.85l10.2 6.75a1 1 0 0 1 0 1.7L9.02 19.6a1 1 0 0 1-1.52-.85V5.25Z"/></svg>',
    pause:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor" stroke="none"><rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/></svg>',
    stepBack:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="5" x2="6" y2="19"/><polygon points="18 6 10 12 18 18 18 6"/></svg>',
    stepFwd:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="5" x2="18" y2="19"/><polygon points="6 6 14 12 6 18 6 6"/></svg>',
    volume:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>',
    volumeBoost:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><line x1="19" y1="9" x2="19" y2="15"/><line x1="16" y1="12" x2="22" y2="12"/></svg>',
    mute:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    loop:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    speed:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    waveform:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="12" x2="3" y2="12"/><line x1="7" y1="8" x2="7" y2="16"/><line x1="11" y1="4" x2="11" y2="20"/><line x1="15" y1="7" x2="15" y2="17"/><line x1="19" y1="10" x2="19" y2="14"/><line x1="22" y1="12" x2="22" y2="12"/></svg>',
    channels:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="8" x2="21" y2="8"/><line x1="3" y1="16" x2="21" y2="16"/><line x1="7" y1="5" x2="7" y2="11"/><line x1="13" y1="6" x2="13" y2="10"/><line x1="17" y1="13" x2="17" y2="19"/><line x1="10" y1="14" x2="10" y2="18"/></svg>',
    spectrum:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="19" x2="4" y2="13"/><line x1="8" y1="19" x2="8" y2="8"/><line x1="12" y1="19" x2="12" y2="5"/><line x1="16" y1="19" x2="16" y2="10"/><line x1="20" y1="19" x2="20" y2="14"/></svg>',
    checker:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><rect x="3" y="3" width="6" height="6" fill="currentColor" fill-opacity="0.32" stroke="none"/><rect x="15" y="3" width="6" height="6" fill="currentColor" fill-opacity="0.32" stroke="none"/><rect x="9" y="9" width="6" height="6" fill="currentColor" fill-opacity="0.32" stroke="none"/><rect x="3" y="15" width="6" height="6" fill="currentColor" fill-opacity="0.32" stroke="none"/><rect x="15" y="15" width="6" height="6" fill="currentColor" fill-opacity="0.32" stroke="none"/></svg>',
    zoomReset:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    marker:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>',
    camera:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
    copy:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    download:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    sendAi:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><polyline points="11 8 15 12 11 16"/><line x1="9" y1="12" x2="15" y2="12"/></svg>',
    quoteTime:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 16 14"/></svg>',
    annotate:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="14" height="14" rx="2.5" stroke-dasharray="3 2.5"/><path d="M14.5 14.5 21 8l-2.5-2.5-6.5 6.5V14.5h2.5Z"/></svg>',
    pointer:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3l14 9-6.5 1.8L9.8 20 5 3z"/></svg>',
    tools:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',
    fullscreen:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    exitFullscreen:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>',
    chevronDown:
      '<svg class="aw-icon" style="width:12px;height:12px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    chevronRight:
      '<svg class="aw-icon" style="width:12px;height:12px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>',
    chevronLeft:
      '<svg class="aw-icon" style="width:12px;height:12px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"/></svg>',
    pin:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 1 1 0 0 0 1-1V4a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v1a1 1 0 0 0 1 1 1 1 0 0 1 1 1z"/></svg>',
    swapSide:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="7 8 3 12 7 16"/><polyline points="17 8 21 12 17 16"/><line x1="3" y1="12" x2="21" y2="12"/></svg>',
    sidebarStrip:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><line x1="15" y1="4" x2="15" y2="20"/><line x1="18" y1="9" x2="18" y2="15"/></svg>',
    archive:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><line x1="10" y1="13" x2="14" y2="13"/></svg>',
    rect:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="3"/></svg>',
    ellipse:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="12" rx="9" ry="6.5"/></svg>',
    lasso:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5.4 14.3C3.9 13.2 3 11.5 3 9.5 3 6.2 7 3.5 12 3.5s9 2.7 9 6-4 6-9 6c-1 0-2-.1-2.9-.3"/><circle cx="7" cy="15.5" r="2.1"/><path d="M7 17.6c0 2.2 1.7 3.4 4.1 3.4 2.1 0 3.3-1.1 4.9-1.1"/></svg>',
    arrow:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="19" x2="19" y2="5"/><polyline points="10 5 19 5 19 14"/></svg>',
    grip:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="9" cy="6.5" r="1.6"/><circle cx="15" cy="6.5" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="17.5" r="1.6"/><circle cx="15" cy="17.5" r="1.6"/></svg>',
    collapseEdge:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/><line x1="5" y1="19" x2="19" y2="19"/></svg>',
    undo:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>',
    redo:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 14 20 9 15 4"/><path d="M4 20v-7a4 4 0 0 1 4-4h12"/></svg>',
    trash:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
    plus:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    minus:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    restore:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    check:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    notebook:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="9" y1="7" x2="16" y2="7"/><line x1="9" y1="11" x2="14" y2="11"/></svg>',
    detachPop:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M10 14 20 4"/><path d="M19 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg>',
    dockBack:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16 14h-6V8"/><path d="M20 4 10 14"/><path d="M19 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/></svg>',
    close:
      '<svg class="aw-icon" style="width:12px;height:12px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  });

  const ANNOT_COLORS = Object.freeze(['#FF4D3D', '#2AD6C6', '#FFB800', '#52E085']);
  const BROWSER_WEBAUDIO_MAX_BYTES = 32 * 1024 * 1024;
  const BROWSER_WEBAUDIO_EXTS = new Set(['mp3', 'm4a', 'ogg', 'aac', 'flac', 'opus', 'wav']);

  let uidCounter = 1;
  function makeUid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${(uidCounter++).toString(36)}`;
  }

  function esc(str) {
    if (Shared?.esc) return Shared.esc(str);
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function mark(el) {
    if (Shared?.markNode) return Shared.markNode(el);
    return el;
  }

  function pad2(n) {
    return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(2, '0');
  }

  function indexToLetters(idx) {
    let n = Math.max(0, Math.floor(Number(idx) || 0));
    let out = '';
    do {
      out = String.fromCharCode(65 + (n % 26)) + out;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return out;
  }

  function formatTimecode(sec, { showHours = false, showCenti = true } = {}) {
    const safe = Number.isFinite(Number(sec)) && Number(sec) > 0 ? Number(sec) : 0;
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = Math.floor(safe % 60);
    const cs = Math.floor((safe - Math.floor(safe)) * 100);
    const base = showHours || h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
    return showCenti ? `${base}.${pad2(cs)}` : base;
  }

  function formatSmpteFrame(sec, fps = 30) {
    const safeFps = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Number(fps) : 30;
    const safe = Number.isFinite(Number(sec)) && Number(sec) > 0 ? Number(sec) : 0;
    const totalFrames = Math.max(0, Math.round(safe * safeFps));
    const intFps = Math.max(1, Math.round(safeFps));
    const f = totalFrames % intFps;
    const totalSec = Math.floor(totalFrames / intFps);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const smpte = h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}:${pad2(f)}` : `${pad2(m)}:${pad2(s)}:${pad2(f)}`;
    return { smpte, frameNo: totalFrames };
  }

  function formatRateLabel(rate) {
    const r = Number(rate || 1);
    if (r === 1.25 || r === 0.75) return `${r.toFixed(2)}×`;
    return `${r.toFixed(1)}×`;
  }

  function buildAudioQuoteText({ relPath, filePath = '', currentSec, loopA, loopB, markers = [] }) {
    const ref = `@${relPath || filePath}`;
    if (loopA !== null && loopB !== null && loopB > loopA + 0.05) {
      return `${ref} (${formatTimecode(loopA)} - ${formatTimecode(loopB)})`;
    }
    if (Array.isArray(markers) && markers.length > 0) {
      const mList = markers.map((m) => formatTimecode(m.time)).join('、');
      return `${ref} (${formatTimecode(currentSec)} · 时间点：${mList})`;
    }
    return `${ref} (${formatTimecode(currentSec)})`;
  }

  function buildVideoQuoteText({ relPath, currentSec, fps = 30, loopA, loopB, markers = [] }) {
    const ref = `@${relPath}`;
    if (loopA !== null && loopB !== null && loopB > loopA + 0.05) {
      return `${ref} (${formatTimecode(loopA)} - ${formatTimecode(loopB)})`;
    }
    const { frameNo } = formatSmpteFrame(currentSec, fps);
    if (Array.isArray(markers) && markers.length > 0) {
      const mList = markers.map((m) => formatTimecode(m.time)).join('、');
      return `${ref} (${formatTimecode(currentSec)} · 第 ${frameNo} 帧 · 时间点：${mList})`;
    }
    return `${ref} (${formatTimecode(currentSec)} · 第 ${frameNo} 帧)`;
  }

  function normalizePathForCompare(p) {
    return String(p || '').trim().replace(/\\/g, '/').toLowerCase();
  }

  function normalizeClipboardPlainText(win, rawText) {
    const lf = String(rawText ?? '').replace(/\r\n?/g, '\n');
    const isWinUa = /win/i.test(String(win?.navigator?.platform || win?.navigator?.userAgent || ''));
    return isWinUa ? lf.replace(/\n/g, '\r\n') : lf;
  }

  async function writePlainTextToClipboard(win, doc, rawText) {
    const val = normalizeClipboardPlainText(win, rawText);
    if (!val) return false;
    try {
      if (win?.navigator?.clipboard?.writeText) {
        await win.navigator.clipboard.writeText(val);
        return true;
      }
    } catch {}
    try {
      if (doc?.body && typeof doc.execCommand === 'function') {
        const ta = doc.createElement('textarea');
        ta.value = val;
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
        doc.body.appendChild(ta);
        ta.select();
        const ok = doc.execCommand('copy');
        ta.remove();
        return Boolean(ok);
      }
    } catch {}
    return false;
  }

  function buildVideoFrameQuoteText({ relPath, filePath = '', currentSec, fps = 30, videoMeta = null, capturePath = '' }) {
    const { frameNo } = formatSmpteFrame(currentSec, fps);
    const tc = formatTimecode(currentSec);
    const specParts = [];
    if (videoMeta?.width && videoMeta?.height) specParts.push(`${videoMeta.width}×${videoMeta.height}`);
    if (videoMeta?.fps || fps) specParts.push(`${videoMeta?.fps || fps} fps`);
    const specSuffix = specParts.length ? `（${specParts.join(' · ')}）` : '';
    const samePath =
      Boolean(filePath) && normalizePathForCompare(filePath) === normalizePathForCompare(relPath);
    const pathLine = filePath && !samePath ? `\n- 原文件绝对路径：\`${filePath}\`${specSuffix}` : '';
    const inlineSpec = samePath ? specSuffix : '';
    if (capturePath) {
      return `请先使用 read_file 读取下方截图查看当前画面：\n参考 @${relPath} (${tc} · 第 ${frameNo} 帧)${inlineSpec} 当前画面 @${capturePath}${pathLine}`;
    }
    return `参考 @${relPath} (${tc} · 第 ${frameNo} 帧)${inlineSpec} 当前画面${pathLine}：`;
  }

  // ── Video Annotation Math: RDP Simplify, Closed Cubic Bezier, 9-Grid Locator, Hit-Test & Translate ──
  function clamp01(v) {
    return Math.max(0, Math.min(1, Number(v) || 0));
  }

  function pointToSegDist(pt, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-12) return Math.hypot(pt.x - a.x, pt.y - a.y);
    const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
    return Math.hypot(pt.x - (a.x + t * dx), pt.y - (a.y + t * dy));
  }

  function simplifyPolylineRdp(points, epsilon = 0.0065) {
    if (!Array.isArray(points) || points.length <= 3) return Array.isArray(points) ? points.slice() : [];
    const rdp = (pts, start, end, out) => {
      let maxDist = 0;
      let index = -1;
      for (let i = start + 1; i < end; i++) {
        const d = pointToSegDist(pts[i], pts[start], pts[end]);
        if (d > maxDist) {
          maxDist = d;
          index = i;
        }
      }
      if (maxDist > epsilon && index !== -1) {
        rdp(pts, start, index, out);
        out.pop();
        rdp(pts, index, end, out);
      } else {
        out.push(pts[start], pts[end]);
      }
    };
    const res = [];
    rdp(points, 0, points.length - 1, res);
    if (res.length > 3 && Math.hypot(res[0].x - res[res.length - 1].x, res[0].y - res[res.length - 1].y) < epsilon * 1.4) {
      res.pop();
    }
    if (res.length < 4 && points.length >= 4) {
      const target = Math.min(16, points.length);
      const step = points.length / target;
      const fallback = [];
      for (let i = 0; i < target; i++) fallback.push(points[Math.floor(i * step)]);
      return fallback;
    }
    if (res.length > 40) {
      const stride = res.length / 40;
      const capped = [];
      for (let i = 0; i < 40; i++) capped.push(res[Math.floor(i * stride)]);
      return capped;
    }
    return res;
  }

  function catmullRomToClosedCubicSegments(rawPoints, tension = 0.5) {
    if (!Array.isArray(rawPoints) || rawPoints.length < 3) return [];
    const pts = rawPoints.map((p) => ({ x: clamp01(p.x), y: clamp01(p.y) }));
    const n = pts.length;
    const k = Math.max(0.1, Math.min(1, Number(tension) || 0.5)) / 3;
    const segs = [];
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n];
      const p1 = pts[i];
      const p2 = pts[(i + 1) % n];
      const p3 = pts[(i + 2) % n];
      segs.push({
        x0: p1.x,
        y0: p1.y,
        cp1x: clamp01(p1.x + (p2.x - p0.x) * k),
        cp1y: clamp01(p1.y + (p2.y - p0.y) * k),
        cp2x: clamp01(p2.x - (p3.x - p1.x) * k),
        cp2y: clamp01(p2.y - (p3.y - p1.y) * k),
        x: p2.x,
        y: p2.y,
      });
    }
    return segs;
  }

  function cloneShapeData(sh) {
    if (!sh) return null;
    return {
      ...sh,
      points: Array.isArray(sh.points) ? sh.points.map((p) => ({ x: p.x, y: p.y })) : undefined,
      segments: Array.isArray(sh.segments) ? sh.segments.map((sg) => ({ ...sg })) : undefined,
    };
  }

  function computeRenderedVideoContentRect(videoEl, frameEl, fallbackMeta = null) {
    if (!videoEl || !frameEl) return { left: 0, top: 0, width: 0, height: 0 };
    const vr = videoEl.getBoundingClientRect();
    const fr = frameEl.getBoundingClientRect();
    if (!vr.width || !vr.height) {
      return { left: 0, top: 0, width: fr.width || 0, height: fr.height || 0 };
    }
    const vw = Number(videoEl.videoWidth || fallbackMeta?.width || 16) || 16;
    const vh = Number(videoEl.videoHeight || fallbackMeta?.height || 9) || 9;
    const boxRatio = vr.width / vr.height;
    const vidRatio = vw / vh;
    let drawW = vr.width;
    let drawH = vr.height;
    if (boxRatio > vidRatio) {
      drawH = vr.height;
      drawW = drawH * vidRatio;
    } else {
      drawW = vr.width;
      drawH = drawW / vidRatio;
    }
    return {
      left: vr.left - fr.left + (vr.width - drawW) / 2,
      top: vr.top - fr.top + (vr.height - drawH) / 2,
      width: drawW,
      height: drawH,
    };
  }

  function getShapeNormalizedBounds(shape) {
    if (!shape) return { x1: 0, y1: 0, x2: 0, y2: 0, cx: 0.5, cy: 0.5 };
    if (shape.type === 'rect' || shape.type === 'ellipse' || shape.type === 'arrow') {
      const x1 = Math.min(clamp01(shape.x1), clamp01(shape.x2));
      const y1 = Math.min(clamp01(shape.y1), clamp01(shape.y2));
      const x2 = Math.max(clamp01(shape.x1), clamp01(shape.x2));
      const y2 = Math.max(clamp01(shape.y1), clamp01(shape.y2));
      const cx = shape.type === 'arrow' ? clamp01(shape.x2) : (x1 + x2) / 2;
      const cy = shape.type === 'arrow' ? clamp01(shape.y2) : (y1 + y2) / 2;
      return { x1, y1, x2, y2, cx, cy };
    }
    const pts = Array.isArray(shape.points) ? shape.points : [];
    if (!pts.length) return { x1: 0, y1: 0, x2: 0, y2: 0, cx: 0.5, cy: 0.5 };
    let x1 = 1;
    let y1 = 1;
    let x2 = 0;
    let y2 = 0;
    for (const p of pts) {
      const px = clamp01(p.x);
      const py = clamp01(p.y);
      if (px < x1) x1 = px;
      if (py < y1) y1 = py;
      if (px > x2) x2 = px;
      if (py > y2) y2 = py;
    }
    return { x1, y1, x2, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
  }

  function translateAnnotationShape(shape, rawDx, rawDy) {
    if (!shape) return shape;
    const b = getShapeNormalizedBounds(shape);
    const dx = Math.max(-b.x1, Math.min(1 - b.x2, Number(rawDx) || 0));
    const dy = Math.max(-b.y1, Math.min(1 - b.y2, Number(rawDy) || 0));
    if (shape.type === 'rect' || shape.type === 'ellipse' || shape.type === 'arrow') {
      return {
        ...shape,
        x1: clamp01(shape.x1 + dx),
        y1: clamp01(shape.y1 + dy),
        x2: clamp01(shape.x2 + dx),
        y2: clamp01(shape.y2 + dy),
      };
    }
    const nextPts = Array.isArray(shape.points)
      ? shape.points.map((p) => ({ x: clamp01(p.x + dx), y: clamp01(p.y + dy) }))
      : [];
    const nextSegs = Array.isArray(shape.segments)
      ? shape.segments.map((s) => ({
          x0: clamp01(s.x0 + dx),
          y0: clamp01(s.y0 + dy),
          cp1x: clamp01(s.cp1x + dx),
          cp1y: clamp01(s.cp1y + dy),
          cp2x: clamp01(s.cp2x + dx),
          cp2y: clamp01(s.cp2y + dy),
          x: clamp01(s.x + dx),
          y: clamp01(s.y + dy),
        }))
      : catmullRomToClosedCubicSegments(nextPts, 0.5);
    return {
      ...shape,
      points: nextPts,
      segments: nextSegs,
    };
  }

  function isPointInPolygon(pt, pts) {
    if (!Array.isArray(pts) || pts.length < 3) return false;
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x;
      const yi = pts[i].y;
      const xj = pts[j].x;
      const yj = pts[j].y;
      const intersect = (yi > pt.y) !== (yj > pt.y) && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function computeShapeBadgePx(shape, rect, labelText, strokeScale = 1) {
    const b = getShapeNormalizedBounds(shape);
    const badgeH = Math.max(19, Math.min(26, Math.min(rect.width, rect.height) * 0.052)) * strokeScale;
    const charW = badgeH * 0.48;
    const badgeW = Math.max(badgeH * 1.45, String(labelText || '').length * charW + badgeH * 0.62);
    const ax = rect.left + (shape.type === 'arrow' ? clamp01(shape.x1) : b.x1) * rect.width;
    const ay = rect.top + (shape.type === 'arrow' ? clamp01(shape.y1) : b.y1) * rect.height;
    const cx = Math.max(rect.left + badgeW / 2 + 3, Math.min(rect.left + rect.width - badgeW / 2 - 3, ax + badgeW * 0.15));
    const cy = Math.max(rect.top + badgeH / 2 + 3, Math.min(rect.top + rect.height - badgeH / 2 - 3, ay - badgeH * 0.35));
    return { cx, cy, w: badgeW, h: badgeH };
  }

  function hitTestAnnotationShape(normPt, canvasPxPt, entries, rect, { allowBodyHit = true } = {}) {
    if (!normPt || !Array.isArray(entries) || !entries.length || !rect || rect.width <= 1 || rect.height <= 1) {
      return null;
    }
    const edgeTolX = 11 / rect.width;
    const edgeTolY = 11 / rect.height;

    // Reverse z-order: newest / top-most shape wins
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      const sh = entry.shape;
      if (!sh) continue;
      // 1. Always allow clicking the [seq-A] badge pill in ANY mode
      if (canvasPxPt) {
        const bp = computeShapeBadgePx(sh, rect, entry.badgeLabel, 1);
        if (
          canvasPxPt.x >= bp.cx - bp.w / 2 - 4 &&
          canvasPxPt.x <= bp.cx + bp.w / 2 + 4 &&
          canvasPxPt.y >= bp.cy - bp.h / 2 - 4 &&
          canvasPxPt.y <= bp.cy + bp.h / 2 + 4
        ) {
          return { ...entry, hitPart: 'badge' };
        }
      }
      if (!allowBodyHit) continue;
      // 2. Geometry body/stroke hit
      if (sh.type === 'rect') {
        const b = getShapeNormalizedBounds(sh);
        if (
          normPt.x >= b.x1 - edgeTolX &&
          normPt.x <= b.x2 + edgeTolX &&
          normPt.y >= b.y1 - edgeTolY &&
          normPt.y <= b.y2 + edgeTolY
        ) {
          return { ...entry, hitPart: 'body' };
        }
      } else if (sh.type === 'ellipse') {
        const b = getShapeNormalizedBounds(sh);
        const rx = Math.max(edgeTolX, (b.x2 - b.x1) / 2 + edgeTolX);
        const ry = Math.max(edgeTolY, (b.y2 - b.y1) / 2 + edgeTolY);
        const nx = (normPt.x - b.cx) / rx;
        const ny = (normPt.y - b.cy) / ry;
        if (nx * nx + ny * ny <= 1.05) {
          return { ...entry, hitPart: 'body' };
        }
      } else if (sh.type === 'arrow') {
        const p1 = { x: rect.left + clamp01(sh.x1) * rect.width, y: rect.top + clamp01(sh.y1) * rect.height };
        const p2 = { x: rect.left + clamp01(sh.x2) * rect.width, y: rect.top + clamp01(sh.y2) * rect.height };
        const ptPx = canvasPxPt || { x: rect.left + normPt.x * rect.width, y: rect.top + normPt.y * rect.height };
        if (pointToSegDist(ptPx, p1, p2) <= 14) {
          return { ...entry, hitPart: 'body' };
        }
      } else if (sh.type === 'lasso_curve') {
        const pts = Array.isArray(sh.points) ? sh.points : [];
        if (pts.length >= 3) {
          if (isPointInPolygon(normPt, pts)) return { ...entry, hitPart: 'body' };
          const ptPx = canvasPxPt || { x: rect.left + normPt.x * rect.width, y: rect.top + normPt.y * rect.height };
          for (let k = 0; k < pts.length; k++) {
            const a = pts[k];
            const b = pts[(k + 1) % pts.length];
            const pa = { x: rect.left + clamp01(a.x) * rect.width, y: rect.top + clamp01(a.y) * rect.height };
            const pb = { x: rect.left + clamp01(b.x) * rect.width, y: rect.top + clamp01(b.y) * rect.height };
            if (pointToSegDist(ptPx, pa, pb) <= 12) return { ...entry, hitPart: 'body' };
          }
        }
      }
    }
    return null;
  }

  function computeRegionNineGridLabel(cx, cy) {
    const x = clamp01(cx);
    const y = clamp01(cy);
    const col = x < 0.333 ? 'left' : x > 0.667 ? 'right' : 'center';
    const row = y < 0.333 ? 'top' : y > 0.667 ? 'bottom' : 'middle';
    if (row === 'top') {
      if (col === 'left') return '画面左上角';
      if (col === 'right') return '画面右上角';
      return '画面上方';
    }
    if (row === 'bottom') {
      if (col === 'left') return '画面左下角';
      if (col === 'right') return '画面右下角';
      return '画面下方';
    }
    if (col === 'left') return '画面左侧';
    if (col === 'right') return '画面右侧';
    if (y > 0.56) return '画面正中偏下';
    if (y < 0.44) return '画面正中偏上';
    return '画面中部';
  }

  function shapeTypeChineseName(type) {
    if (type === 'lasso_curve') return '闭合曲线';
    if (type === 'ellipse') return '椭圆';
    if (type === 'arrow') return '箭头';
    return '圆角框';
  }

  function computeAnnotationShapeBadges(annotations = []) {
    const badgeMap = new Map();
    for (const ann of annotations || []) {
      if (!ann || ann.status === 'sent') continue;
      const anchors = Array.isArray(ann.anchors)
        ? ann.anchors.slice().sort((a, b) => Number(a.timeSec || 0) - Number(b.timeSec || 0))
        : [];
      let shapeIdx = 0;
      for (const anc of anchors) {
        const shapes = Array.isArray(anc.shapes) ? anc.shapes : [];
        for (const sh of shapes) {
          if (!sh || !sh.id) continue;
          const letter = indexToLetters(shapeIdx++);
          badgeMap.set(sh.id, {
            label: `[${ann.seq}-${letter}]`,
            shortCode: `${ann.seq}-${letter}`,
            annId: ann.id,
            annSeq: ann.seq,
            anchorId: anc.id,
            color: sh.color || ann.color || ANNOT_COLORS[0],
          });
        }
      }
    }
    return badgeMap;
  }

  function formatBoundsPctText(shape) {
    const b = getShapeNormalizedBounds(shape);
    const x1 = Math.round(b.x1 * 100);
    const x2 = Math.round(b.x2 * 100);
    const y1 = Math.round(b.y1 * 100);
    const y2 = Math.round(b.y2 * 100);
    return `x=${x1}%..${x2}%, y=${y1}%..${y2}%`;
  }

  function buildStructuredMediaAiPrompt({
    mediaKind = 'video',
    filePath = '',
    relPath = '',
    videoMeta = null,
    audioMeta = null,
    fps = 30,
    annotations = [],
    frameCaptures = [],
    timestampGridCapturePath = '',
    timestampGridCount = 0,
  }) {
    const pending = (Array.isArray(annotations) ? annotations : []).filter((a) => a && a.status !== 'sent');
    const badgeMap = computeAnnotationShapeBadges(pending);
    const isAud = mediaKind === 'audio';
    const displayPath = filePath || relPath || '';

    const specParts = [];
    if (isAud) {
      if (audioMeta?.sampleRateText) specParts.push(audioMeta.sampleRateText);
      else if (audioMeta?.sampleRate) specParts.push(`${(audioMeta.sampleRate / 1000).toFixed(1)} kHz`);
      if (audioMeta?.channelLabel) specParts.push(audioMeta.channelLabel);
      else if (audioMeta?.channels) specParts.push(audioMeta.channels === 1 ? '单声道' : audioMeta.channels === 2 ? '立体声' : `${audioMeta.channels}声道`);
    } else {
      if (videoMeta?.width && videoMeta?.height) specParts.push(`${videoMeta.width}×${videoMeta.height}`);
      const effFps = Number(videoMeta?.fps || fps || 30);
      if (effFps) specParts.push(`${effFps} fps`);
    }
    const specText = specParts.length ? `（${specParts.join(' · ')}）` : '';

    const captureList = (Array.isArray(frameCaptures) ? frameCaptures : []).filter((c) => c && c.capturePath);
    const lines = [];

    if (!isAud && (captureList.length > 0 || timestampGridCapturePath)) {
      lines.push(
        captureList.length > 0
          ? `请先使用 read_file 读取下方标注截图${timestampGridCapturePath ? '与时间点批注缩略总览图' : ''}查看圈选位置；图中彩色编号（如 [1-A]、[2-A]）与下方批注一一对应，底部附带小区域局部放大特写。`
          : '请先使用 read_file 读取下方时间点批注缩略总览图查看对应帧画面；每格标题编号与下方批注一一对应。'
      );
      lines.push('');
    }

    lines.push(`- 原${isAud ? '音频' : '视频'}文件：\`${displayPath}\`${specText}`);
    if (captureList.length > 0) {
      lines.push('- 标注截图（同帧多批注已合并为同一张图）：');
      for (const cap of captureList) {
        const tc = formatTimecode(cap.timeSec || 0);
        const fno = Number.isFinite(Number(cap.frameNo)) ? cap.frameNo : formatSmpteFrame(cap.timeSec || 0, fps).frameNo;
        lines.push(`  - 帧 ${tc}（第 ${fno} 帧）：\`${cap.capturePath}\``);
      }
    }
    if (!isAud && timestampGridCapturePath) {
      lines.push(`- 时间点批注缩略总览图（共 ${Math.max(1, Number(timestampGridCount) || 1)} 帧）：\`${timestampGridCapturePath}\``);
    }

    for (const ann of pending) {
      const noteText = String(ann.note || '').trim() || '（未填写文字说明，请结合下方标记位置核查）';
      lines.push('');
      if (noteText.includes('\n')) {
        lines.push(`### 批注 ${ann.seq}`);
        lines.push(noteText);
      } else {
        lines.push(`### 批注 ${ann.seq}：${noteText}`);
      }
      const anchors = Array.isArray(ann.anchors)
        ? ann.anchors.slice().sort((a, b) => Number(a.timeSec || 0) - Number(b.timeSec || 0))
        : [];
      if (!anchors.length) {
        lines.push('- 未关联具体时间点');
        continue;
      }
      for (const anc of anchors) {
        const tc = formatTimecode(anc.timeSec || 0);
        if (isAud) {
          if (anc.loopEndSec !== null && anc.loopEndSec !== undefined && Number(anc.loopEndSec) > Number(anc.timeSec || 0) + 0.05) {
            lines.push(`- ${tc} - ${formatTimecode(anc.loopEndSec)}（A-B 区间）`);
          } else {
            lines.push(`- ${tc}（时间点）`);
          }
          continue;
        }
        const fno = Number.isFinite(Number(anc.frameNo)) ? anc.frameNo : formatSmpteFrame(anc.timeSec || 0, fps).frameNo;
        const shapes = Array.isArray(anc.shapes) ? anc.shapes : [];
        const capPath = anc.capturePath || '';
        if (!shapes.length) {
          lines.push(`- ${tc}（第 ${fno} 帧）· 时间点标记${capPath ? ` · 截图：\`${capPath}\`` : ''}`);
        } else {
          for (const sh of shapes) {
            const info = badgeMap.get(sh.id) || { label: `[${ann.seq}-A]` };
            const b = getShapeNormalizedBounds(sh);
            const grid = computeRegionNineGridLabel(b.cx, b.cy);
            const coords = formatBoundsPctText(sh);
            lines.push(
              `- ${info.label} ${tc}（第 ${fno} 帧）· ${shapeTypeChineseName(sh.type)} · ${grid}（${coords}）${capPath ? ` · 截图：\`${capPath}\`` : ''}`
            );
          }
        }
      }
    }

    return lines.join('\n');
  }

  // Legacy wrapper for backwards compatibility
  function buildMultiFrameAnnotationPrompt({ relPath, frames = [], fps = 30 }) {
    const cleanFrames = Array.isArray(frames) ? frames : [];
    const synthetic = cleanFrames.map((fr, idx) => ({
      id: `leg_${idx}`,
      seq: idx + 1,
      status: 'pending',
      note: fr.note || '',
      anchors: [
        {
          id: `anc_${idx}`,
          timeSec: fr.timeSec || 0,
          frameNo: fr.frameNo,
          capturePath: fr.capturePath || '',
          shapes: (fr.shapes || []).map((s, si) => ({ ...s, id: s.id || `sh_${idx}_${si}` })),
        },
      ],
    }));
    const caps = cleanFrames
      .filter((f) => f.capturePath)
      .map((f) => ({ timeSec: f.timeSec || 0, frameNo: f.frameNo, capturePath: f.capturePath }));
    return buildStructuredMediaAiPrompt({
      mediaKind: 'video',
      filePath: relPath,
      relPath,
      fps,
      annotations: synthetic,
      frameCaptures: caps,
    });
  }

  function hexToRgba(hex, alpha = 0.14) {
    const rgb = parseCssColorRgb(hex, [255, 77, 61]);
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`;
  }

  function drawAnnotationShapesOnContext(
    ctx,
    entries,
    rect,
    {
      strokeScale = 1,
      activeDraft = null,
      selectedShapeId = '',
      highlightShapeIds = null,
      shimmerMap = null,
      nowMs = 0,
    } = {}
  ) {
    if (!ctx || !rect || rect.width <= 1 || rect.height <= 1) return;
    const normalizedEntries = (entries || []).map((item, idx) => {
      if (item && item.shape) return item;
      return { shape: item, badgeLabel: `[1-${indexToLetters(idx)}]` };
    });
    const all = activeDraft
      ? [...normalizedEntries, { shape: { ...activeDraft, __draft: true }, badgeLabel: '' }]
      : normalizedEntries;

    const baseLineW = Math.max(2.2, Math.min(5, Math.min(rect.width, rect.height) * 0.0055)) * strokeScale;
    const toPx = (nx, ny) => ({
      x: rect.left + clamp01(nx) * rect.width,
      y: rect.top + clamp01(ny) * rect.height,
    });

    all.forEach((entry, idx) => {
      const sh = entry.shape;
      if (!sh) return;
      const color = sh.color || ANNOT_COLORS[0];
      const isSelected = Boolean(!sh.__draft && selectedShapeId && sh.id === selectedShapeId);
      const isHighlighted = Boolean(!sh.__draft && highlightShapeIds && sh.id && highlightShapeIds.has(sh.id));
      const shimmerStart = !sh.__draft && shimmerMap && sh.id ? shimmerMap.get(sh.id) : 0;
      const shimmerT = shimmerStart && nowMs >= shimmerStart ? (nowMs - shimmerStart) / 450 : -1;

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (sh.type === 'rect') {
        const p1 = toPx(Math.min(sh.x1, sh.x2), Math.min(sh.y1, sh.y2));
        const p2 = toPx(Math.max(sh.x1, sh.x2), Math.max(sh.y1, sh.y2));
        const w = Math.max(2, p2.x - p1.x);
        const h = Math.max(2, p2.y - p1.y);
        const rad = Math.min(12 * strokeScale, w * 0.22, h * 0.22);

        const traceRect = () => {
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(p1.x, p1.y, w, h, rad);
          else ctx.rect(p1.x, p1.y, w, h);
        };
        traceRect();
        ctx.fillStyle = hexToRgba(color, isHighlighted ? 0.26 : 0.12);
        ctx.fill();
        traceRect();
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.86)';
        ctx.lineWidth = baseLineW + (isHighlighted ? 5 : 3) * strokeScale;
        ctx.stroke();
        traceRect();
        ctx.strokeStyle = isHighlighted ? '#ffffff' : color;
        ctx.lineWidth = baseLineW + (isHighlighted ? 1.2 : 0) * strokeScale;
        ctx.stroke();
      } else if (sh.type === 'ellipse') {
        const p1 = toPx(Math.min(sh.x1, sh.x2), Math.min(sh.y1, sh.y2));
        const p2 = toPx(Math.max(sh.x1, sh.x2), Math.max(sh.y1, sh.y2));
        const cx = (p1.x + p2.x) / 2;
        const cy = (p1.y + p2.y) / 2;
        const rx = Math.max(2, (p2.x - p1.x) / 2);
        const ry = Math.max(2, (p2.y - p1.y) / 2);
        const traceEllipse = () => {
          ctx.beginPath();
          ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        };
        traceEllipse();
        ctx.fillStyle = hexToRgba(color, isHighlighted ? 0.26 : 0.12);
        ctx.fill();
        traceEllipse();
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.86)';
        ctx.lineWidth = baseLineW + (isHighlighted ? 5 : 3) * strokeScale;
        ctx.stroke();
        traceEllipse();
        ctx.strokeStyle = isHighlighted ? '#ffffff' : color;
        ctx.lineWidth = baseLineW + (isHighlighted ? 1.2 : 0) * strokeScale;
        ctx.stroke();
      } else if (sh.type === 'lasso_curve') {
        const segs = Array.isArray(sh.segments) && sh.segments.length ? sh.segments : null;
        const pts = Array.isArray(sh.points) ? sh.points : [];
        const traceLasso = () => {
          ctx.beginPath();
          if (segs && segs.length >= 3) {
            const s0 = toPx(segs[0].x0, segs[0].y0);
            ctx.moveTo(s0.x, s0.y);
            for (const s of segs) {
              const c1 = toPx(s.cp1x, s.cp1y);
              const c2 = toPx(s.cp2x, s.cp2y);
              const ep = toPx(s.x, s.y);
              ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, ep.x, ep.y);
            }
            ctx.closePath();
          } else if (pts.length >= 2) {
            const p0 = toPx(pts[0].x, pts[0].y);
            ctx.moveTo(p0.x, p0.y);
            for (let i = 1; i < pts.length; i++) {
              const pi = toPx(pts[i].x, pts[i].y);
              ctx.lineTo(pi.x, pi.y);
            }
            if (!sh.__draft && pts.length >= 3) ctx.closePath();
          }
        };
        if ((segs && segs.length >= 3) || pts.length >= 2) {
          if (!sh.__draft) {
            traceLasso();
            ctx.fillStyle = hexToRgba(color, isHighlighted ? 0.26 : 0.12);
            ctx.fill();
          }
          traceLasso();
          ctx.strokeStyle = 'rgba(10, 14, 22, 0.86)';
          ctx.lineWidth = baseLineW + (isHighlighted ? 5 : 3) * strokeScale;
          ctx.stroke();
          traceLasso();
          ctx.strokeStyle = isHighlighted ? '#ffffff' : color;
          ctx.lineWidth = baseLineW + (isHighlighted ? 1.2 : 0) * strokeScale;
          ctx.stroke();

          // Contract 6.4: Flowing luminous contour confirmation on closed lasso curve (450ms)
          if (shimmerT >= 0 && shimmerT <= 1) {
            const b = getShapeNormalizedBounds(sh);
            const approxPerim = Math.max(80, 2.4 * ((b.x2 - b.x1) * rect.width + (b.y2 - b.y1) * rect.height));
            const dashLen = approxPerim * 0.28;
            ctx.save();
            traceLasso();
            ctx.setLineDash([dashLen, approxPerim]);
            ctx.lineDashOffset = -approxPerim * shimmerT * 1.15;
            ctx.strokeStyle = `rgba(255, 255, 255, ${(Math.sin(shimmerT * Math.PI) * 0.95).toFixed(3)})`;
            ctx.lineWidth = baseLineW + 2.2 * strokeScale;
            ctx.stroke();
            ctx.restore();
          }
        }
      } else if (sh.type === 'arrow') {
        const p1 = toPx(sh.x1, sh.y1);
        const p2 = toPx(sh.x2, sh.y2);
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const headLen = Math.max(12, baseLineW * 4.2);
        const wing1 = { x: p2.x - headLen * Math.cos(ang - 0.44), y: p2.y - headLen * Math.sin(ang - 0.44) };
        const wing2 = { x: p2.x - headLen * Math.cos(ang + 0.44), y: p2.y - headLen * Math.sin(ang + 0.44) };
        const shaftEnd = { x: p2.x - headLen * 0.65 * Math.cos(ang), y: p2.y - headLen * 0.65 * Math.sin(ang) };

        const strokeShaft = (strokeStyle, lw) => {
          ctx.beginPath();
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(shaftEnd.x, shaftEnd.y);
          ctx.strokeStyle = strokeStyle;
          ctx.lineWidth = lw;
          ctx.stroke();
        };
        const traceHead = () => {
          ctx.beginPath();
          ctx.moveTo(p2.x, p2.y);
          ctx.lineTo(wing1.x, wing1.y);
          ctx.lineTo(wing2.x, wing2.y);
          ctx.closePath();
        };
        strokeShaft('rgba(10, 14, 22, 0.88)', baseLineW + (isHighlighted ? 5 : 3) * strokeScale);
        traceHead();
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.88)';
        ctx.lineWidth = 2.6 * strokeScale;
        ctx.stroke();

        strokeShaft(isHighlighted ? '#ffffff' : color, baseLineW + (isHighlighted ? 1 : 0) * strokeScale);
        traceHead();
        ctx.fillStyle = isHighlighted ? '#ffffff' : color;
        ctx.fill();
      }

      // Dashed selection frame + 4 corner grips for selected shape
      if (isSelected) {
        const b = getShapeNormalizedBounds(sh);
        const sp1 = toPx(b.x1, b.y1);
        const sp2 = toPx(b.x2, b.y2);
        const pad = 6 * strokeScale;
        const sx = sp1.x - pad;
        const sy = sp1.y - pad;
        const sw = Math.max(12, sp2.x - sp1.x + pad * 2);
        const shPx = Math.max(12, sp2.y - sp1.y + pad * 2);
        ctx.save();
        ctx.setLineDash([5 * strokeScale, 4 * strokeScale]);
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.85)';
        ctx.lineWidth = 3 * strokeScale;
        ctx.strokeRect(sx, sy, sw, shPx);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6 * strokeScale;
        ctx.strokeRect(sx, sy, sw, shPx);
        ctx.setLineDash([]);
        const corners = [
          [sx, sy],
          [sx + sw, sy],
          [sx, sy + shPx],
          [sx + sw, sy + shPx],
        ];
        for (const [cx, cy] of corners) {
          ctx.beginPath();
          ctx.arc(cx, cy, 3.6 * strokeScale, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#0c1018';
          ctx.lineWidth = 1.4 * strokeScale;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Double-outlined high-contrast Set-of-Mark pill badge ([1-A], [2-A]...)
      if (!sh.__draft) {
        const label = entry.badgeLabel || `[1-${indexToLetters(idx)}]`;
        const bp = computeShapeBadgePx(sh, rect, label, strokeScale);
        const bx = bp.cx - bp.w / 2;
        const by = bp.cy - bp.h / 2;
        const br = bp.h / 2;
        const tracePill = () => {
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(bx, by, bp.w, bp.h, br);
          else ctx.rect(bx, by, bp.w, bp.h);
        };
        tracePill();
        ctx.fillStyle = color;
        ctx.fill();
        tracePill();
        ctx.lineWidth = 3.2 * strokeScale;
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.92)';
        ctx.stroke();
        tracePill();
        ctx.lineWidth = 1.2 * strokeScale;
        ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(255, 255, 255, 0.82)';
        ctx.stroke();

        ctx.fillStyle = '#0c1018';
        ctx.font = `700 ${Math.round(bp.h * 0.58)}px "Segoe UI", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bp.cx, bp.cy + 0.5);
      }

      ctx.restore();
    });
  }

  function renderAnnotatedCompositeDataUrl({ doc, baseSource, naturalWidth, naturalHeight, entries = [], shapes = [] }) {
    const srcW = Math.max(2, Number(naturalWidth) || 640);
    const srcH = Math.max(2, Number(naturalHeight) || 360);
    const maxEdge = 1440;
    const scaleDown = Math.min(1, maxEdge / Math.max(srcW, srcH));
    const mainW = Math.max(2, Math.round(srcW * scaleDown));
    const mainH = Math.max(2, Math.round(srcH * scaleDown));

    const drawEntries =
      Array.isArray(entries) && entries.length
        ? entries
        : (shapes || []).map((sh, i) => ({ shape: sh, badgeLabel: `[1-${indexToLetters(i)}]` }));

    const smallItems = [];
    drawEntries.forEach((ent, idx) => {
      const sh = ent.shape;
      if (!sh) return;
      const b = getShapeNormalizedBounds(sh);
      const area = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
      if (area < 0.24 && smallItems.length < 4) {
        smallItems.push({ sh, label: ent.badgeLabel || `[1-${indexToLetters(idx)}]`, bounds: b });
      }
    });

    const hasCropStrip = smallItems.length > 0 && srcW >= 240 && srcH >= 180;
    const stripPad = 12;
    const stripH = hasCropStrip ? Math.max(132, Math.min(200, Math.round(mainH * 0.28))) : 0;
    const totalH = mainH + (hasCropStrip ? stripH + stripPad : 0);

    const canvas = doc.createElement('canvas');
    canvas.width = mainW;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    ctx.fillStyle = '#0c0f16';
    ctx.fillRect(0, 0, mainW, totalH);
    if (baseSource) {
      ctx.drawImage(baseSource, 0, 0, mainW, mainH);
    }

    drawAnnotationShapesOnContext(
      ctx,
      drawEntries,
      { left: 0, top: 0, width: mainW, height: mainH },
      { strokeScale: Math.max(1, mainW / 760) }
    );

    if (hasCropStrip && baseSource) {
      const stripY = mainH + stripPad;
      const count = smallItems.length;
      const gap = 10;
      const tileW = Math.floor((mainW - stripPad * 2 - gap * (count - 1)) / count);
      const tileH = stripH - stripPad;

      smallItems.forEach((item, ti) => {
        const b = item.bounds;
        const padX = Math.max(0.05, (b.x2 - b.x1) * 0.35);
        const padY = Math.max(0.05, (b.y2 - b.y1) * 0.35);
        const sx = Math.max(0, Math.floor((b.x1 - padX) * srcW));
        const sy = Math.max(0, Math.floor((b.y1 - padY) * srcH));
        const sw = Math.max(32, Math.min(srcW - sx, Math.ceil((b.x2 - b.x1 + padX * 2) * srcW)));
        const shPx = Math.max(32, Math.min(srcH - sy, Math.ceil((b.y2 - b.y1 + padY * 2) * srcH)));
        const dx = stripPad + ti * (tileW + gap);
        const dy = stripY;

        ctx.save();
        ctx.fillStyle = '#141925';
        ctx.fillRect(dx, dy, tileW, tileH);
        const fit = Math.min(tileW / sw, tileH / shPx);
        const dw = Math.round(sw * fit);
        const dh = Math.round(shPx * fit);
        const ox = dx + Math.round((tileW - dw) / 2);
        const oy = dy + Math.round((tileH - dh) / 2);
        ctx.drawImage(baseSource, sx, sy, sw, shPx, ox, oy, dw, dh);
        ctx.strokeStyle = item.sh.color || ANNOT_COLORS[0];
        ctx.lineWidth = 2;
        ctx.strokeRect(dx + 1, dy + 1, tileW - 2, tileH - 2);

        const labelText = `${item.label} 局部特写`;
        ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
        const tw = ctx.measureText(labelText).width + 12;
        ctx.fillStyle = 'rgba(12, 16, 24, 0.86)';
        ctx.fillRect(dx + 4, dy + 4, tw, 20);
        ctx.fillStyle = item.sh.color || ANNOT_COLORS[0];
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, dx + 10, dy + 14);
        ctx.restore();
      });
    }

    let out = canvas.toDataURL('image/png');
    if (out.length > 1050000) {
      out = canvas.toDataURL('image/jpeg', 0.88);
    }
    return out;
  }

  // ── Browser WebAudio Client-Side Waveform Extractor (Zero-FFmpeg Fallback) ──
  function extractWaveformFromAudioBuffer(audioBuffer, reqBuckets = 960) {
    if (!audioBuffer || !audioBuffer.length || !audioBuffer.numberOfChannels) return null;
    const totalSamples = audioBuffer.length;
    const channels = audioBuffer.numberOfChannels;
    const sampleRate = audioBuffer.sampleRate || 44100;
    const duration = audioBuffer.duration || totalSamples / sampleRate;
    const buckets = Math.max(16, Math.min(reqBuckets, totalSamples));
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = channels >= 2 ? audioBuffer.getChannelData(1) : null;

    const peaks = new Array(buckets);
    const peaksL = new Array(buckets);
    const peaksR = ch1 ? new Array(buckets) : null;
    let globalPeak = 0;
    const clipThreshold = 0.96605;
    const silenceThreshold = 0.004;
    const clipBuckets = [];
    const silenceRanges = [];
    const secPerBucket = buckets > 0 && duration > 0 ? duration / buckets : 0;
    let silentStartIdx = -1;

    for (let b = 0; b < buckets; b++) {
      const s0 = Math.floor((b * totalSamples) / buckets);
      const s1 = Math.max(s0 + 1, Math.floor(((b + 1) * totalSamples) / buckets));
      const stride = Math.max(1, Math.floor((s1 - s0) / 1024));
      let mL = 0;
      let mR = 0;
      for (let i = s0; i < s1; i += stride) {
        const aL = Math.abs(ch0[i] || 0);
        if (aL > mL) mL = aL;
        if (ch1) {
          const aR = Math.abs(ch1[i] || 0);
          if (aR > mR) mR = aR;
        }
      }
      const mAll = ch1 ? Math.max(mL, mR) : mL;
      const rAll = Math.round(Math.min(1, mAll) * 10000) / 10000;
      peaks[b] = rAll;
      peaksL[b] = Math.round(Math.min(1, mL) * 10000) / 10000;
      if (peaksR) peaksR[b] = Math.round(Math.min(1, mR) * 10000) / 10000;
      if (rAll > globalPeak) globalPeak = rAll;
      if (rAll >= clipThreshold) clipBuckets.push(b);
      if (rAll < silenceThreshold) {
        if (silentStartIdx === -1) silentStartIdx = b;
      } else if (silentStartIdx !== -1) {
        if (secPerBucket > 0) {
          const st = silentStartIdx * secPerBucket;
          const ed = b * secPerBucket;
          if (ed - st >= 0.45) {
            silenceRanges.push({ start: Math.round(st * 100) / 100, end: Math.round(ed * 100) / 100 });
          }
        }
        silentStartIdx = -1;
      }
    }
    if (silentStartIdx !== -1 && secPerBucket > 0) {
      const st = silentStartIdx * secPerBucket;
      const ed = buckets * secPerBucket;
      if (ed - st >= 0.45) {
        silenceRanges.push({ start: Math.round(st * 100) / 100, end: Math.round(ed * 100) / 100 });
      }
    }
    const peakDb = globalPeak > 1e-6 ? Math.round(20 * Math.log10(globalPeak) * 10) / 10 : -96;
    return {
      ok: true,
      hasAudio: true,
      source: 'browser_webaudio',
      duration: Math.round(duration * 100) / 100,
      sampleRate,
      channels,
      channelLayout: channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels}ch`,
      buckets,
      peaks,
      peaksL,
      peaksR,
      peakDb,
      clipBuckets,
      clipRatio: buckets > 0 ? Math.round((clipBuckets.length / buckets) * 10000) / 10000 : 0,
      silenceRanges,
    };
  }

  function computeSpriteTileRect(sprite, timeSec) {
    if (!sprite || !sprite.ok || !sprite.count || !sprite.cols || !sprite.tileW || !sprite.tileH) return null;
    const dur = Math.max(0.01, Number(sprite.duration || 1));
    const ratio = Math.max(0, Math.min(0.9999, (Number(timeSec) || 0) / dur));
    const idx = Math.min(sprite.count - 1, Math.floor(ratio * sprite.count));
    const col = idx % sprite.cols;
    const row = Math.floor(idx / sprite.cols);
    return {
      idx,
      col,
      row,
      bgX: -col * sprite.tileW,
      bgY: -row * sprite.tileH,
      bgW: sprite.cols * sprite.tileW,
      bgH: sprite.rows * sprite.tileH,
      tileW: sprite.tileW,
      tileH: sprite.tileH,
    };
  }

  function base64ToBlobUrl(doc, b64, mime) {
    const win = doc.defaultView || window;
    if (!b64 || !win?.atob || !win?.URL?.createObjectURL) return '';
    try {
      const bin = win.atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new win.Blob([bytes], { type: mime });
      return win.URL.createObjectURL(blob);
    } catch {
      return '';
    }
  }

  function dataUrlToBlob(win, dataUrl) {
    try {
      const parts = String(dataUrl || '').split(',');
      if (parts.length < 2) return null;
      const mimeM = /^data:([^;]+);base64/i.exec(parts[0]);
      const mime = mimeM ? mimeM[1] : 'image/png';
      const bin = win.atob(parts[1]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new win.Blob([arr], { type: mime });
    } catch {
      return null;
    }
  }

  function parseCssColorRgb(str, fallback = [102, 157, 246]) {
    const s = String(str || '').trim();
    const rgbM = /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i.exec(s);
    if (rgbM) return [Number(rgbM[1]), Number(rgbM[2]), Number(rgbM[3])];
    const hexM = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (hexM) {
      let h = hexM[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return fallback;
  }

  function resolveThemePalette(el, win) {
    const cs = win?.getComputedStyle?.(el);
    const fgStr = cs?.getPropertyValue('--aw-fg')?.trim() || cs?.color || '#f2f2f5';
    const mutedStr = cs?.getPropertyValue('--aw-fg-muted')?.trim() || '#8f93a3';
    const accentStr = cs?.getPropertyValue('--aw-accent')?.trim() || '#669df6';
    const warnStr = cs?.getPropertyValue('--aw-warning')?.trim() || '#f2b84b';
    const dangerStr = cs?.getPropertyValue('--aw-danger')?.trim() || '#e5534b';
    const fgRgb = parseCssColorRgb(fgStr, [242, 242, 245]);
    const mutedRgb = parseCssColorRgb(mutedStr, [143, 147, 163]);
    const accentRgb = parseCssColorRgb(accentStr, [102, 157, 246]);
    const warnRgb = parseCssColorRgb(warnStr, [242, 184, 75]);
    const dangerRgb = parseCssColorRgb(dangerStr, [229, 83, 75]);
    const fgLum = fgRgb[0] * 0.299 + fgRgb[1] * 0.587 + fgRgb[2] * 0.114;
    const isDark = fgLum > 132;
    return {
      isDark,
      fg: `rgb(${fgRgb.join(',')})`,
      fgAlpha: (a) => `rgba(${fgRgb[0]},${fgRgb[1]},${fgRgb[2]},${a})`,
      mutedAlpha: (a) => `rgba(${mutedRgb[0]},${mutedRgb[1]},${mutedRgb[2]},${a})`,
      accent: `rgb(${accentRgb.join(',')})`,
      accentAlpha: (a) => `rgba(${accentRgb[0]},${accentRgb[1]},${accentRgb[2]},${a})`,
      warn: `rgb(${warnRgb.join(',')})`,
      warnAlpha: (a) => `rgba(${warnRgb[0]},${warnRgb[1]},${warnRgb[2]},${a})`,
      danger: `rgb(${dangerRgb.join(',')})`,
      dangerAlpha: (a) => `rgba(${dangerRgb[0]},${dangerRgb[1]},${dangerRgb[2]},${a})`,
    };
  }

  function readLsPref(win, key, fallback = '') {
    try {
      const v = win?.localStorage?.getItem?.(key);
      return v !== null && v !== undefined ? String(v) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeLsPref(win, key, val) {
    try {
      win?.localStorage?.setItem?.(key, String(val));
    } catch {}
  }

  function chooseRulerStep(visibleDurationSec, cssWidth) {
    const pxPerSec = visibleDurationSec > 0 ? cssWidth / visibleDurationSec : 10;
    const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
    for (const c of candidates) {
      if (c * pxPerSec >= 68) return c;
    }
    return 1800;
  }

  function easeOutBack(t) {
    const x = Math.max(0, Math.min(1, t));
    const c1 = 1.42;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  function easeOutCubic(t) {
    const x = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - x, 3);
  }

  // ── WebAudio 0%~200% Gain + Analyser Engine ────────────────────────────────
  function createGainEngine(win) {
    let audioCtx = null;
    let gainNode = null;
    let analyser = null;
    let wiredEl = null;
    let supported = Boolean(win && (win.AudioContext || win.webkitAudioContext));
    let gainVal = 1.0;
    let muted = false;

    function ensureWired(mediaEl) {
      if (!supported || !mediaEl) return false;
      if (wiredEl === mediaEl && audioCtx && gainNode) {
        if (audioCtx.state === 'suspended') {
          try {
            const p = audioCtx.resume();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {}
        }
        return true;
      }
      try {
        const Ctor = win.AudioContext || win.webkitAudioContext;
        if (!audioCtx) audioCtx = new Ctor();
        const srcNode = audioCtx.createMediaElementSource(mediaEl);
        gainNode = audioCtx.createGain();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.78;
        srcNode.connect(gainNode);
        gainNode.connect(analyser);
        analyser.connect(audioCtx.destination);
        wiredEl = mediaEl;
        mediaEl.volume = 1;
        gainNode.gain.value = muted ? 0 : gainVal;
        if (audioCtx.state === 'suspended') {
          try {
            const p = audioCtx.resume();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {}
        }
        return true;
      } catch {
        supported = false;
        return false;
      }
    }

    function applyTo(mediaEl, { forceWire = false } = {}) {
      if (!mediaEl) return;
      const effectiveGain = muted ? 0 : gainVal;
      if (wiredEl === mediaEl && gainNode) {
        mediaEl.muted = muted;
        mediaEl.volume = 1;
        gainNode.gain.value = effectiveGain;
        return;
      }
      if ((effectiveGain > 1.001 || forceWire) && supported) {
        if (ensureWired(mediaEl)) {
          mediaEl.muted = muted;
          gainNode.gain.value = effectiveGain;
          return;
        }
      }
      mediaEl.muted = muted;
      mediaEl.volume = Math.max(0, Math.min(1, effectiveGain));
    }

    return {
      isSupported: () => supported,
      getGain: () => gainVal,
      isMuted: () => muted,
      setGain(nextGain, mediaEl) {
        gainVal = Math.max(0, Math.min(supported ? 2.0 : 1.0, Number(nextGain) || 0));
        if (gainVal > 0 && muted) muted = false;
        applyTo(mediaEl, { forceWire: gainVal > 1.001 });
      },
      setMuted(nextMuted, mediaEl) {
        muted = Boolean(nextMuted);
        applyTo(mediaEl);
      },
      ensureSpectrumReady(mediaEl) {
        return ensureWired(mediaEl);
      },
      getFrequencyData(targetArray) {
        if (!analyser || !targetArray) return false;
        try {
          analyser.getByteFrequencyData(targetArray);
          return true;
        } catch {
          return false;
        }
      },
      resetElement() {
        wiredEl = null;
        gainNode = null;
        analyser = null;
      },
      destroy() {
        wiredEl = null;
        gainNode = null;
        analyser = null;
        if (audioCtx) {
          try {
            const p = audioCtx.close();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {}
          audioCtx = null;
        }
      },
    };
  }

  // ── Precision Interactive Canvas Waveform Component ────────────────────────
  function createWaveformDeck({
    containerEl,
    doc,
    win,
    compact = false,
    getState,
    getSpectrumBins,
    onSeek,
    onSetLoop,
    onHover,
    onLeave,
    onZoomChange,
  }) {
    const wrap = mark(doc.createElement('div'));
    wrap.className = compact ? 'aw-wave-deck aw-wave-deck-compact' : 'aw-wave-deck';
    wrap.setAttribute('data-aw-wheel-passthrough', '1');
    wrap.setAttribute('data-aw-media-drag', '1');

    const minimapEl = mark(doc.createElement('div'));
    minimapEl.className = 'aw-wave-minimap';
    minimapEl.setAttribute('data-aw-wheel-passthrough', '1');
    minimapEl.setAttribute('data-aw-media-drag', '1');
    minimapEl.hidden = true;
    minimapEl.innerHTML = `<div class="aw-wave-minimap-thumb"></div><div class="aw-wave-minimap-playhead"></div>`;

    const canvasWrap = mark(doc.createElement('div'));
    canvasWrap.className = 'aw-wave-canvas-wrap';
    canvasWrap.setAttribute('data-aw-wheel-passthrough', '1');
    canvasWrap.setAttribute('data-aw-media-drag', '1');

    const canvas = mark(doc.createElement('canvas'));
    canvas.className = 'aw-media-wave-canvas';
    canvas.setAttribute('data-aw-wheel-passthrough', '1');
    canvas.setAttribute('data-aw-media-drag', '1');

    const abChip = mark(doc.createElement('div'));
    abChip.className = 'aw-wave-ab-chip';
    abChip.hidden = true;

    const hoverTip = mark(doc.createElement('div'));
    hoverTip.className = 'aw-wave-hover-tip';
    hoverTip.hidden = true;

    canvasWrap.append(canvas, hoverTip);
    wrap.append(minimapEl, canvasWrap, abChip);
    containerEl.innerHTML = '';
    containerEl.appendChild(wrap);

    const mmThumb = minimapEl.querySelector('.aw-wave-minimap-thumb');
    const mmHead = minimapEl.querySelector('.aw-wave-minimap-playhead');

    let zoom = 1;
    let viewStart = 0;
    let hoverNormX = -1;
    let dragMode = '';
    let dragStartX = 0;
    let dragAnchorTime = 0;
    let dragMoved = false;
    let mmStartOffset = 0;
    let specData = new Uint8Array(128);
    let specPeakCaps = new Float32Array(44);
    let rafId = 0;
    let skeletonPhase = 0;
    let disposed = false;

    // Optional micro-animation states (only active when explicitly triggered)
    let revealAnim = null; // { startMs, durationMs: 650, originNorm }
    let collapseAnim = null; // { startMs, durationMs: 260, originNorm }
    let morphAnim = null; // { startMs, durationMs: 380, fromMode, toMode }

    const reducedMotion = Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

    function getViewSpan() {
      return 1 / Math.max(1, Math.min(32, zoom));
    }

    function clampViewStart() {
      const span = getViewSpan();
      viewStart = Math.max(0, Math.min(Math.max(0, 1 - span), viewStart));
    }

    function timeToX(timeSec, duration, cssW) {
      if (!duration || duration <= 0) return 0;
      const norm = timeSec / duration;
      const span = getViewSpan();
      return ((norm - viewStart) / span) * cssW;
    }

    function xToTime(clientX, duration) {
      const rect = canvas.getBoundingClientRect();
      const rel = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
      const norm = Math.max(0, Math.min(1, viewStart + rel * getViewSpan()));
      return norm * Math.max(0, duration || 0);
    }

    function updateMinimap(curTime, duration) {
      const zoomed = zoom > 1.05;
      minimapEl.hidden = !zoomed;
      if (!zoomed) return;
      const span = getViewSpan();
      if (mmThumb) {
        mmThumb.style.left = `${(viewStart * 100).toFixed(2)}%`;
        mmThumb.style.width = `${Math.max(3.5, span * 100).toFixed(2)}%`;
      }
      if (mmHead && duration > 0) {
        const pct = Math.max(0, Math.min(100, (curTime / duration) * 100));
        mmHead.style.left = `${pct.toFixed(2)}%`;
      }
    }

    function updateAbChip(st) {
      if (st.loopA !== null && st.loopB !== null && st.loopB > st.loopA + 0.05) {
        abChip.hidden = false;
        const spanSec = Math.max(0, st.loopB - st.loopA);
        const txt = `A ${formatTimecode(st.loopA)} — B ${formatTimecode(st.loopB)} (${spanSec.toFixed(2)}s)`;
        if (abChip.getAttribute('data-sig') !== txt) {
          abChip.setAttribute('data-sig', txt);
          abChip.innerHTML = `
            <span class="aw-wave-ab-info">
              <span class="aw-wave-ab-dot" aria-hidden="true"></span>
              <span class="aw-wave-ab-lbl">A-B 选区</span>
              <span class="aw-wave-ab-range">${esc(formatTimecode(st.loopA))} — ${esc(formatTimecode(st.loopB))}</span>
              <span class="aw-wave-ab-dur">${esc(spanSec.toFixed(2))}s</span>
            </span>
            <button type="button" class="aw-wave-ab-clear" title="清除 A-B 循环选区">${MEDIA_ICONS.close}<span>清除</span></button>`;
          abChip.querySelector('.aw-wave-ab-clear')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            onSetLoop?.(null, null);
          });
        }
      } else {
        abChip.hidden = true;
      }
    }

    function computeRevealScale(barNormX, nowMs) {
      if (collapseAnim) {
        const elapsed = nowMs - collapseAnim.startMs;
        if (elapsed >= collapseAnim.durationMs) {
          collapseAnim = null;
          return 0.04;
        }
        const dist = Math.abs(barNormX - collapseAnim.originNorm);
        const edgeFirstDelay = Math.max(0, 1 - Math.min(1, dist * 1.45)) * 105;
        const localT = (elapsed - edgeFirstDelay) / Math.max(90, collapseAnim.durationMs - 105);
        if (localT <= 0) return 1;
        return Math.max(0.04, 1 - easeOutCubic(Math.min(1, localT)) * 0.96);
      }
      if (!revealAnim) return 1;
      const elapsed = nowMs - revealAnim.startMs;
      if (elapsed >= revealAnim.durationMs) {
        revealAnim = null;
        return 1;
      }
      const dist = Math.abs(barNormX - revealAnim.originNorm);
      const delay = dist * 290;
      const localT = (elapsed - delay) / Math.max(120, revealAnim.durationMs - 290);
      if (localT <= 0) return 0.06;
      return Math.max(0.06, easeOutBack(Math.min(1, localT)));
    }

    function isDeckVisible() {
      if (disposed || !canvas.isConnected) return false;
      if (wrap.closest?.('[hidden]')) return false;
      const stage = wrap.closest?.('.aw-video-stage');
      if (stage && (stage.hasAttribute('data-aw-fullscreen') || doc?.fullscreenElement === stage)) {
        if (wrap.closest?.('.aw-video-controls-dock')) return false;
      }
      if (Number(doc?.documentElement?.clientWidth || 0) > 0 && canvasWrap.clientWidth <= 0 && canvasWrap.clientHeight <= 0) {
        return false;
      }
      return true;
    }

    function draw() {
      if (!isDeckVisible()) return;
      const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
      const st = getState();
      const rect = canvasWrap.getBoundingClientRect();
      const cssW = Math.max(180, Math.floor(rect.width || 360));
      const cssH = Math.max(compact ? 46 : 112, Math.floor(rect.height || (compact ? 48 : 148)));
      const dpr = Math.min(2, win?.devicePixelRatio || 1);
      const pxW = Math.floor(cssW * dpr);
      const pxH = Math.floor(cssH * dpr);
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW;
        canvas.height = pxH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const duration = Math.max(0, Number(st.duration || 0));
      const curTime = Math.max(0, Number(st.currentTime || 0));

      if (st.playing && zoom > 1.05 && duration > 0 && !dragMode) {
        const playNorm = curTime / duration;
        const span = getViewSpan();
        if (playNorm > viewStart + span * 0.96 || playNorm < viewStart) {
          viewStart = Math.max(0, Math.min(1 - span, playNorm - span * 0.1));
        }
      }

      updateMinimap(curTime, duration);
      updateAbChip(st);

      const pal = resolveThemePalette(wrap, win);
      const rulerH = compact ? 0 : 18;
      const plotH = Math.max(32, cssH - rulerH);
      const midY = plotH * (st.viewMode === 'mirror' && !compact ? 0.54 : 0.5);

      // Compute morph interpolation factor for Contract 6.5 (380ms mode morph)
      let morphT = 1;
      if (morphAnim) {
        const rawT = (nowMs - morphAnim.startMs) / morphAnim.durationMs;
        if (rawT >= 1) {
          morphAnim = null;
          morphT = 1;
        } else {
          morphT = easeOutCubic(Math.max(0, rawT));
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      ctx.strokeStyle = pal.mutedAlpha(pal.isDark ? 0.13 : 0.15);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(midY) + 0.5);
      ctx.lineTo(cssW, Math.round(midY) + 0.5);
      if (!compact) {
        const q1 = Math.round(plotH * 0.24) + 0.5;
        const q3 = Math.round(plotH * 0.78) + 0.5;
        ctx.moveTo(0, q1);
        ctx.lineTo(cssW, q1);
        ctx.moveTo(0, q3);
        ctx.lineTo(cssW, q3);
      }
      ctx.stroke();

      const wf = st.waveform;
      const peaks = wf && Array.isArray(wf.peaks) ? wf.peaks : null;

      if (st.waveformEmpty) {
        ctx.fillStyle = pal.mutedAlpha(0.85);
        ctx.font = `12px ${win.getComputedStyle(wrap).fontFamily || 'sans-serif'}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('此视频不含音轨', cssW / 2, plotH / 2);
        ctx.restore();
        return;
      }

      if (!compact && st.viewMode === 'spectrum') {
        const barCount = 44;
        const gap = 3;
        const barW = Math.max(2, (cssW - 16 - (barCount - 1) * gap) / barCount);
        const startX = 8;
        const gotLive = st.playing && typeof getSpectrumBins === 'function' && getSpectrumBins(specData);

        for (let i = 0; i < barCount; i++) {
          let norm = 0;
          if (gotLive) {
            const lo = Math.floor(Math.pow(i / barCount, 1.55) * 92);
            const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / barCount, 1.55) * 92));
            let sum = 0;
            for (let b = lo; b < hi; b++) sum += specData[b] || 0;
            norm = Math.min(1, sum / ((hi - lo) * 255));
          } else if (peaks && peaks.length) {
            const pIdx = Math.floor((i / barCount) * peaks.length);
            norm = (Number(peaks[pIdx]) || 0.08) * 0.35;
          } else {
            norm = 0.08 + 0.06 * Math.sin(i * 0.45);
          }

          if (norm > specPeakCaps[i]) specPeakCaps[i] = norm;
          else specPeakCaps[i] = Math.max(norm, specPeakCaps[i] - (st.playing ? 0.018 : 0.04));

          const targetBh = Math.max(3, norm * (plotH - 18));
          const morphScale = morphAnim ? 0.32 + 0.68 * morphT : 1;
          const bh = Math.max(3, targetBh * morphScale);
          const x = startX + i * (barW + gap);
          const targetY = plotH - 6 - bh;
          const y = morphAnim ? midY * (1 - morphT) + targetY * morphT : targetY;
          const grad = ctx.createLinearGradient(0, plotH - 6, 0, 8);
          grad.addColorStop(0, pal.accentAlpha(pal.isDark ? 0.48 : 0.56));
          grad.addColorStop(0.75, pal.accentAlpha(0.95));
          grad.addColorStop(1, pal.warnAlpha(0.95));
          ctx.fillStyle = st.playing ? grad : pal.mutedAlpha(pal.isDark ? 0.32 : 0.36);
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x, y, barW, bh, [2, 2, 0, 0]);
          else ctx.rect(x, y, barW, bh);
          ctx.fill();

          if (st.playing && specPeakCaps[i] > 0.05) {
            const capY = plotH - 6 - specPeakCaps[i] * (plotH - 18) - 3;
            ctx.fillStyle = pal.fgAlpha(0.75);
            ctx.fillRect(x, capY, barW, 2);
          }
        }
        if (!st.playing) {
          ctx.fillStyle = pal.mutedAlpha(0.88);
          ctx.font = `12px ${win.getComputedStyle(wrap).fontFamily || 'sans-serif'}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('开始播放以实时查看对数频谱律动', cssW / 2, 18);
        }
      } else if (!peaks || !peaks.length) {
        const barStep = compact ? 5 : 6;
        const barW = compact ? 2.5 : 3;
        const count = Math.floor(cssW / barStep);
        const phase = reducedMotion ? 0 : skeletonPhase;
        const playX = duration > 0 ? timeToX(curTime, duration, cssW) : 0;
        for (let i = 0; i < count; i++) {
          const x = i * barStep + 1;
          const t = i / Math.max(1, count);
          const env =
            0.18 +
            0.32 * Math.abs(Math.sin(t * 9.5 + phase * 1.4)) *
              (0.55 + 0.45 * Math.cos(t * 4.2 - phase * 0.9));
          const revScale = computeRevealScale(t, nowMs);
          const h = Math.max(3, env * (plotH * 0.72) * revScale);
          ctx.fillStyle = x <= playX ? pal.accentAlpha(0.72) : pal.mutedAlpha(pal.isDark ? 0.28 : 0.3);
          ctx.fillRect(x, midY - h / 2, barW, h);
        }
        if (!st.waveformPending) {
          ctx.fillStyle = pal.mutedAlpha(0.82);
          ctx.font = `12px ${win.getComputedStyle(wrap).fontFamily || 'sans-serif'}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(st.waveformUnavailableMsg || '波形暂不可用（播放不受影响）', cssW / 2, plotH / 2);
        }
      } else {
        const span = getViewSpan();
        const n = peaks.length;
        const playX = duration > 0 ? timeToX(curTime, duration, cssW) : -1;
        const isDual = !compact && st.viewMode === 'dual' && Array.isArray(wf.peaksL) && Array.isArray(wf.peaksR);

        if (Array.isArray(wf.silenceRanges) && wf.silenceRanges.length && duration > 0) {
          ctx.save();
          ctx.strokeStyle = pal.mutedAlpha(pal.isDark ? 0.42 : 0.45);
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 4]);
          const ys = isDual
            ? [Math.round(plotH * 0.26) + 0.5, Math.round(plotH * 0.74) + 0.5]
            : [Math.round(midY) + 0.5];
          for (const sr of wf.silenceRanges) {
            const x1 = Math.max(0, timeToX(sr.start, duration, cssW));
            const x2 = Math.min(cssW, timeToX(sr.end, duration, cssW));
            if (x2 - x1 > 4) {
              for (const yLine of ys) {
                ctx.beginPath();
                ctx.moveTo(x1, yLine);
                ctx.lineTo(x2, yLine);
                ctx.stroke();
              }
            }
          }
          ctx.restore();
        }

        const barStep = compact ? 3 : 3.2;
        const barW = compact ? 1.85 : 2.1;
        const cols = Math.max(24, Math.floor(cssW / barStep));
        const clipSet = Array.isArray(wf.clipBuckets) && wf.clipBuckets.length ? new Set(wf.clipBuckets) : null;

        const playedGradTop = ctx.createLinearGradient(0, 6, 0, midY);
        playedGradTop.addColorStop(0, pal.accent);
        playedGradTop.addColorStop(1, pal.accentAlpha(pal.isDark ? 0.72 : 0.82));

        const unplayedTop = pal.mutedAlpha(pal.isDark ? 0.44 : 0.46);
        const unplayedBot = pal.mutedAlpha(pal.isDark ? 0.22 : 0.24);
        const playedBot = pal.accentAlpha(pal.isDark ? 0.36 : 0.42);

        if (isDual) {
          const midL = morphAnim ? midY * (1 - morphT) + plotH * 0.26 * morphT : plotH * 0.26;
          const midR = morphAnim ? midY * (1 - morphT) + plotH * 0.74 * morphT : plotH * 0.74;
          const maxAmp = plotH * 0.21;
          ctx.strokeStyle = pal.mutedAlpha((pal.isDark ? 0.16 : 0.18) * morphT);
          ctx.beginPath();
          ctx.moveTo(0, Math.round(plotH * 0.5) + 0.5);
          ctx.lineTo(cssW, Math.round(plotH * 0.5) + 0.5);
          ctx.stroke();

          for (let c = 0; c < cols; c++) {
            const x = c * barStep;
            const norm0 = viewStart + (c / cols) * span;
            const norm1 = viewStart + ((c + 1) / cols) * span;
            const i0 = Math.max(0, Math.min(n - 1, Math.floor(norm0 * n)));
            const i1 = Math.max(i0 + 1, Math.min(n, Math.ceil(norm1 * n)));
            let pL = 0;
            let pR = 0;
            for (let k = i0; k < i1; k++) {
              const vL = Number(wf.peaksL[k]) || 0;
              const vR = Number(wf.peaksR[k]) || 0;
              if (vL > pL) pL = vL;
              if (vR > pR) pR = vR;
            }
            const revScale = computeRevealScale(c / Math.max(1, cols), nowMs);
            const isPlayed = x <= playX;
            const hL = Math.max(1.6, pL * maxAmp * 2 * revScale);
            const hR = Math.max(1.6, pR * maxAmp * 2 * revScale);
            ctx.fillStyle = isPlayed ? pal.accent : unplayedTop;
            ctx.fillRect(x, midL - hL / 2, barW, hL);
            ctx.fillStyle = isPlayed ? pal.accentAlpha(0.82) : pal.mutedAlpha(pal.isDark ? 0.36 : 0.4);
            ctx.fillRect(x, midR - hR / 2, barW, hR);
          }

          ctx.fillStyle = pal.mutedAlpha(0.85 * morphT);
          ctx.font = `600 10px ${win.getComputedStyle(wrap).fontFamily || 'monospace'}`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText('L', 6, 4);
          ctx.fillText('R', 6, Math.round(plotH * 0.5) + 4);
        } else {
          const topMax = compact ? plotH * 0.43 : plotH * 0.46;
          const botMax = compact ? plotH * 0.4 : plotH * 0.34;
          const mScale = morphAnim ? 0.55 + 0.45 * morphT : 1;
          for (let c = 0; c < cols; c++) {
            const x = c * barStep;
            const norm0 = viewStart + (c / cols) * span;
            const norm1 = viewStart + ((c + 1) / cols) * span;
            const i0 = Math.max(0, Math.min(n - 1, Math.floor(norm0 * n)));
            const i1 = Math.max(i0 + 1, Math.min(n, Math.ceil(norm1 * n)));
            let pk = 0;
            let clipped = false;
            for (let k = i0; k < i1; k++) {
              const v = Number(peaks[k]) || 0;
              if (v > pk) pk = v;
              if (clipSet && clipSet.has(k)) clipped = true;
            }
            const revScale = computeRevealScale(c / Math.max(1, cols), nowMs);
            const isPlayed = x <= playX;
            const topH = Math.max(1.5, pk * topMax * revScale * mScale);
            const botH = Math.max(1.2, pk * botMax * revScale * mScale);
            ctx.fillStyle = isPlayed ? playedGradTop : unplayedTop;
            ctx.fillRect(x, midY - topH, barW, topH);
            ctx.fillStyle = isPlayed ? playedBot : unplayedBot;
            ctx.fillRect(x, midY + 1, barW, botH);

            if (clipped && !compact) {
              ctx.fillStyle = pal.danger;
              ctx.beginPath();
              ctx.arc(x + barW / 2, Math.max(3, midY - topH - 3), 1.8, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // 3. A-B Loop Selection Region
      if (st.loopA !== null && st.loopB !== null && duration > 0 && st.loopB > st.loopA + 0.02) {
        const ax = timeToX(st.loopA, duration, cssW);
        const bx = timeToX(st.loopB, duration, cssW);
        const rx0 = Math.max(0, Math.min(cssW, ax));
        const rx1 = Math.max(0, Math.min(cssW, bx));
        if (rx1 > rx0) {
          ctx.fillStyle = pal.warnAlpha(pal.isDark ? 0.16 : 0.19);
          ctx.fillRect(rx0, 0, rx1 - rx0, plotH);
          ctx.fillStyle = pal.warnAlpha(0.75);
          ctx.fillRect(rx0, 0, rx1 - rx0, 2);
        }
        const drawHandle = (hx, tag) => {
          if (hx < -4 || hx > cssW + 4) return;
          ctx.strokeStyle = pal.warn;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(hx, 0);
          ctx.lineTo(hx, plotH);
          ctx.stroke();
          if (!compact) {
            ctx.fillStyle = pal.warn;
            const bw = 14;
            const bh = 14;
            const tx = Math.max(1, Math.min(cssW - bw - 1, hx - bw / 2));
            if (ctx.roundRect) {
              ctx.beginPath();
              ctx.roundRect(tx, 3, bw, bh, 3);
              ctx.fill();
            } else {
              ctx.fillRect(tx, 3, bw, bh);
            }
            ctx.fillStyle = '#141210';
            ctx.font = '700 9.5px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, tx + bw / 2, 10.5);
          }
        };
        drawHandle(ax, 'A');
        drawHandle(bx, 'B');
      }

      // 4. Pending Annotation Pins (colored per annotation)
      if (Array.isArray(st.annotationPins) && st.annotationPins.length && duration > 0) {
        for (const pin of st.annotationPins) {
          const mx = timeToX(pin.timeSec, duration, cssW);
          if (mx < -4 || mx > cssW + 4) continue;
          const pinColor = pin.color || pal.accent;
          ctx.strokeStyle = hexToRgba(pinColor, 0.72);
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(mx, 5);
          ctx.lineTo(mx, plotH);
          ctx.stroke();
          ctx.fillStyle = pinColor;
          ctx.beginPath();
          ctx.arc(mx, 6, compact ? 3.2 : 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#0c1018';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
      }

      // 5. Playhead Needle
      if (duration > 0) {
        const px = timeToX(curTime, duration, cssW);
        if (px >= -2 && px <= cssW + 2) {
          ctx.strokeStyle = pal.fg;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(px, 0);
          ctx.lineTo(px, plotH);
          ctx.stroke();
          ctx.fillStyle = pal.accent;
          ctx.beginPath();
          ctx.arc(px, 4, compact ? 2.6 : 3.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 6. Hover Crosshair
      if (hoverNormX >= 0 && hoverNormX <= 1) {
        const hx = hoverNormX * cssW;
        ctx.strokeStyle = pal.fgAlpha(0.36);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, 0);
        ctx.lineTo(hx, plotH);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 7. Bottom Time Ruler (Full Audio Mode)
      if (!compact && duration > 0) {
        const span = getViewSpan();
        const visStartSec = viewStart * duration;
        const visDurSec = span * duration;
        const step = chooseRulerStep(visDurSec, cssW);
        const firstTick = Math.ceil(visStartSec / step) * step;
        ctx.strokeStyle = pal.mutedAlpha(pal.isDark ? 0.18 : 0.22);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, plotH + 0.5);
        ctx.lineTo(cssW, plotH + 0.5);
        ctx.stroke();

        ctx.fillStyle = pal.mutedAlpha(0.84);
        ctx.font = `10.5px ${win.getComputedStyle(wrap).fontFamily || 'monospace'}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (let t = firstTick; t <= visStartSec + visDurSec; t += step) {
          const tx = timeToX(t, duration, cssW);
          if (tx < 2 || tx > cssW - 38) continue;
          ctx.beginPath();
          ctx.moveTo(Math.round(tx) + 0.5, plotH);
          ctx.lineTo(Math.round(tx) + 0.5, plotH + 4);
          ctx.stroke();
          ctx.fillText(formatTimecode(t, { showCenti: step < 1 }), tx + 3, plotH + rulerH / 2 + 1);
        }
      }

      ctx.restore();
    }

    function scheduleDraw() {
      if (disposed || rafId) return;
      rafId = (win?.requestAnimationFrame || setTimeout)(() => {
        rafId = 0;
        draw();
      }, 16);
    }

    function tickLoop() {
      if (disposed || !isDeckVisible()) {
        rafId = 0;
        return;
      }
      const st = getState();
      const needsFx = Boolean(revealAnim || collapseAnim || morphAnim);
      if (st.playing || (st.waveformPending && !reducedMotion) || needsFx) {
        skeletonPhase += 0.06;
        draw();
        rafId = (win?.requestAnimationFrame || setTimeout)(tickLoop, 16);
      } else {
        rafId = 0;
      }
    }

    function ensureAnimating() {
      if (disposed || rafId || !isDeckVisible()) return;
      rafId = (win?.requestAnimationFrame || setTimeout)(tickLoop, 16);
    }

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const st = getState();
      const duration = Number(st.duration || 0);
      if (duration <= 0) return;
      e.stopPropagation();
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch {}

      const rect = canvas.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickTime = xToTime(e.clientX, duration);
      dragStartX = e.clientX;
      dragAnchorTime = clickTime;
      dragMoved = false;

      if (st.loopA !== null && st.loopB !== null) {
        const ax = timeToX(st.loopA, duration, rect.width);
        const bx = timeToX(st.loopB, duration, rect.width);
        if (Math.abs(clickX - ax) <= 9) {
          dragMode = 'edgeA';
          return;
        }
        if (Math.abs(clickX - bx) <= 9) {
          dragMode = 'edgeB';
          return;
        }
      }

      if (e.shiftKey) {
        if (st.loopA === null) {
          onSetLoop?.(clickTime, Math.min(duration, clickTime + Math.max(0.5, duration * 0.1)));
        } else if (clickTime < st.loopA) {
          onSetLoop?.(clickTime, st.loopB ?? st.loopA);
        } else {
          onSetLoop?.(st.loopA, clickTime);
        }
        scheduleDraw();
        return;
      }

      dragMode = 'sweep';
    });

    canvas.addEventListener('pointermove', (e) => {
      const st = getState();
      const duration = Number(st.duration || 0);
      const rect = canvas.getBoundingClientRect();
      hoverNormX = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : -1;

      if (duration > 0) {
        const hTime = xToTime(e.clientX, duration);
        if (typeof onHover === 'function') {
          hoverTip.hidden = true;
          onHover(hTime, e.clientX, rect);
        } else {
          hoverTip.hidden = false;
          hoverTip.textContent = formatTimecode(hTime);
          const tipW = hoverTip.offsetWidth || 62;
          const clampedLeft = Math.max(4, Math.min(rect.width - tipW - 4, e.clientX - rect.left - tipW / 2));
          hoverTip.style.left = `${clampedLeft}px`;
        }

        if (!dragMode && st.loopA !== null && st.loopB !== null) {
          const ax = timeToX(st.loopA, duration, rect.width);
          const bx = timeToX(st.loopB, duration, rect.width);
          const lx = e.clientX - rect.left;
          canvas.style.cursor = Math.abs(lx - ax) <= 9 || Math.abs(lx - bx) <= 9 ? 'ew-resize' : 'crosshair';
        }
      }

      if (dragMode && duration > 0) {
        e.stopPropagation();
        const curT = xToTime(e.clientX, duration);
        if (dragMode === 'sweep') {
          if (Math.abs(e.clientX - dragStartX) >= 7) {
            dragMoved = true;
            const a = Math.min(dragAnchorTime, curT);
            const b = Math.max(dragAnchorTime, curT);
            if (b - a >= 0.05) onSetLoop?.(a, b);
          }
        } else if (dragMode === 'edgeA') {
          dragMoved = true;
          const other = st.loopB ?? duration;
          onSetLoop?.(Math.min(curT, other), Math.max(curT, other));
        } else if (dragMode === 'edgeB') {
          dragMoved = true;
          const other = st.loopA ?? 0;
          onSetLoop?.(Math.min(other, curT), Math.max(other, curT));
        }
      }
      scheduleDraw();
    });

    const finishPointer = (e) => {
      if (!dragMode) return;
      const mode = dragMode;
      dragMode = '';
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
      const st = getState();
      const duration = Number(st.duration || 0);
      if (mode === 'sweep' && !dragMoved && duration > 0) {
        onSeek?.(xToTime(e.clientX, duration));
      } else if (dragMoved && st.loopA !== null) {
        onSeek?.(st.loopA);
      }
      scheduleDraw();
    };
    canvas.addEventListener('pointerup', finishPointer);
    canvas.addEventListener('pointercancel', finishPointer);

    canvas.addEventListener('pointerleave', () => {
      hoverNormX = -1;
      hoverTip.hidden = true;
      onLeave?.();
      scheduleDraw();
    });

    canvas.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const st = getState();
      if (st.loopA !== null || st.loopB !== null) {
        onSetLoop?.(null, null);
        scheduleDraw();
      }
    });

    canvas.addEventListener(
      'wheel',
      (e) => {
        const st = getState();
        if (!st.duration || st.duration <= 0) return;
        e.preventDefault();
        e.stopPropagation();

        if ((e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) && zoom > 1.02) {
          const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          viewStart += (delta / 420) * getViewSpan();
          clampViewStart();
          scheduleDraw();
          return;
        }

        const rect = canvas.getBoundingClientRect();
        const anchorRel = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0.5;
        const oldSpan = getViewSpan();
        const anchorNorm = viewStart + anchorRel * oldSpan;
        const factor = e.deltaY < 0 ? 1.24 : 1 / 1.24;
        const nextZoom = Math.max(1, Math.min(32, zoom * factor));
        zoom = nextZoom < 1.04 ? 1 : nextZoom;
        const newSpan = getViewSpan();
        viewStart = anchorNorm - anchorRel * newSpan;
        clampViewStart();
        onZoomChange?.(zoom);
        scheduleDraw();
      },
      { passive: false }
    );

    minimapEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || zoom <= 1.05) return;
      e.stopPropagation();
      e.preventDefault();
      try { minimapEl.setPointerCapture(e.pointerId); } catch {}
      dragMode = 'minimap';
      const rect = minimapEl.getBoundingClientRect();
      const rel = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
      const span = getViewSpan();
      if (rel >= viewStart && rel <= viewStart + span) {
        mmStartOffset = rel - viewStart;
      } else {
        mmStartOffset = span / 2;
        viewStart = rel - mmStartOffset;
        clampViewStart();
        scheduleDraw();
      }
    });
    minimapEl.addEventListener('pointermove', (e) => {
      if (dragMode !== 'minimap') return;
      e.stopPropagation();
      const rect = minimapEl.getBoundingClientRect();
      const rel = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
      viewStart = rel - mmStartOffset;
      clampViewStart();
      scheduleDraw();
    });
    const endMm = (e) => {
      if (dragMode !== 'minimap') return;
      dragMode = '';
      try { minimapEl.releasePointerCapture(e.pointerId); } catch {}
    };
    minimapEl.addEventListener('pointerup', endMm);
    minimapEl.addEventListener('pointercancel', endMm);

    let ro = null;
    if (win?.ResizeObserver) {
      ro = new win.ResizeObserver(() => scheduleDraw());
      ro.observe(wrap);
    }

    let themeMo = null;
    if (win?.MutationObserver) {
      themeMo = new win.MutationObserver(() => scheduleDraw());
      const observeTargets = new Set();
      if (doc.documentElement) observeTargets.add(doc.documentElement);
      const nearestThemed = wrap.closest?.('[data-aw-theme]');
      if (nearestThemed) observeTargets.add(nearestThemed);
      for (const tgt of observeTargets) {
        try {
          themeMo.observe(tgt, { attributes: true, attributeFilter: ['data-aw-theme', 'class', 'style'] });
        } catch {}
      }
    }

    scheduleDraw();

    return {
      redraw: () => scheduleDraw(),
      startAnim: () => ensureAnimating(),
      triggerRevealWave(originNorm = 0.5) {
        if (reducedMotion || disposed) return;
        collapseAnim = null;
        const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
        revealAnim = { startMs: nowMs, durationMs: 650, originNorm: clamp01(originNorm) };
        ensureAnimating();
      },
      triggerCollapseWave(originNorm = 0.5) {
        if (reducedMotion || disposed) return;
        revealAnim = null;
        const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
        collapseAnim = { startMs: nowMs, durationMs: 260, originNorm: clamp01(originNorm) };
        ensureAnimating();
      },
      triggerModeMorph(fromMode, toMode) {
        if (reducedMotion || disposed || fromMode === toMode) return;
        const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
        morphAnim = { startMs: nowMs, durationMs: 380, fromMode, toMode };
        ensureAnimating();
      },
      resetZoom() {
        zoom = 1;
        viewStart = 0;
        onZoomChange?.(1);
        scheduleDraw();
      },
      getZoom: () => zoom,
      destroy() {
        disposed = true;
        if (rafId && win?.cancelAnimationFrame) {
          try { win.cancelAnimationFrame(rafId); } catch {}
        }
        rafId = 0;
        try { ro?.disconnect(); } catch {}
        try { themeMo?.disconnect(); } catch {}
      },
    };
  }

  // ── Unified Media Plugin Preview Controller ────────────────────────────────
  function mountMediaStudio(hostEl, initialData, doc, opts = {}, ownedBlobUrls = []) {
    const win = doc.defaultView || window;
    let curData = initialData || {};
    const isAudio = curData.format === 'audio';
    const isVideo = curData.format === 'video';
    let disposed = false;
    let pollTimer = null;
    let triedBlobFallback = false;
    let mediaEl = null;
    let waveDeck = null;
    let rafUiId = 0;
    let annotFxRafId = 0;

    // Shared playback & interactive state
    let playbackRate = 1;
    let speedIdx = Math.max(0, SPEED_STEPS.indexOf(1));
    let loopEnabled = false;
    let loopA = null;
    let loopB = null;
    let viewMode = 'mirror';
    let timecodeMode = 'clock';
    let liveOffsetSec = 0;
    let waveform = curData.waveform || null;
    let waveformPending = Boolean(isAudio ? curData.waveformPending : curData.videoMeta?.audioCodec && !waveform);
    let waveformEmpty = Boolean(isVideo && curData.videoMeta && !curData.videoMeta.audioCodec);
    let waveformUnavailableMsg = '';
    let spriteData = null;
    let spriteRequested = false;
    let cutInspector = null;
    let detectedCuts = [];
    let explicitSelectedAnnotationId = '';

    // Scrub coalescing, delayed seek/buffer feedback & stalled-stream self-healing state
    const MEDIA_QUALITY_TIERS = Object.freeze({
      fast: Object.freeze({
        id: 'fast',
        label: '极速流畅',
        shortLabel: '极速',
        desc: '2MB 轻量分片、按需悬停抽帧；4K/高码率自动 720p 速览',
      }),
      balanced: Object.freeze({
        id: 'balanced',
        label: '均衡标准',
        shortLabel: '均衡',
        desc: '4MB 智能分片、兼容视频原画直出；转码默认 1080p',
      }),
      high: Object.freeze({
        id: 'high',
        label: '原画高保真',
        shortLabel: '原画',
        desc: '8MB 积极预缓冲、高清预览条；转码最高保留 4K',
      }),
    });
    const normalizeQuality = (q) => {
      const s = String(q || '').trim().toLowerCase();
      return s === 'fast' || s === 'balanced' || s === 'high' ? s : 'balanced';
    };
    let activeQuality = normalizeQuality(curData.quality || opts.mediaPreviewQuality || 'balanced');
    let qualityPopEl = null;
    let qualitySwitching = false;
    let pendingQualityResume = null;
    const stallWatchdogMs = Math.max(350, Number(opts.stallWatchdogMs) || 6000);
    const bufferPillDelayMs = Math.max(40, Number(opts.bufferPillDelayMs) || 280);
    let scrubPreviewSec = null;
    let lastPresentedMediaTime = null, rvfcHandle = 0;
    let scrubbingActive = false;
    let dragSeekTimer = null;
    let pendingDragSeekSec = null;
    let lastSeekTargetSec = null;
    let recoveryAnchorSec = null;
    let seekWatchdogTimer = null;
    let bufferPillDelayTimer = null;
    let playStallCheckTimer = null;
    let lastPlayProgressSec = 0;
    let lastPlayProgressAt = 0;
    let lastPlayBufferedEnd = -1;
    let hadLoadedOnce = false;
    let streamReloadSeq = 0;
    let autoRecoveryAttempts = 0;
    let totalRecoveryCount = 0;
    let recoveryInFlight = false;
    let manualReloadNeeded = false;
    let seekingUiActive = false;
    let streamRecoverToken = 0;
    let crossOriginDegraded = false;

    // Configurable media shortcuts (PotPlayer-style seek + optional keys)
    let mediaShortcutsEnabled = opts.mediaShortcutsEnabled !== false;
    let mediaPlayPauseHotkey = typeof opts.mediaPlayPauseHotkey === 'string' ? opts.mediaPlayPauseHotkey : 'Space';
    let mediaAuxShortcutsEnabled = opts.mediaAuxShortcutsEnabled !== false;
    let mediaSeekBackHotkey = opts.mediaSeekBackHotkey !== undefined ? String(opts.mediaSeekBackHotkey) : 'ArrowLeft';
    let mediaSeekFwdHotkey = opts.mediaSeekFwdHotkey !== undefined ? String(opts.mediaSeekFwdHotkey) : 'ArrowRight';
    let mediaSeekUnit = opts.mediaSeekUnit === 'seconds' ? 'seconds' : 'frames';
    let mediaSeekStepBase = opts.mediaSeekStepBase !== undefined ? Math.max(0, Number(opts.mediaSeekStepBase) || 0) : 5;
    let mediaSeekStepShift = opts.mediaSeekStepShift !== undefined ? Math.max(0, Number(opts.mediaSeekStepShift) || 0) : 1;
    let mediaSeekStepCtrl = opts.mediaSeekStepCtrl !== undefined ? Math.max(0, Number(opts.mediaSeekStepCtrl) || 0) : 30;
    let mediaSeekStepAlt = opts.mediaSeekStepAlt !== undefined ? Math.max(0, Number(opts.mediaSeekStepAlt) || 0) : 150;
    let mediaFrameBackHotkey = opts.mediaFrameBackHotkey !== undefined ? String(opts.mediaFrameBackHotkey) : 'Comma';
    let mediaFrameFwdHotkey = opts.mediaFrameFwdHotkey !== undefined ? String(opts.mediaFrameFwdHotkey) : 'Period';
    let mediaFullscreenHotkey = opts.mediaFullscreenHotkey !== undefined ? String(opts.mediaFullscreenHotkey) : '';
    let mediaSpeedDownHotkey = opts.mediaSpeedDownHotkey !== undefined ? String(opts.mediaSpeedDownHotkey) : '';
    let mediaSpeedUpHotkey = opts.mediaSpeedUpHotkey !== undefined ? String(opts.mediaSpeedUpHotkey) : '';
    let mediaSpeedResetHotkey = opts.mediaSpeedResetHotkey !== undefined ? String(opts.mediaSpeedResetHotkey) : '';

    // Video visual & fullscreen dual-layer state (4-edge dockable toolbar + independent draggable annotation panel + inline note)
    const hasAudioTrack = isVideo ? Boolean(curData.videoMeta?.audioCodec) : true;
    const savedWavePref = readLsPref(win, LS_VIDEO_WAVE_PREF_KEY, '');
    let videoWaveOpen = isVideo ? (hasAudioTrack ? savedWavePref !== 'closed' : false) : false;
    let videoBackdrop = Boolean(curData.videoMeta?.hasAlpha) ? 'checker' : 'dark';
    let videoZoom = 1;
    let videoPanX = 0;
    let videoPanY = 0;
    let videoWheelZoomEnabled = opts.videoWheelZoomEnabled !== false;
    let isFullscreen = false;
    let fullscreenMode = ''; // '' | 'native' | 'window'
    let fsIdleTimer = null;
    let fsIdleHidden = false;
    const normalizeFsEdge = (rawSide, rawMode) => {
      if (VALID_FS_EDGES.has(rawSide)) return rawSide;
      if (rawMode === 'side_strip') return 'right';
      return 'bottom';
    };
    const normalizeFsOffset = (raw) => {
      const n = Number(raw);
      return Number.isFinite(n) ? Math.max(0.08, Math.min(0.92, n)) : 0.5;
    };
    const normalizeFsOpacity = (raw) => {
      const n = Number(raw);
      if (!Number.isFinite(n)) return 0.92;
      const norm = n > 1.5 ? n / 100 : n;
      return Math.round(Math.max(0.35, Math.min(1.0, norm)) * 100) / 100;
    };
    let savedStripPos = null;
    try {
      const rawStripPos = readLsPref(win, LS_FS_STRIP_POS_KEY, '');
      if (rawStripPos) savedStripPos = JSON.parse(rawStripPos);
    } catch {}
    let fsEdge = normalizeFsEdge(
      opts.videoFullscreenStripSide || savedStripPos?.edge || savedStripPos?.side,
      opts.videoFullscreenControlMode
    );
    let fsControlMode = fsEdge === 'left' || fsEdge === 'right' ? 'side_strip' : 'bottom_bar';
    let fsOffset = normalizeFsOffset(
      opts.videoFullscreenStripOffset !== undefined
        ? opts.videoFullscreenStripOffset
        : savedStripPos?.offset !== undefined
        ? savedStripPos.offset
        : savedStripPos?.ratioY
    );
    let fsToolbarCollapsedPref = Boolean(opts.videoFullscreenToolbarCollapsed);
    let fsToolbarCollapsed = fsToolbarCollapsedPref;
    let fsStripPinned = Boolean(opts.videoFullscreenStripPinned);
    let fsToolbarOpacity = normalizeFsOpacity(opts.videoFullscreenStripOpacity);
    let fsToolbarDragging = false;
    let fsDrawingAvoid = false;
    let fsAnnotPanelOpen = false;
    let fsAnnotPanelPos = null; // { x, y } stage-relative coordinates for current viewport
    let fsAnnotPanelPosRatio = null; // { rx, ry } normalized 0..1 position adaptive across screen sizes
    let fsAnnotPanelSize = null; // { w, h } custom resized size in stageEl
    const hydrateFsAnnotPanelLayout = (rawObj) => {
      if (!rawObj || typeof rawObj !== 'object') return;
      const rx = clampUnitRatio(rawObj.rx);
      const ry = clampUnitRatio(rawObj.ry);
      if (rx !== null && ry !== null) {
        fsAnnotPanelPosRatio = { rx, ry };
      }
      const w = Number(rawObj.w);
      const h = Number(rawObj.h);
      if (Number.isFinite(w) && Number.isFinite(h) && w >= 260 && h >= 170) {
        fsAnnotPanelSize = {
          w: Math.max(300, Math.min(760, Math.round(w))),
          h: Math.max(190, Math.min(920, Math.round(h))),
        };
      }
    };
    try {
      const rawPanelSize = readLsPref(win, LS_FS_PANEL_SIZE_KEY, '');
      if (rawPanelSize) hydrateFsAnnotPanelLayout(JSON.parse(rawPanelSize));
    } catch {}
    try {
      const rawPanelPos = readLsPref(win, LS_FS_PANEL_POS_KEY, '');
      if (rawPanelPos) hydrateFsAnnotPanelLayout(JSON.parse(rawPanelPos));
    } catch {}
    if (opts.videoFullscreenAnnotPanelLayout && typeof opts.videoFullscreenAnnotPanelLayout === 'object') {
      hydrateFsAnnotPanelLayout(opts.videoFullscreenAnnotPanelLayout);
    }
    let fsAnnotPanelResizing = false;
    let fsWaveFloatOpen = false;
    let fsInlineOpen = false;
    let fsInlineRef = null; // { annotationId, anchorId, shapeId }
    let fsInlineCustomPos = null; // { x, y } when user manually dragged inline note
    let fsInlinePos = { x: 16, y: 16 };
    let fsPointerOverToolbarOrPanel = false;
    let fsTopbarRevealed = false;
    let fsVertScrubPopEl = null;
    let fsVertScrubOpen = false;
    let fsVertScrubMode = 'attached'; // 'attached' | 'detached'
    let fsVertScrubPos = null; // { x, y } stage-relative coordinates for current viewport when detached
    let fsVertScrubPosRatio = null; // { rx, ry } normalized 0..1 detached position adaptive across screen sizes
    let fsVertScrubWidth = null; // custom width px shared across attached & detached states
    const hydrateFsScrubState = (rawObj) => {
      if (!rawObj || typeof rawObj !== 'object') return;
      if (rawObj.mode === 'detached' || rawObj.mode === 'attached') {
        fsVertScrubMode = rawObj.mode;
      }
      if (fsVertScrubMode === 'detached') {
        const rx = clampUnitRatio(rawObj.rx);
        const ry = clampUnitRatio(rawObj.ry);
        if (rx !== null && ry !== null) {
          fsVertScrubPosRatio = { rx, ry };
        }
      } else {
        fsVertScrubPos = null;
        fsVertScrubPosRatio = null;
      }
      if (rawObj.width !== undefined && rawObj.width !== null) {
        const w = Number(rawObj.width);
        if (Number.isFinite(w) && w >= 220 && w <= 1360) {
          fsVertScrubWidth = Math.round(w);
        }
      }
    };
    try {
      const rawScrubW = Number(readLsPref(win, LS_FS_SCRUB_WIDTH_KEY, ''));
      if (Number.isFinite(rawScrubW) && rawScrubW >= 220 && rawScrubW <= 1360) {
        fsVertScrubWidth = Math.round(rawScrubW);
      }
    } catch {}
    try {
      const rawScrubState = readLsPref(win, LS_FS_SCRUB_STATE_KEY, '');
      if (rawScrubState) hydrateFsScrubState(JSON.parse(rawScrubState));
    } catch {}
    if (opts.videoFullscreenScrubState && typeof opts.videoFullscreenScrubState === 'object') {
      hydrateFsScrubState(opts.videoFullscreenScrubState);
    }
    let fsVertScrubDragging = false;
    let scrubZoom = 1; // PR-style timeline zoom multiplier (>= 1)
    let scrubViewStart = 0; // normalized start of visible timeline window [0, 1 - 1 / scrubZoom]
    let annotPointerDownInEditable = false;
    let annotNoteMirrorEl = null;

    // Unified 2-Layer Annotation Notebook State + Local Persistence
    // AnnotationItem: { id, seq, color, note, status: 'pending'|'sent', sentAt, anchors: AnchorEntry[] }
    let annotations = [];
    let nextAnnotationSeq = 1;
    let selectedAnnotationId = '';
    let selectedShapeRef = null; // { annotationId, anchorId, shapeId }
    let annotMode = false; // Video drawing overlay active (decoupled from panel visibility!)
    let annotDrawerOpen = false; // Normal-window notebook drawer expanded
    let sentHistoryExpanded = false;
    let annotTool = 'rect'; // 'select' | 'rect' | 'ellipse' | 'lasso_curve' | 'arrow'
    let annotColor = ANNOT_COLORS[0];
    let annotDrawing = false;
    let annotDraftShape = null;
    let shapeDragging = null; // { annotationId, anchorId, shapeId, startNorm, origShape, moved }
    let highlightShapeIds = new Set();
    let highlightTimer = null;
    const lassoShimmerMap = new Map(); // shapeId -> startMs
    const recentEnteredCardIds = new Set();
    const recentRestoredCardIds = new Set();
    let annotResizeObs = null;
    let shapeCtxPopEl = null;

    // Unified Annotation Session Undo / Redo History (all non-tool content mutations)
    const MAX_ANNOT_HISTORY = 80;
    let annotUndoStack = []; // Array<{ label: string, state: AnnotHistorySnapshot }>
    let annotRedoStack = []; // Array<{ label: string, state: AnnotHistorySnapshot }>
    let pendingTextEdit = null; // { annotationId, beforeNote, beforeSnapshot, timer }
    let annotHistoryApplying = false;

    // Persistence & Archive State
    let annotPersistTimer = null;
    let annotDirty = false;
    let annotRecoveryNotice = ''; // non-blocking info bar e.g. auto-renamed recovery
    let duplicateCandidates = []; // same-content duplicate copy candidates
    let archiveOpen = false;
    let archiveLoading = false;
    let archiveRecords = [];

    // Bidirectional Animation Guard Tokens (prevents rapid-click race conditions)
    let waveDrawerAnimToken = 0;
    let notebookAnimToken = 0;
    let fsPanelAnimToken = 0;
    let fsInlineAnimToken = 0;
    let sentAnimToken = 0;
    let archiveAnimToken = 0;
    let seekHudTimer = null;

    const gainEngine = createGainEngine(win);
    let volPopOpen = false;
    let volPopEl = null;
    let toolsPopEl = null;
    let sendMenuPopEl = null;
    let ffmpegFallbackPollTimer = null;

    const clearPoll = () => {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (ffmpegFallbackPollTimer) {
        clearTimeout(ffmpegFallbackPollTimer);
        ffmpegFallbackPollTimer = null;
      }
    };

    function isClickMotionActive() {
      if (win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false;
      return Boolean(
        hostEl.closest?.('[data-aw-click-motion="1"]') ||
          doc.documentElement?.getAttribute?.('data-aw-click-motion') === '1'
      );
    }

    function triggerPlayHalo(el, willPlay) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute('data-aw-play-fx');
      try { void el.offsetWidth; } catch {}
      el.setAttribute('data-aw-play-fx', willPlay ? 'play' : 'pause');
      clearTimeout(el.__awPlayFxTimer);
      el.__awPlayFxTimer = setTimeout(() => {
        try { el.removeAttribute('data-aw-play-fx'); } catch {}
      }, 420);
    }

    function triggerLoopSpin(el, isOn) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute('data-aw-loop-fx');
      try { void el.offsetWidth; } catch {}
      el.setAttribute('data-aw-loop-fx', isOn ? 'on' : 'off');
      clearTimeout(el.__awLoopFxTimer);
      el.__awLoopFxTimer = setTimeout(() => {
        try { el.removeAttribute('data-aw-loop-fx'); } catch {}
      }, 460);
    }

    function animateSpeedRoll(btn, prevRate, nextRate) {
      if (!btn) return;
      const nextText = formatRateLabel(nextRate);
      if (!isClickMotionActive() || prevRate === nextRate) {
        btn.innerHTML = `<span class="aw-vspeed-txt">${esc(nextText)}</span>`;
        return;
      }
      const prevText = formatRateLabel(prevRate);
      const dir = nextRate > prevRate ? 'up' : 'down';
      clearTimeout(btn.__awSpeedRollTimer);
      btn.innerHTML = `<span class="aw-vspeed-reel" data-dir="${dir}"><span class="aw-vspeed-old">${esc(prevText)}</span><span class="aw-vspeed-new">${esc(nextText)}</span></span>`;
      btn.__awSpeedRollTimer = setTimeout(() => {
        btn.__awSpeedRollTimer = null;
        if (!btn.isConnected) return;
        btn.innerHTML = `<span class="aw-vspeed-txt">${esc(formatRateLabel(playbackRate))}</span>`;
      }, 310);
    }

    function triggerDirectionalNudge(el, dir) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute('data-aw-nudge');
      try { void el.offsetWidth; } catch {}
      el.setAttribute('data-aw-nudge', dir < 0 ? 'left' : 'right');
      clearTimeout(el.__awNudgeTimer);
      el.__awNudgeTimer = setTimeout(() => {
        try { el.removeAttribute('data-aw-nudge'); } catch {}
      }, 280);
    }

    function triggerVolumeFx(el, mode) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute('data-aw-vol-fx');
      try { void el.offsetWidth; } catch {}
      el.setAttribute('data-aw-vol-fx', mode);
      clearTimeout(el.__awVolFxTimer);
      el.__awVolFxTimer = setTimeout(() => {
        try { el.removeAttribute('data-aw-vol-fx'); } catch {}
      }, 340);
    }

    function triggerFullscreenFx(el, entering) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute('data-aw-fs-fx');
      try { void el.offsetWidth; } catch {}
      el.setAttribute('data-aw-fs-fx', entering ? 'enter' : 'exit');
      clearTimeout(el.__awFsFxTimer);
      el.__awFsFxTimer = setTimeout(() => {
        try { el.removeAttribute('data-aw-fs-fx'); } catch {}
      }, 340);
    }

    function triggerPenFx(el, entering) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute('data-aw-pen-fx');
      try { void el.offsetWidth; } catch {}
      el.setAttribute('data-aw-pen-fx', entering ? 'on' : 'off');
      clearTimeout(el.__awPenFxTimer);
      el.__awPenFxTimer = setTimeout(() => {
        try { el.removeAttribute('data-aw-pen-fx'); } catch {}
      }, 340);
    }

    function showSeekHudPill(label) {
      const hud = hostEl.querySelector('.aw-media-seek-hud');
      if (!hud) return;
      clearTimeout(seekHudTimer);
      hud.textContent = String(label || '');
      hud.hidden = false;
      hud.removeAttribute('data-show');
      try { void hud.offsetWidth; } catch {}
      hud.setAttribute('data-show', '1');
      seekHudTimer = setTimeout(() => {
        seekHudTimer = null;
        if (!hud.isConnected) return;
        hud.removeAttribute('data-show');
        setTimeout(() => {
          if (hud.isConnected && hud.getAttribute('data-show') !== '1') hud.hidden = true;
        }, 180);
      }, 540);
    }

    function closeAnimatedPopover(el) {
      if (!el) return;
      if (!isClickMotionActive() || !el.isConnected) {
        try { el.remove(); } catch {}
        return;
      }
      el.removeAttribute('data-aw-pop-open');
      el.setAttribute('data-aw-closing', '1');
      el.style.pointerEvents = 'none';
      setTimeout(() => {
        try { el.remove(); } catch {}
      }, 160);
    }

    function triggerShortFx(el, attr, val = '1', ms = 340) {
      if (!el || !el.setAttribute || !isClickMotionActive()) return;
      el.removeAttribute(attr);
      try { void el.offsetWidth; } catch {}
      el.setAttribute(attr, String(val));
      const key = `__awFx_${attr}`;
      clearTimeout(el[key]);
      el[key] = setTimeout(() => {
        el[key] = null;
        try { el.removeAttribute(attr); } catch {}
      }, ms);
    }

    function triggerShutterFlash() {
      if (!isClickMotionActive()) return;
      const flashEl = hostEl.querySelector('.aw-video-hud-flash');
      if (!flashEl) return;
      flashEl.removeAttribute('data-flash');
      try { void flashEl.offsetWidth; } catch {}
      flashEl.setAttribute('data-flash', '1');
      setTimeout(() => {
        try { flashEl.removeAttribute('data-flash'); } catch {}
      }, 260);
    }

    function triggerButtonCheckBounce(btn) {
      if (!btn || !isClickMotionActive()) return;
      const ico = btn.querySelector('.aw-icon');
      if (!ico) return;
      if (btn.__awCheckTimer) {
        clearTimeout(btn.__awCheckTimer);
        btn.__awCheckTimer = null;
      }
      if (!btn.__awOrigIconHtml) btn.__awOrigIconHtml = ico.outerHTML;
      btn.setAttribute('data-aw-checked-fx', '1');
      ico.outerHTML = MEDIA_ICONS.check;
      btn.__awCheckTimer = setTimeout(() => {
        btn.__awCheckTimer = null;
        if (!btn.isConnected) return;
        btn.removeAttribute('data-aw-checked-fx');
        const curIco = btn.querySelector('.aw-icon');
        if (curIco && btn.__awOrigIconHtml) {
          curIco.outerHTML = btn.__awOrigIconHtml;
        }
        delete btn.__awOrigIconHtml;
      }, 380);
    }

    function triggerCheckerDiagonalReveal() {
      if (!isClickMotionActive()) return;
      const frame = hostEl.querySelector('.aw-video-frame');
      if (!frame) return;
      frame.querySelector('.aw-video-checker-wipe')?.remove();
      const wipe = mark(doc.createElement('div'));
      wipe.className = 'aw-video-checker-wipe';
      wipe.setAttribute('aria-hidden', 'true');
      wipe.setAttribute('data-to', videoBackdrop);
      frame.appendChild(wipe);
      setTimeout(() => {
        try { wipe.remove(); } catch {}
      }, 440);
    }

    function triggerRefocusReticle() {
      if (!isClickMotionActive()) return;
      const frame = hostEl.querySelector('.aw-video-frame');
      if (!frame) return;
      const ret = frame.querySelector('.aw-video-reticle-fx');
      if (!ret) return;
      ret.removeAttribute('data-active');
      try { void ret.offsetWidth; } catch {}
      ret.setAttribute('data-active', '1');
      setTimeout(() => {
        try { ret.removeAttribute('data-active'); } catch {}
      }, 360);
    }

    function triggerAnnotEnterBorderTrace(entering = true) {
      if (!isClickMotionActive()) return;
      const frame = hostEl.querySelector('.aw-video-frame');
      if (!frame) return;
      frame.removeAttribute('data-aw-annot-enter');
      try { void frame.offsetWidth; } catch {}
      frame.setAttribute('data-aw-annot-enter', entering ? '1' : 'exit');
      clearTimeout(frame.__awAnnotTraceTimer);
      frame.__awAnnotTraceTimer = setTimeout(() => {
        try { frame.removeAttribute('data-aw-annot-enter'); } catch {}
      }, 380);
    }

    // ── Annotation Persistence Helpers (Zero Base64 Bloat · Zero Data Loss) ──
    function serializeAnnotationsForStorage(list) {
      return (Array.isArray(list) ? list : []).map((ann) => ({
        id: ann.id,
        seq: ann.seq,
        color: ann.color,
        note: String(ann.note || ''),
        status: ann.status === 'sent' ? 'sent' : 'pending',
        sentAt: ann.status === 'sent' ? Number(ann.sentAt || 0) : 0,
        anchors: (ann.anchors || []).map((anc) => {
          const out = {
            id: anc.id,
            timeSec: Number(anc.timeSec || 0),
          };
          if (anc.frameNo !== undefined && anc.frameNo !== null) out.frameNo = anc.frameNo;
          if (anc.loopEndSec !== undefined && anc.loopEndSec !== null) out.loopEndSec = anc.loopEndSec;
          if (anc.width) out.width = anc.width;
          if (anc.height) out.height = anc.height;
          if (Array.isArray(anc.shapes)) {
            out.shapes = anc.shapes.map((sh) => cloneShapeData(sh));
          }
          return out;
        }),
      }));
    }

    function persistAnnotationsNow({ useBeacon = false } = {}) {
      if (annotPersistTimer) {
        clearTimeout(annotPersistTimer);
        annotPersistTimer = null;
      }
      if (!curData?.path) return;
      annotDirty = false;
      const payload = {
        path: curData.path,
        mediaKind: isAudio ? 'audio' : 'video',
        annotations: serializeAnnotationsForStorage(annotations),
        nextSeq: nextAnnotationSeq,
      };
      if (useBeacon && opts.saveAnnotationsBeaconUrl && win?.navigator?.sendBeacon) {
        try {
          const blob = new (win.Blob || Blob)([JSON.stringify(payload)], { type: 'application/json' });
          if (win.navigator.sendBeacon(opts.saveAnnotationsBeaconUrl, blob)) return;
        } catch {}
      }
      if (typeof opts.onSaveAnnotations === 'function') {
        try {
          const p = opts.onSaveAnnotations(payload);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
      }
    }

    function schedulePersistAnnotations({ immediate = false } = {}) {
      if (!curData?.path || typeof opts.onSaveAnnotations !== 'function') return;
      annotDirty = true;
      if (immediate) {
        persistAnnotationsNow();
        return;
      }
      if (annotPersistTimer) clearTimeout(annotPersistTimer);
      annotPersistTimer = setTimeout(() => {
        annotPersistTimer = null;
        if (!disposed) persistAnnotationsNow();
      }, 240);
    }

    function hydrateRecordIntoMemory(record, { merge = false } = {}) {
      if (!record || !Array.isArray(record.annotations) || !record.annotations.length) return 0;
      const incoming = record.annotations.map((ann) => ({
        id: ann.id || makeUid('ann'),
        seq: Number(ann.seq || 1),
        color: ann.color || ANNOT_COLORS[0],
        note: String(ann.note || ''),
        status: ann.status === 'sent' ? 'sent' : 'pending',
        sentAt: Number(ann.sentAt || 0),
        anchors: Array.isArray(ann.anchors)
          ? ann.anchors.map((anc) => ({
              id: anc.id || makeUid('anc'),
              timeSec: Number(anc.timeSec || 0),
              frameNo: anc.frameNo,
              loopEndSec: anc.loopEndSec ?? null,
              width: anc.width || 0,
              height: anc.height || 0,
              snapshotDataUrl: '',
              shapes: Array.isArray(anc.shapes) ? anc.shapes.map((s) => cloneShapeData(s)) : [],
            }))
          : [],
      }));
      if (merge && annotations.length > 0) {
        const existingIds = new Set(annotations.map((a) => a.id));
        let maxSeq = annotations.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0);
        for (const item of incoming) {
          if (existingIds.has(item.id)) continue;
          if (annotations.some((a) => a.seq === item.seq)) {
            item.seq = ++maxSeq;
          } else {
            maxSeq = Math.max(maxSeq, item.seq);
          }
          annotations.push(item);
        }
        nextAnnotationSeq = Math.max(nextAnnotationSeq, maxSeq + 1, Number(record.nextSeq || 1));
      } else {
        annotations = incoming;
        const maxSeq = annotations.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0);
        nextAnnotationSeq = Math.max(maxSeq + 1, Number(record.nextSeq || 1));
      }
      if (!selectedAnnotationId) {
        selectedAnnotationId = getPendingAnnotations()[0]?.id || '';
      }
      return incoming.filter((a) => a.status !== 'sent').length;
    }

    async function hydrateAnnotationsFromStore() {
      if (disposed || !curData?.path || typeof opts.onLoadAnnotations !== 'function') return;
      try {
        const res = await opts.onLoadAnnotations(curData.path, isAudio ? 'audio' : 'video');
        if (disposed || !res || !res.ok) return;
        if (res.record && Array.isArray(res.record.annotations) && res.record.annotations.length) {
          const hadLocal = annotations.length > 0;
          const restoredPending = hydrateRecordIntoMemory(res.record, { merge: hadLocal });
          if (res.matchType === 'renamed_auto' && res.migratedFrom?.fileName) {
            const cntLabel = restoredPending > 0 ? `${restoredPending} 条待发批注` : `${res.record.annotations.length} 条批注记录`;
            annotRecoveryNotice = `检测到文件已改名（原 ${res.migratedFrom.fileName}），已自动迁移恢复 ${cntLabel}`;
            opts.onNotify?.(annotRecoveryNotice);
          }
          renderRecoveryBanner();
          renderAnnotationNotebook();
          syncAllAnnotationViews();
          syncFsToolbarUi();
        } else if (res.matchType === 'duplicate_prompt' && Array.isArray(res.duplicateCandidates) && res.duplicateCandidates.length) {
          duplicateCandidates = res.duplicateCandidates;
          renderRecoveryBanner();
        }
      } catch {}
    }

    async function loadArchiveRecords() {
      if (disposed || typeof opts.onListAnnotations !== 'function') return;
      archiveLoading = true;
      renderArchiveDrawer();
      try {
        const res = await opts.onListAnnotations();
        if (disposed) return;
        const curCanon = String(curData?.path || '').replace(/\\/g, '/').toLowerCase();
        archiveRecords = Array.isArray(res?.records)
          ? res.records.filter((r) => String(r.filePath || '').replace(/\\/g, '/').toLowerCase() !== curCanon)
          : [];
      } catch {
        archiveRecords = [];
      } finally {
        archiveLoading = false;
        if (!disposed) renderArchiveDrawer();
      }
    }

    async function captureFrameViaVideoElementAtTime(timeSec) {
      if (!isVideo || !mediaEl) return '';
      const srcUrl = mediaEl.currentSrc || mediaEl.src || curData?.streamUrl || curData?.relStreamUrl || '';
      if (!srcUrl) return '';
      const target = Math.max(0, Number(timeSec || 0));
      // If current mediaEl is already right on this frame, grab directly
      if (Math.abs(getEffectiveTime() - target) <= FRAME_MATCH_TOL_SEC && mediaEl.videoWidth > 0) {
        return captureCanvasFallbackPng();
      }
      return new Promise((resolve) => {
        const v = doc.createElement('video');
        v.muted = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.crossOrigin = 'anonymous';
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            v.pause();
            v.removeAttribute('src');
            v.load();
          } catch {}
          resolve(val || '');
        };
        const timer = setTimeout(() => done(''), 2200);
        v.addEventListener('error', () => done(''), { once: true });
        v.addEventListener(
          'loadedmetadata',
          () => {
            const dur = Number(v.duration || 0);
            const clamped = dur > 0 ? Math.min(Math.max(0, dur - 0.02), target) : target;
            try {
              v.currentTime = clamped;
            } catch {
              done('');
            }
          },
          { once: true }
        );
        v.addEventListener(
          'seeked',
          () => {
            try {
              if (!v.videoWidth || !v.videoHeight) return done('');
              const c = doc.createElement('canvas');
              c.width = v.videoWidth;
              c.height = v.videoHeight;
              const ctx = c.getContext('2d');
              if (!ctx) return done('');
              ctx.drawImage(v, 0, 0, c.width, c.height);
              done(c.toDataURL('image/png'));
            } catch {
              done('');
            }
          },
          { once: true }
        );
        v.src = srcUrl;
      });
    }

    const getRelDisplayPath = () => {
      const p = curData?.path || '';
      if (typeof opts.getDisplayPath === 'function') {
        const rel = opts.getDisplayPath(p);
        if (rel) return rel;
      }
      return curData?.title || p;
    };

    const isLiveStream = () =>
      curData?.strategy === 'transcode_live' || curData?.strategy === 'transcode_audio_live';

    const getTotalDuration = () => {
      const metaDur = Number(
        (isAudio ? curData?.audioMeta?.duration : curData?.videoMeta?.duration) ||
          curData?.durationSec ||
          waveform?.duration ||
          0
      );
      if (isLiveStream()) return metaDur;
      const elDur = Number(mediaEl?.duration || 0);
      if (Number.isFinite(elDur) && elDur > 0) return elDur;
      return metaDur;
    };

    const getEffectiveTime = () => {
      const total = getTotalDuration();
      if (scrubPreviewSec !== null && Number.isFinite(scrubPreviewSec)) {
        return total > 0 ? Math.max(0, Math.min(total, scrubPreviewSec)) : Math.max(0, scrubPreviewSec);
      }
      const raw = Number(mediaEl?.currentTime || 0);
      let safeRaw = Number.isFinite(raw) ? raw : 0;
      if (isVideo && mediaEl?.paused && lastPresentedMediaTime !== null && Math.abs(lastPresentedMediaTime - safeRaw) <= 1.5 / getFps()) safeRaw = lastPresentedMediaTime;
      const val = isLiveStream() ? liveOffsetSec + safeRaw : safeRaw;
      return total > 0 ? Math.max(0, Math.min(total, val)) : Math.max(0, val);
    };

    const getFps = () => Number(curData?.videoMeta?.fps || curData?.fps || 0) || 30;

    function getPendingAnnotations() {
      return annotations.filter((a) => a.status !== 'sent');
    }

    function getSentAnnotations() {
      return annotations.filter((a) => a.status === 'sent');
    }

    function getAllPendingPins() {
      const pins = [];
      for (const ann of getPendingAnnotations()) {
        for (const anc of ann.anchors || []) {
          pins.push({
            annotationId: ann.id,
            anchorId: anc.id,
            seq: ann.seq,
            color: ann.color,
            note: ann.note || '',
            timeSec: Number(anc.timeSec || 0),
            frameNo: anc.frameNo,
            shapeCount: Array.isArray(anc.shapes) ? anc.shapes.length : 0,
          });
        }
      }
      return pins;
    }

    function getCurrentFrameShapeEntries() {
      if (!isVideo) return [];
      const curTime = getEffectiveTime();
      const badgeMap = computeAnnotationShapeBadges(annotations);
      const out = [];
      for (const ann of getPendingAnnotations()) {
        for (const anc of ann.anchors || []) {
          if (Math.abs(Number(anc.timeSec || 0) - curTime) <= FRAME_MATCH_TOL_SEC) {
            for (const sh of anc.shapes || []) {
              const bInfo = badgeMap.get(sh.id) || { label: `[${ann.seq}-A]` };
              out.push({
                annotation: ann,
                anchor: anc,
                shape: sh,
                badgeLabel: bInfo.label,
              });
            }
          }
        }
      }
      return out;
    }

    function findSelectedShapeContext() {
      if (!selectedShapeRef) return null;
      const ann = annotations.find((a) => a.id === selectedShapeRef.annotationId && a.status !== 'sent');
      if (!ann) return null;
      const anc = (ann.anchors || []).find((x) => x.id === selectedShapeRef.anchorId);
      if (!anc) return null;
      const idx = (anc.shapes || []).findIndex((s) => s.id === selectedShapeRef.shapeId);
      if (idx === -1) return null;
      return { ann, anc, shape: anc.shapes[idx], shapeIdx: idx };
    }

    function buildSpecChips(d) {
      const chips = [];
      if (isAudio) {
        const am = d?.audioMeta || {};
        const sr = am.sampleRateText || (waveform?.sampleRate ? `${(waveform.sampleRate / 1000).toFixed(1)} kHz` : '');
        if (sr) chips.push(sr);
        const bits = am.bitsPerSample || waveform?.bitsPerSample || 0;
        if (bits) chips.push(`${bits}-bit`);
        const ch = am.channelLabel || (waveform?.channels === 1 ? '单声道' : waveform?.channels === 2 ? '立体声' : '');
        if (ch) chips.push(ch);
        const pkDb = typeof waveform?.peakDb === 'number' ? waveform.peakDb : am.peakDb;
        if (typeof pkDb === 'number' && pkDb > -90) chips.push(`峰值 ${pkDb.toFixed(1)} dB`);
        const silCount = Array.isArray(waveform?.silenceRanges) ? waveform.silenceRanges.length : 0;
        if (silCount > 0) chips.push(`气口静音 ${silCount} 处`);
        const clipCount = Array.isArray(waveform?.clipBuckets) ? waveform.clipBuckets.length : 0;
        if (clipCount > 0) chips.push(`过载预警 ${clipCount}`);
      } else {
        const vm = d?.videoMeta || {};
        const w = vm.width || d?.width;
        const h = vm.height || d?.height;
        if (w && h) chips.push(`${w}×${h}`);
        if (vm.fps || d?.fps) chips.push(`${vm.fps || d.fps} fps`);
        if (vm.videoCodec || d?.videoCodec) chips.push(String(vm.videoCodec || d.videoCodec).toUpperCase());
        if (vm.audioCodec || d?.audioCodec) chips.push(String(vm.audioCodec || d.audioCodec).toUpperCase());
        if (vm.hasAlpha || d?.hasAlpha) chips.push('Alpha 透明');
        if (vm.sizeText) chips.push(vm.sizeText);
      }
      return chips;
    }

    async function copyPngDataUrlToClipboard(dataUrl) {
      if (!dataUrl || !win?.navigator?.clipboard?.write || typeof win.ClipboardItem !== 'function') return false;
      try {
        const blob = dataUrlToBlob(win, dataUrl);
        if (!blob) return false;
        await win.navigator.clipboard.write([new win.ClipboardItem({ 'image/png': blob })]);
        return true;
      } catch {
        return false;
      }
    }

    function captureCanvasFallbackPng() {
      if (!mediaEl || !isVideo || !mediaEl.videoWidth || !mediaEl.videoHeight) return '';
      try {
        const c = doc.createElement('canvas');
        c.width = mediaEl.videoWidth;
        c.height = mediaEl.videoHeight;
        const ctx = c.getContext('2d');
        if (!ctx) return '';
        ctx.drawImage(mediaEl, 0, 0, c.width, c.height);
        return c.toDataURL('image/png');
      } catch {
        return '';
      }
    }

    function captureSnapshotForCurrentFrame() {
      const dataUrl = captureCanvasFallbackPng();
      const w = Number(mediaEl?.videoWidth || curData?.videoMeta?.width || curData?.width || 640) || 640;
      const h = Number(mediaEl?.videoHeight || curData?.videoMeta?.height || curData?.height || 360) || 360;
      return { dataUrl, width: w, height: h };
    }

    // ── Annotation Session Undo / Redo History Engine ────────────────────────
    function cloneAnnotationsForHistory(list) {
      return (Array.isArray(list) ? list : []).map((ann) => ({
        id: ann.id,
        seq: Number(ann.seq || 1),
        color: ann.color || ANNOT_COLORS[0],
        note: String(ann.note || ''),
        status: ann.status === 'sent' ? 'sent' : 'pending',
        sentAt: Number(ann.sentAt || 0),
        anchors: Array.isArray(ann.anchors)
          ? ann.anchors.map((anc) => ({
              id: anc.id,
              timeSec: Number(anc.timeSec || 0),
              frameNo: anc.frameNo,
              loopEndSec: anc.loopEndSec ?? null,
              width: anc.width || 0,
              height: anc.height || 0,
              snapshotDataUrl: anc.snapshotDataUrl || '',
              shapes: Array.isArray(anc.shapes) ? anc.shapes.map((s) => cloneShapeData(s)) : [],
            }))
          : [],
      }));
    }

    function captureAnnotationHistoryState() {
      return {
        annotations: cloneAnnotationsForHistory(annotations),
        nextAnnotationSeq,
        selectedAnnotationId: String(selectedAnnotationId || ''),
        selectedShapeRef: selectedShapeRef ? { ...selectedShapeRef } : null,
        sentHistoryExpanded: Boolean(sentHistoryExpanded),
      };
    }

    function hasPendingTextDiff() {
      if (!pendingTextEdit) return false;
      const cur = annotations.find((a) => a.id === pendingTextEdit.annotationId);
      if (!cur) return false;
      return String(cur.note || '') !== String(pendingTextEdit.beforeNote || '');
    }

    function canUndoAnnotation() {
      return annotUndoStack.length > 0 || hasPendingTextDiff();
    }

    function canRedoAnnotation() {
      return annotRedoStack.length > 0;
    }

    function syncAnnotHistoryButtonsUi() {
      const canUndo = canUndoAnnotation();
      const canRedo = canRedoAnnotation();
      const undoLabel = hasPendingTextDiff()
        ? '编辑批注文字'
        : annotUndoStack[annotUndoStack.length - 1]?.label || '';
      const redoLabel = annotRedoStack[annotRedoStack.length - 1]?.label || '';
      const undoTitle = canUndo ? `撤销：${undoLabel} (Ctrl+Z)` : '暂无可撤销的批注操作 (Ctrl+Z)';
      const redoTitle = canRedo ? `重做：${redoLabel} (Ctrl+Shift+Z / Ctrl+Y)` : '暂无可重做的批注操作 (Ctrl+Shift+Z / Ctrl+Y)';
      hostEl.querySelectorAll('[data-aw-annot-act="undo"]').forEach((btn) => {
        btn.disabled = !canUndo;
        btn.title = undoTitle;
      });
      hostEl.querySelectorAll('[data-aw-annot-act="redo"]').forEach((btn) => {
        btn.disabled = !canRedo;
        btn.title = redoTitle;
      });
    }

    function pushAnnotationHistorySnapshot(label, beforeSnapshot) {
      if (annotHistoryApplying || !beforeSnapshot) return;
      annotUndoStack.push({
        label: String(label || '批注操作'),
        state: beforeSnapshot,
      });
      if (annotUndoStack.length > MAX_ANNOT_HISTORY) {
        annotUndoStack.shift();
      }
      annotRedoStack = [];
      syncAnnotHistoryButtonsUi();
    }

    function flushPendingTextEdit({ silent = false } = {}) {
      if (!pendingTextEdit) return false;
      const entry = pendingTextEdit;
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      pendingTextEdit = null;
      const cur = annotations.find((a) => a.id === entry.annotationId);
      const changed = Boolean(cur && String(cur.note || '') !== String(entry.beforeNote || ''));
      if (changed && !annotHistoryApplying) {
        annotUndoStack.push({
          label: '编辑批注文字',
          state: entry.beforeSnapshot,
        });
        if (annotUndoStack.length > MAX_ANNOT_HISTORY) {
          annotUndoStack.shift();
        }
        annotRedoStack = [];
      }
      if (!silent) syncAnnotHistoryButtonsUi();
      return changed;
    }

    function recordNoteTextChange(ann, nextNote, { composing = false } = {}) {
      if (!ann) return;
      const prevNote = String(ann.note || '');
      const normalized = String(nextNote ?? '');
      if (prevNote === normalized) return;
      if (pendingTextEdit && pendingTextEdit.annotationId !== ann.id) {
        flushPendingTextEdit({ silent: true });
      }
      if (!pendingTextEdit && !annotHistoryApplying) {
        pendingTextEdit = {
          annotationId: ann.id,
          beforeNote: prevNote,
          beforeSnapshot: captureAnnotationHistoryState(),
          timer: null,
        };
      }
      ann.note = normalized;
      if (!annotHistoryApplying) {
        annotRedoStack = [];
      }
      if (pendingTextEdit) {
        if (pendingTextEdit.timer) {
          clearTimeout(pendingTextEdit.timer);
          pendingTextEdit.timer = null;
        }
        if (!composing) {
          pendingTextEdit.timer = setTimeout(() => {
            if (!disposed) flushPendingTextEdit();
          }, 650);
        }
      }
      syncAnnotHistoryButtonsUi();
    }

    function applyAnnotationHistoryState(snap, { preserveFocusAnnId = '', fromInline = false } = {}) {
      if (!snap) return;
      const prevIds = new Set(annotations.map((a) => a.id));
      annotHistoryApplying = true;
      try {
        annotations = cloneAnnotationsForHistory(snap.annotations);
        nextAnnotationSeq = Math.max(1, Number(snap.nextAnnotationSeq || 1));
        selectedAnnotationId = String(snap.selectedAnnotationId || '');
        selectedShapeRef = snap.selectedShapeRef ? { ...snap.selectedShapeRef } : null;
        sentHistoryExpanded = Boolean(snap.sentHistoryExpanded);

        // Ensure selectedAnnotationId & selectedShapeRef remain valid
        if (selectedAnnotationId && !annotations.some((a) => a.id === selectedAnnotationId && a.status !== 'sent')) {
          selectedAnnotationId = getPendingAnnotations()[0]?.id || '';
        }
        if (selectedShapeRef) {
          const sAnn = annotations.find((a) => a.id === selectedShapeRef.annotationId && a.status !== 'sent');
          const sAnc = sAnn?.anchors?.find((x) => x.id === selectedShapeRef.anchorId);
          if (!sAnc?.shapes?.some((s) => s.id === selectedShapeRef.shapeId)) {
            selectedShapeRef = null;
          }
        }

        if (isClickMotionActive()) {
          for (const a of getPendingAnnotations()) {
            if (!prevIds.has(a.id)) {
              recentRestoredCardIds.add(a.id);
              setTimeout(() => recentRestoredCardIds.delete(a.id), 480);
            }
          }
        }

        if (fsInlineOpen && fsInlineRef) {
          const inlineAnn = annotations.find((a) => a.id === fsInlineRef.annotationId && a.status !== 'sent');
          if (!inlineAnn) {
            closeFsInlineNote({ immediate: true });
          } else {
            const inlineInp = hostEl.querySelector('.aw-fs-inline-input');
            if (inlineInp && inlineInp.value !== inlineAnn.note) {
              inlineInp.value = inlineAnn.note;
              syncAnnotTextareaHeight(inlineInp);
            }
          }
        }

        renderAnnotationNotebook();
        syncAllAnnotationViews();
        schedulePersistAnnotations({ immediate: true });

        if (fromInline && fsInlineOpen) {
          const inlineInp = hostEl.querySelector('.aw-fs-inline-input');
          if (inlineInp) {
            try {
              inlineInp.focus();
              const len = inlineInp.value.length;
              inlineInp.setSelectionRange(len, len);
            } catch {}
          }
        } else if (preserveFocusAnnId) {
          const inp = hostEl.querySelector(`.aw-annot-card[data-ann-id="${preserveFocusAnnId}"] .aw-annot-card-note`);
          if (inp) {
            try {
              inp.focus();
              const len = inp.value.length;
              inp.setSelectionRange(len, len);
            } catch {}
          }
        }
      } finally {
        annotHistoryApplying = false;
      }
      syncAnnotHistoryButtonsUi();
    }

    function detectFocusedNoteContext() {
      const ae = doc?.activeElement;
      if (!ae || !hostEl.contains(ae)) return { preserveFocusAnnId: '', fromInline: false };
      if (ae.classList?.contains?.('aw-fs-inline-input') && fsInlineRef?.annotationId) {
        return { preserveFocusAnnId: fsInlineRef.annotationId, fromInline: true };
      }
      if (ae.classList?.contains?.('aw-annot-card-note')) {
        return { preserveFocusAnnId: ae.getAttribute('data-aw-ann-note') || '', fromInline: false };
      }
      return { preserveFocusAnnId: '', fromInline: false };
    }

    function undoAnnotationAction({ fromKeyboard = false } = {}) {
      flushPendingTextEdit({ silent: true });
      if (!annotUndoStack.length) {
        syncAnnotHistoryButtonsUi();
        return false;
      }
      const focusCtx = detectFocusedNoteContext();
      const entry = annotUndoStack.pop();
      annotRedoStack.push({
        label: entry.label,
        state: captureAnnotationHistoryState(),
      });
      if (annotRedoStack.length > MAX_ANNOT_HISTORY) {
        annotRedoStack.shift();
      }
      applyAnnotationHistoryState(entry.state, focusCtx);
      if (fromKeyboard) {
        const visibleBtn = Array.from(hostEl.querySelectorAll('[data-aw-annot-act="undo"]')).find(
          (b) => !b.hidden && b.offsetParent !== null
        );
        if (visibleBtn) triggerShortFx(visibleBtn, 'data-aw-undo-fx', '1', 280);
      }
      return true;
    }

    function redoAnnotationAction({ fromKeyboard = false } = {}) {
      flushPendingTextEdit({ silent: true });
      if (!annotRedoStack.length) {
        syncAnnotHistoryButtonsUi();
        return false;
      }
      const focusCtx = detectFocusedNoteContext();
      const entry = annotRedoStack.pop();
      annotUndoStack.push({
        label: entry.label,
        state: captureAnnotationHistoryState(),
      });
      if (annotUndoStack.length > MAX_ANNOT_HISTORY) {
        annotUndoStack.shift();
      }
      applyAnnotationHistoryState(entry.state, focusCtx);
      if (fromKeyboard) {
        const visibleBtn = Array.from(hostEl.querySelectorAll('[data-aw-annot-act="redo"]')).find(
          (b) => !b.hidden && b.offsetParent !== null
        );
        if (visibleBtn) triggerShortFx(visibleBtn, 'data-aw-redo-fx', '1', 280);
      }
      return true;
    }

    // ── Annotation Model Operations ──────────────────────────────────────────
    function createNewAnnotation({ note = '', attachCurrentTime = true, focusInput = false, colorOverride = '', recordHistory = true } = {}) {
      if (recordHistory) flushPendingTextEdit({ silent: true });
      const beforeSnapshot = recordHistory ? captureAnnotationHistoryState() : null;
      const seq = nextAnnotationSeq++;
      const color = colorOverride || ANNOT_COLORS[(seq - 1) % ANNOT_COLORS.length];
      const curTime = Math.round(getEffectiveTime() * 1000) / 1000;
      const anchors = [];
      if (attachCurrentTime) {
        if (isVideo) {
          const { frameNo } = formatSmpteFrame(curTime, getFps());
          const snap = captureSnapshotForCurrentFrame();
          anchors.push({
            id: makeUid('anc'),
            timeSec: curTime,
            frameNo,
            snapshotDataUrl: snap.dataUrl,
            width: snap.width,
            height: snap.height,
            shapes: [],
          });
        } else {
          const hasAb = loopA !== null && loopB !== null && loopB > loopA + 0.05;
          anchors.push({
            id: makeUid('anc'),
            timeSec: hasAb ? Math.round(loopA * 1000) / 1000 : curTime,
            loopEndSec: hasAb ? Math.round(loopB * 1000) / 1000 : null,
          });
        }
      }
      const item = {
        id: makeUid('ann'),
        seq,
        color,
        note: String(note || ''),
        status: 'pending',
        sentAt: 0,
        anchors,
      };
      annotations.push(item);
      selectedAnnotationId = item.id;
      annotColor = item.color;
      if (isClickMotionActive()) {
        recentEnteredCardIds.add(item.id);
        setTimeout(() => recentEnteredCardIds.delete(item.id), 450);
      }
      if (!isFullscreen) {
        annotDrawerOpen = true;
      }
      if (beforeSnapshot) pushAnnotationHistorySnapshot('新建批注', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      if (focusInput && (!isFullscreen || fsAnnotPanelOpen)) {
        requestAnimationFrame(() => {
          const inp = hostEl.querySelector(`.aw-annot-card[data-ann-id="${item.id}"] .aw-annot-card-note`);
          inp?.focus?.();
        });
      }
      return item;
    }

    function ensureActivePendingAnnotation({ recordHistory = false } = {}) {
      let active = annotations.find((a) => a.id === selectedAnnotationId && a.status !== 'sent');
      if (!active) {
        active = getPendingAnnotations()[0] || null;
      }
      if (!active) {
        active = createNewAnnotation({ attachCurrentTime: false, focusInput: false, recordHistory });
      } else {
        selectedAnnotationId = active.id;
      }
      return active;
    }

    function ensureAnchorForTime(ann, timeSec) {
      const t = Math.round(Number(timeSec || 0) * 1000) / 1000;
      let anc = (ann.anchors || []).find((a) => Math.abs(Number(a.timeSec || 0) - t) <= FRAME_MATCH_TOL_SEC);
      if (anc) {
        if (isVideo && !anc.snapshotDataUrl) {
          const snap = captureSnapshotForCurrentFrame();
          anc.snapshotDataUrl = snap.dataUrl;
          anc.width = snap.width;
          anc.height = snap.height;
        }
        return anc;
      }
      if (isVideo) {
        const { frameNo } = formatSmpteFrame(t, getFps());
        const snap = captureSnapshotForCurrentFrame();
        anc = {
          id: makeUid('anc'),
          timeSec: t,
          frameNo,
          snapshotDataUrl: snap.dataUrl,
          width: snap.width,
          height: snap.height,
          shapes: [],
        };
      } else {
        const hasAb = loopA !== null && loopB !== null && loopB > loopA + 0.05;
        anc = {
          id: makeUid('anc'),
          timeSec: hasAb ? Math.round(loopA * 1000) / 1000 : t,
          loopEndSec: hasAb ? Math.round(loopB * 1000) / 1000 : null,
        };
      }
      ann.anchors.push(anc);
      ann.anchors.sort((a, b) => Number(a.timeSec || 0) - Number(b.timeSec || 0));
      return anc;
    }

    function addShapeToActiveAnnotation(rawShape, { targetAnnotationId = '', timeSecOverride = null } = {}) {
      if (!isVideo || !rawShape) return null;
      flushPendingTextEdit({ silent: true });
      const beforeSnapshot = captureAnnotationHistoryState();
      let ann = targetAnnotationId
        ? annotations.find((a) => a.id === targetAnnotationId && a.status !== 'sent')
        : null;
      const t = timeSecOverride !== null && timeSecOverride !== undefined ? timeSecOverride : getEffectiveTime();
      if (!ann) {
        ann = ensureActivePendingAnnotation({ recordHistory: false });
        const userExplicitlyPicked = Boolean(explicitSelectedAnnotationId && explicitSelectedAnnotationId === ann.id);
        const hasContent =
          (ann.anchors || []).some((a) => Array.isArray(a.shapes) && a.shapes.length > 0) ||
          Boolean(String(ann.note || '').trim());
        if (!userExplicitlyPicked && hasContent && (ann.anchors || []).length > 0) {
          const nearExisting = ann.anchors.some((a) => {
            const dt = Math.abs(Number(a.timeSec || 0) - t);
            if (dt > 2.0) return false;
            const lo = Math.min(Number(a.timeSec || 0), t) + 0.05;
            const hi = Math.max(Number(a.timeSec || 0), t) - 0.05;
            return !detectedCuts.some((c) => c.timeSec > lo && c.timeSec < hi);
          });
          if (!nearExisting) {
            ann = createNewAnnotation({ attachCurrentTime: false, focusInput: false, recordHistory: false });
          }
        }
      }
      explicitSelectedAnnotationId = '';
      const anc = ensureAnchorForTime(ann, t);
      const shape = {
        ...cloneShapeData(rawShape),
        id: rawShape.id || makeUid('sh'),
        color: rawShape.color || annotColor || ann.color || ANNOT_COLORS[0],
      };
      if (shape.type === 'lasso_curve' && Array.isArray(shape.points) && !shape.segments) {
        const simplified = simplifyPolylineRdp(shape.points, 0.0065);
        shape.points = simplified;
        shape.segments = catmullRomToClosedCubicSegments(simplified, 0.5);
      }
      anc.shapes.push(shape);
      selectedAnnotationId = ann.id;
      selectedShapeRef = { annotationId: ann.id, anchorId: anc.id, shapeId: shape.id };

      if (shape.type === 'lasso_curve' && isClickMotionActive()) {
        const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
        lassoShimmerMap.set(shape.id, nowMs);
        startAnnotFxLoop();
      }

      pushAnnotationHistorySnapshot('圈选批注', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      return { annotation: ann, anchor: anc, shape };
    }

    function deleteShapeByRef(ref) {
      if (!ref) return false;
      flushPendingTextEdit({ silent: true });
      const ann = annotations.find((a) => a.id === ref.annotationId && a.status !== 'sent');
      if (!ann) return false;
      const ancIdx = (ann.anchors || []).findIndex((x) => x.id === ref.anchorId);
      if (ancIdx === -1) return false;
      const anc = ann.anchors[ancIdx];
      const shIdx = (anc.shapes || []).findIndex((s) => s.id === ref.shapeId);
      if (shIdx === -1) return false;
      const beforeSnapshot = captureAnnotationHistoryState();
      anc.shapes.splice(shIdx, 1);
      if (selectedShapeRef && selectedShapeRef.shapeId === ref.shapeId) {
        selectedShapeRef = null;
      }
      pushAnnotationHistorySnapshot('删除圈选', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      return true;
    }

    function reassignShapeToAnnotation(ref, targetAnnId) {
      if (!ref) return false;
      flushPendingTextEdit({ silent: true });
      const srcAnn = annotations.find((a) => a.id === ref.annotationId && a.status !== 'sent');
      if (!srcAnn) return false;
      const srcAncIdx = (srcAnn.anchors || []).findIndex((x) => x.id === ref.anchorId);
      if (srcAncIdx === -1) return false;
      const srcAnc = srcAnn.anchors[srcAncIdx];
      const shIdx = (srcAnc.shapes || []).findIndex((s) => s.id === ref.shapeId);
      if (shIdx === -1) return false;
      if (targetAnnId !== '__new__') {
        const checkDst = annotations.find((a) => a.id === targetAnnId && a.status !== 'sent');
        if (!checkDst || checkDst.id === srcAnn.id) return false;
      }
      const beforeSnapshot = captureAnnotationHistoryState();

      let dstAnn =
        targetAnnId === '__new__'
          ? createNewAnnotation({ attachCurrentTime: false, focusInput: false, recordHistory: false })
          : annotations.find((a) => a.id === targetAnnId && a.status !== 'sent');
      if (!dstAnn || dstAnn.id === srcAnn.id) return false;

      const [movedShape] = srcAnc.shapes.splice(shIdx, 1);
      // Clean up empty source anchor if source annotation has other anchors or no note
      if (srcAnc.shapes.length === 0 && srcAnn.anchors.length > 1) {
        srcAnn.anchors.splice(srcAncIdx, 1);
      }

      const dstAnc = ensureAnchorForTime(dstAnn, srcAnc.timeSec);
      if (!dstAnc.snapshotDataUrl && srcAnc.snapshotDataUrl) {
        dstAnc.snapshotDataUrl = srcAnc.snapshotDataUrl;
        dstAnc.width = srcAnc.width;
        dstAnc.height = srcAnc.height;
      }
      dstAnc.shapes.push(movedShape);
      selectedAnnotationId = dstAnn.id;
      selectedShapeRef = { annotationId: dstAnn.id, anchorId: dstAnc.id, shapeId: movedShape.id };
      pushAnnotationHistorySnapshot('修改圈选归属', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      opts.onNotify?.(`已将该圈选改归属至批注 #${dstAnn.seq}`);
      return true;
    }

    function duplicateShapeByRef(ref) {
      if (!ref) return null;
      flushPendingTextEdit({ silent: true });
      const ann = annotations.find((a) => a.id === ref.annotationId && a.status !== 'sent');
      const anc = ann?.anchors?.find((x) => x.id === ref.anchorId);
      const orig = anc?.shapes?.find((s) => s.id === ref.shapeId);
      if (!ann || !anc || !orig) return null;
      const beforeSnapshot = captureAnnotationHistoryState();
      const shifted = translateAnnotationShape(cloneShapeData(orig), 0.032, 0.032);
      shifted.id = makeUid('sh');
      anc.shapes.push(shifted);
      selectedShapeRef = { annotationId: ann.id, anchorId: anc.id, shapeId: shifted.id };
      pushAnnotationHistorySnapshot('复制圈选', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      return shifted;
    }

    function undoLastShapeOnCurrentFrame() {
      return undoAnnotationAction();
    }

    function clearShapesOnCurrentFrame() {
      flushPendingTextEdit({ silent: true });
      const curTime = getEffectiveTime();
      let hasAny = false;
      for (const ann of getPendingAnnotations()) {
        for (const anc of ann.anchors || []) {
          if (Math.abs(Number(anc.timeSec || 0) - curTime) <= FRAME_MATCH_TOL_SEC && anc.shapes?.length) {
            hasAny = true;
            break;
          }
        }
        if (hasAny) break;
      }
      if (!hasAny) return 0;
      const beforeSnapshot = captureAnnotationHistoryState();
      let cleared = 0;
      for (const ann of getPendingAnnotations()) {
        for (const anc of ann.anchors || []) {
          if (Math.abs(Number(anc.timeSec || 0) - curTime) <= FRAME_MATCH_TOL_SEC && anc.shapes?.length) {
            cleared += anc.shapes.length;
            anc.shapes = [];
          }
        }
      }
      if (cleared > 0) {
        selectedShapeRef = null;
        pushAnnotationHistorySnapshot('清空本帧圈选', beforeSnapshot);
        renderAnnotationNotebook();
        syncAllAnnotationViews();
        schedulePersistAnnotations({ immediate: true });
      }
      return cleared;
    }

    function pulseHighlightAnchorShapes(anc) {
      if (!isVideo || !anc || !anc.shapes?.length) return;
      clearTimeout(highlightTimer);
      highlightShapeIds = new Set(anc.shapes.map((s) => s.id));
      drawAnnotOverlay();
      highlightTimer = setTimeout(() => {
        highlightTimer = null;
        highlightShapeIds = new Set();
        drawAnnotOverlay();
      }, 900);
    }

    function jumpToAnnotationAnchor(annId, anchorId) {
      const ann = annotations.find((a) => a.id === annId);
      const anc = ann?.anchors?.find((x) => x.id === anchorId);
      if (!ann || !anc) return;
      if (ann.status !== 'sent') {
        selectedAnnotationId = ann.id;
        annotColor = ann.color || annotColor;
      }
      if (mediaEl) {
        try { mediaEl.pause(); } catch {}
      }
      seekTo(anc.timeSec);
      ensureTimeInScrubView(anc.timeSec, { mode: 'center' });
      if (isAudio && anc.loopEndSec !== null && anc.loopEndSec !== undefined && anc.loopEndSec > anc.timeSec + 0.05) {
        setLoopRange(anc.timeSec, anc.loopEndSec);
      }
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      if (isVideo && anc.shapes?.length) {
        pulseHighlightAnchorShapes(anc);
      }
    }

    function restoreSentAnnotation(annId) {
      flushPendingTextEdit({ silent: true });
      const ann = annotations.find((a) => a.id === annId && a.status === 'sent');
      if (!ann) return false;
      const beforeSnapshot = captureAnnotationHistoryState();
      ann.status = 'pending';
      ann.sentAt = 0;
      selectedAnnotationId = ann.id;
      if (isClickMotionActive()) {
        recentRestoredCardIds.add(ann.id);
        setTimeout(() => recentRestoredCardIds.delete(ann.id), 480);
      }
      pushAnnotationHistorySnapshot('还原批注', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      opts.onNotify?.(`已还原批注 #${ann.seq} 到待发区`);
      return true;
    }

    function restoreAllSentAnnotations() {
      flushPendingTextEdit({ silent: true });
      const sent = getSentAnnotations();
      if (!sent.length) return 0;
      const beforeSnapshot = captureAnnotationHistoryState();
      for (const a of sent) {
        a.status = 'pending';
        a.sentAt = 0;
        if (isClickMotionActive()) {
          recentRestoredCardIds.add(a.id);
          setTimeout(() => recentRestoredCardIds.delete(a.id), 480);
        }
      }
      selectedAnnotationId = sent[0].id;
      sentHistoryExpanded = false;
      pushAnnotationHistorySnapshot('还原全部批注', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      opts.onNotify?.(`已全部还原 ${sent.length} 条批注到待发区`);
      return sent.length;
    }

    function clearSentAnnotations() {
      flushPendingTextEdit({ silent: true });
      const sentCount = getSentAnnotations().length;
      if (!sentCount) return 0;
      const beforeSnapshot = captureAnnotationHistoryState();
      const before = annotations.length;
      annotations = annotations.filter((a) => a.status !== 'sent');
      sentHistoryExpanded = false;
      pushAnnotationHistorySnapshot('清空已发送批注', beforeSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      return before - annotations.length;
    }

    // ── Capture & Structured Send to AI ──────────────────────────────────────
    async function performFrameCapture({ mode = 'send_ai', triggerBtn = null } = {}) {
      if (!isVideo || !curData?.path) return;
      const curTime = getEffectiveTime();
      const fps = getFps();
      const wantSave = mode === 'send_ai';

      let res = null;
      if (typeof opts.onCaptureVideoFrame === 'function') {
        res = await opts.onCaptureVideoFrame({
          path: curData.path,
          timeSec: curTime,
          saveToCache: wantSave,
        }).catch(() => null);
      }

      if (!res || !res.ok) {
        const canvasPng = captureCanvasFallbackPng();
        if (canvasPng) {
          if (wantSave && typeof opts.onCaptureVideoFrame === 'function') {
            res = await opts.onCaptureVideoFrame({
              path: curData.path,
              timeSec: curTime,
              saveToCache: true,
              pngBase64: canvasPng,
            }).catch(() => null);
          }
          if (!res || !res.ok) {
            res = {
              ok: true,
              capturePath: '',
              fileName: `${(curData.title || 'frame').replace(/\.[^.]+$/, '')}_${formatTimecode(curTime).replace(/[:.]/g, '-')}.png`,
              dataUrl: canvasPng,
            };
          }
        }
      }

      if (!res || !res.ok) {
        opts.onNotify?.(res?.error || '截帧失败，请确认视频已加载画面');
        return;
      }

      if (mode === 'download') {
        // Contract 6.6: Do NOT force theatrics on Save PNG (system save dialog)
        if (!res.dataUrl) {
          opts.onNotify?.(res.capturePath ? `帧已保存至缓存：${res.capturePath}` : '当前帧体积较大，暂不支持直接下载');
          return;
        }
        const a = doc.createElement('a');
        a.href = res.dataUrl;
        a.download = res.fileName || 'frame.png';
        doc.body.appendChild(a);
        a.click();
        a.remove();
        opts.onNotify?.(`已保存当前帧 PNG：${res.fileName || 'frame.png'}`);
        return;
      }

      const copiedImg = res.dataUrl ? await copyPngDataUrlToClipboard(res.dataUrl) : false;

      if (mode === 'copy') {
        triggerShutterFlash();
        triggerButtonCheckBounce(triggerBtn);
        if (copiedImg) opts.onNotify?.('当前高清帧已复制到剪贴板');
        else opts.onNotify?.('当前环境限制图片写入剪贴板，请使用「保存当前帧 PNG」或「发给 AI」');
        return;
      }

      // mode === 'send_ai'
      triggerShutterFlash();
      triggerButtonCheckBounce(triggerBtn || hostEl.querySelector('[data-aw-vid-act="capture-ai"]'));
      const promptText = buildVideoFrameQuoteText({
        relPath: getRelDisplayPath(),
        filePath: curData.path,
        currentSec: curTime,
        fps,
        videoMeta: curData.videoMeta,
        capturePath: res.capturePath || '',
      });
      if (typeof opts.onSendToAi === 'function') {
        await opts.onSendToAi(promptText, {
          kind: 'video_frame',
          capturePath: res.capturePath || '',
          copiedImage: copiedImg,
        });
      } else {
        await writePlainTextToClipboard(win, doc, promptText);
        opts.onNotify?.(copiedImg ? '已复制截帧与引用文本，可直接粘贴给 AI' : '已复制截帧路径引用，可直接粘贴给 AI');
      }
    }

    function loadImageElement(src) {
      return new Promise((resolve) => {
        if (!src) {
          resolve(null);
          return;
        }
        const img = new (win.Image || Image)();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    }

    async function sendPendingAnnotationsToAi({ triggerBtn = null } = {}) {
      const pending = getPendingAnnotations();
      if (!pending.length) return false;
      const fps = getFps();
      const badgeMap = computeAnnotationShapeBadges(pending);
      const frameCaptures = [];
      let firstCompositeDataUrl = '', timestampGridCapturePath = '', timestampGridCount = 0;

      if (isVideo) {
        // Merge shapes across multiple annotations that share the same frame (within tolerance) into ONE PNG
        const frameBuckets = [];
        for (const ann of pending) {
          for (const anc of ann.anchors || []) {
            if (!anc.shapes || !anc.shapes.length) continue;
            let bucket = frameBuckets.find((b) => Math.abs(b.timeSec - Number(anc.timeSec || 0)) <= FRAME_MATCH_TOL_SEC);
            if (!bucket) {
              bucket = {
                timeSec: Number(anc.timeSec || 0),
                frameNo: Number.isFinite(Number(anc.frameNo)) ? anc.frameNo : formatSmpteFrame(anc.timeSec || 0, fps).frameNo,
                snapshotDataUrl: anc.snapshotDataUrl || '',
                width: anc.width || 0,
                height: anc.height || 0,
                anchors: [],
                entries: [],
              };
              frameBuckets.push(bucket);
            }
            if (!bucket.snapshotDataUrl && anc.snapshotDataUrl) {
              bucket.snapshotDataUrl = anc.snapshotDataUrl;
              bucket.width = anc.width || bucket.width;
              bucket.height = anc.height || bucket.height;
            }
            bucket.anchors.push(anc);
            for (const sh of anc.shapes) {
              const info = badgeMap.get(sh.id) || { label: `[${ann.seq}-A]` };
              bucket.entries.push({ shape: sh, badgeLabel: info.label });
            }
          }
        }
        frameBuckets.sort((a, b) => a.timeSec - b.timeSec);

        for (const bucket of frameBuckets) {
          let baseImg = null;
          if (bucket.snapshotDataUrl) {
            baseImg = await loadImageElement(bucket.snapshotDataUrl);
          }
          if (!baseImg && typeof opts.onCaptureVideoFrame === 'function') {
            const rawRes = await opts.onCaptureVideoFrame({
              path: curData.path,
              timeSec: bucket.timeSec,
              saveToCache: false,
            }).catch(() => null);
            if (rawRes?.ok && rawRes.dataUrl) {
              baseImg = await loadImageElement(rawRes.dataUrl);
            }
          }
          if (!baseImg) {
            const offscreenPng = await captureFrameViaVideoElementAtTime(bucket.timeSec);
            if (offscreenPng) {
              baseImg = await loadImageElement(offscreenPng);
            }
          }
          const natW = baseImg?.naturalWidth || bucket.width || Number(curData?.videoMeta?.width || curData?.width || 640) || 640;
          const natH = baseImg?.naturalHeight || bucket.height || Number(curData?.videoMeta?.height || curData?.height || 360) || 360;
          const compositeDataUrl = renderAnnotatedCompositeDataUrl({
            doc,
            baseSource: baseImg || (mediaEl?.videoWidth ? mediaEl : null),
            naturalWidth: natW,
            naturalHeight: natH,
            entries: bucket.entries,
          });
          if (!firstCompositeDataUrl && compositeDataUrl) {
            firstCompositeDataUrl = compositeDataUrl;
          }

          let capturePath = '';
          if (compositeDataUrl && typeof opts.onCaptureVideoFrame === 'function') {
            const saveRes = await opts.onCaptureVideoFrame({
              path: curData.path,
              timeSec: bucket.timeSec,
              saveToCache: true,
              imageBase64: compositeDataUrl,
              pngBase64: compositeDataUrl.startsWith('data:image/png') ? compositeDataUrl : '',
              tag: 'annot',
            }).catch(() => null);
            if (saveRes?.ok && saveRes.capturePath) {
              capturePath = saveRes.capturePath;
            }
          }

          for (const anc of bucket.anchors) {
            anc.capturePath = capturePath;
          }
          if (capturePath) {
            frameCaptures.push({ timeSec: bucket.timeSec, frameNo: bucket.frameNo, capturePath });
          }
        }
        const Core = win?.AnchorWheelReviewAnnotCore || globalThis.AnchorWheelReviewAnnotCore;
        const tsGrid = await Core?.buildAndSaveTimestampContactSheet?.({
          doc, pending, fps, formatTimecode, formatFrameNo: (t) => formatSmpteFrame(t, fps).frameNo,
          loadImage: loadImageElement, captureFrame: opts.onCaptureVideoFrame, captureFallback: captureFrameViaVideoElementAtTime, fallbackVideoEl: mediaEl, videoPath: curData.path,
        });
        if (tsGrid?.capturePath) { timestampGridCapturePath = tsGrid.capturePath; timestampGridCount = tsGrid.count; }
      }

      const copiedImg =
        firstCompositeDataUrl && firstCompositeDataUrl.startsWith('data:image/png')
          ? await copyPngDataUrlToClipboard(firstCompositeDataUrl)
          : false;

      const promptText = buildStructuredMediaAiPrompt({
        mediaKind: isAudio ? 'audio' : 'video',
        filePath: curData.path || '',
        relPath: getRelDisplayPath(),
        videoMeta: curData.videoMeta || (isVideo ? { width: curData.width, height: curData.height, fps } : null),
        audioMeta: curData.audioMeta || waveform || null,
        fps,
        annotations: pending,
        frameCaptures,
        timestampGridCapturePath,
        timestampGridCount,
      });

      triggerShutterFlash();
      const sendBtn = triggerBtn || hostEl.querySelector(isVideo ? '[data-aw-vid-act="capture-ai"]' : '[data-aw-media-act="quote-ai"]');
      triggerButtonCheckBounce(sendBtn);

      if (typeof opts.onSendToAi === 'function') {
        await opts.onSendToAi(promptText, {
          kind: isVideo ? 'video_annot' : 'audio_annot',
          annotationCount: pending.length,
          frameCount: frameCaptures.length || timestampGridCount,
          capturePaths: [...frameCaptures.map((f) => f.capturePath), ...(timestampGridCapturePath ? [timestampGridCapturePath] : [])],
          timestampGridCapturePath,
          copiedImage: copiedImg,
        });
      } else {
        await writePlainTextToClipboard(win, doc, promptText);
        opts.onNotify?.(`已复制 ${pending.length} 条批注，可直接粘贴给 AI`);
      }

      // Contract 2.5: NEVER destroy sent annotations — archive into collapsible '已发送' with full restore!
      flushPendingTextEdit({ silent: true });
      const beforeArchiveSnapshot = captureAnnotationHistoryState();
      const sentAt = Date.now();
      for (const ann of pending) {
        ann.status = 'sent';
        ann.sentAt = sentAt;
      }
      selectedAnnotationId = '';
      selectedShapeRef = null;
      pushAnnotationHistorySnapshot('发送批注归档', beforeArchiveSnapshot);
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      schedulePersistAnnotations({ immediate: true });
      return true;
    }

    async function sendTimecodeQuoteToAi({ triggerBtn = null } = {}) {
      const curTime = getEffectiveTime();
      const relPath = getRelDisplayPath();
      const text = isAudio
        ? buildAudioQuoteText({ relPath, filePath: curData.path, currentSec: curTime, loopA, loopB })
        : buildVideoQuoteText({ relPath, currentSec: curTime, fps: getFps(), loopA, loopB });
      triggerButtonCheckBounce(triggerBtn);
      if (typeof opts.onSendToAi === 'function') {
        await opts.onSendToAi(text, { kind: isAudio ? 'audio_time' : 'video_time' });
      } else {
        await writePlainTextToClipboard(win, doc, text);
        opts.onNotify?.(`已复制时间码引用：${text}`);
      }
    }

    async function tryBrowserWebAudioWaveform() {
      if (!isAudio || disposed) return null;
      const ext = String(curData?.ext || '').toLowerCase();
      const sizeBytes = Number(curData?.sizeBytes || 0);
      if (!BROWSER_WEBAUDIO_EXTS.has(ext) || sizeBytes > BROWSER_WEBAUDIO_MAX_BYTES) return null;
      const AudioCtxCtor = win?.AudioContext || win?.webkitAudioContext;
      if (typeof AudioCtxCtor !== 'function') return null;

      let arrayBuf = null;
      const url = curData?.streamUrl || curData?.relStreamUrl || '';
      if (url && typeof win?.fetch === 'function') {
        try {
          const resp = await win.fetch(url);
          if (resp && resp.ok) arrayBuf = await resp.arrayBuffer();
        } catch {}
      }
      if (!arrayBuf && typeof opts.onReadMediaBlob === 'function') {
        try {
          const blobRes = await opts.onReadMediaBlob(curData.path, curData.strategy);
          if (blobRes?.ok && blobRes.base64 && win?.atob) {
            const bin = win.atob(blobRes.base64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            arrayBuf = bytes.buffer;
          }
        } catch {}
      }
      if (!arrayBuf || disposed) return null;

      let decodeCtx = null;
      try {
        decodeCtx = new AudioCtxCtor();
        const decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
        if (disposed || !decoded) return null;
        return extractWaveformFromAudioBuffer(decoded, 960);
      } catch {
        return null;
      } finally {
        if (decodeCtx) {
          try {
            const p = decodeCtx.close();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch {}
        }
      }
    }

    async function fetchWaveformAsync() {
      if (disposed || waveform || waveformEmpty) return;
      waveformPending = true;
      waveDeck?.startAnim?.();
      try {
        let res = null;
        if (typeof opts.onFetchWaveform === 'function') {
          res = await opts.onFetchWaveform(curData.path, { quality: activeQuality });
          if (disposed) return;
        }
        if (res && res.ok) {
          waveformPending = false;
          if (res.empty || res.hasAudio === false) {
            waveformEmpty = true;
            waveform = null;
          } else if (Array.isArray(res.peaks) && res.peaks.length) {
            waveform = res;
            if (isAudio) refreshAudioSpecStrip();
          }
          waveDeck?.redraw?.();
          return;
        }
        if (isAudio && (!res || res.unavailable || !curData.ffmpegAvailable)) {
          const clientWf = await tryBrowserWebAudioWaveform();
          if (disposed) return;
          if (clientWf && clientWf.ok && Array.isArray(clientWf.peaks) && clientWf.peaks.length) {
            waveform = clientWf;
            waveformPending = false;
            refreshAudioSpecStrip();
            waveDeck?.redraw?.();
            return;
          }
        }
        waveformPending = false;
        waveformUnavailableMsg = res?.error || '暂无法提取波形';
        waveDeck?.redraw?.();
      } catch {
        if (!disposed) {
          waveformPending = false;
          waveDeck?.redraw?.();
        }
      }
    }

    async function fetchSpriteAsync() {
      if (disposed || !isVideo || spriteRequested || spriteData) return;
      if (typeof opts.onFetchVideoSprite !== 'function') return;
      spriteRequested = true;
      const reqQuality = activeQuality;
      try {
        const res = await opts.onFetchVideoSprite(curData.path, { quality: reqQuality });
        if (!disposed && reqQuality === activeQuality && res && res.ok && res.spriteDataUrl) {
          spriteData = res;
        }
      } catch {}
    }

    function refreshAudioSpecStrip() {
      const strip = hostEl.querySelector('.aw-media-spec-chips');
      if (!strip) return;
      const chips = buildSpecChips(curData);
      strip.innerHTML = chips.map((c) => `<span>${esc(c)}</span>`).join('<span class="aw-media-spec-dot">·</span>');
      const dualBtn = hostEl.querySelector('[data-aw-wave-mode="dual"]');
      if (dualBtn) {
        const hasStereo = Boolean(waveform?.peaksR && waveform.peaksR.length);
        dualBtn.disabled = !hasStereo;
      }
    }

    function renderFallbackCard(reasonText, dlState = null) {
      const posterHtml = curData?.posterDataUrl
        ? `<img class="aw-video-poster-img" src="${curData.posterDataUrl}" alt="${esc(curData.title || '')}" />`
        : '';
      const chips = buildSpecChips(curData);
      const canOfferFfmpeg = !curData?.ffmpegAvailable && typeof opts.onDownloadFfmpeg === 'function';
      const isDl = Boolean(dlState?.downloading);
      const pct = Math.max(0, Math.min(100, Math.round(Number(dlState?.percent || 0))));
      hostEl.innerHTML = `
        <div class="aw-media-stage aw-video-stage">
          <div class="aw-video-fallback">
            ${posterHtml}
            <div class="aw-video-fallback-title">无法在内置播放器中直接解码此${isAudio ? '音频' : '视频'}</div>
            <div class="aw-video-fallback-msg">${esc(reasonText || '该媒体编码暂不受内置浏览器解码器支持。')}</div>
            ${
              isDl
                ? `<div class="aw-video-fallback-prog">
                    <div class="aw-ffmpeg-prog-meta">
                      <span>${esc(dlState?.step || '正在下载 FFmpeg 解码组件...')}</span>
                      <span>${pct}%</span>
                    </div>
                    <div class="aw-ffmpeg-prog-track"><div class="aw-ffmpeg-prog-fill" style="width:${pct}%"></div></div>
                  </div>`
                : dlState?.error
                ? `<div class="aw-ffmpeg-err">${esc(dlState.error)}</div>`
                : ''
            }
            <div class="aw-video-fallback-actions">
              ${
                canOfferFfmpeg && !isDl
                  ? '<button type="button" class="aw-primary-btn" data-aw-vid-dl-ffmpeg="1">一键下载解码组件并播放</button>'
                  : ''
              }
              ${
                isDl && typeof opts.onCancelFfmpegDownload === 'function'
                  ? '<button type="button" class="aw-ghost-btn" data-aw-vid-cancel-ffmpeg="1">取消下载</button>'
                  : ''
              }
              ${opts.onOpenExternal ? `<button type="button" class="${canOfferFfmpeg && !isDl ? 'aw-ghost-btn' : 'aw-primary-btn'}" data-aw-vid-ext="1">使用系统播放器打开</button>` : ''}
              ${opts.onPollVideoReady && !isDl ? '<button type="button" class="aw-ghost-btn" data-aw-vid-retry="1">重新检测</button>' : ''}
            </div>
          </div>
          ${chips.length ? `<div class="aw-video-meta-strip">${chips.map((c) => `<span>${esc(c)}</span>`).join('<span class="aw-video-meta-dot">·</span>')}</div>` : ''}
        </div>
      `;
      hostEl.querySelector('[data-aw-vid-ext]')?.addEventListener('click', () => opts.onOpenExternal?.(curData.path));
      hostEl.querySelector('[data-aw-vid-retry]')?.addEventListener('click', () => {
        triedBlobFallback = false;
        void pollOnce();
      });
      hostEl.querySelector('[data-aw-vid-cancel-ffmpeg]')?.addEventListener('click', async () => {
        if (ffmpegFallbackPollTimer) {
          clearTimeout(ffmpegFallbackPollTimer);
          ffmpegFallbackPollTimer = null;
        }
        try { await opts.onCancelFfmpegDownload?.(); } catch {}
        if (!disposed) renderFallbackCard(reasonText, null);
      });
      hostEl.querySelector('[data-aw-vid-dl-ffmpeg]')?.addEventListener('click', async () => {
        if (typeof opts.onDownloadFfmpeg !== 'function') return;
        renderFallbackCard(reasonText, { downloading: true, step: '正在连接下载源...', percent: 2 });
        try {
          const res = await opts.onDownloadFfmpeg();
          if (disposed) return;
          const st = res?.status || { downloading: Boolean(res?.ok), percent: 3, step: '正在下载 FFmpeg 解码组件...', error: res?.error || '' };
          if (st.available) {
            curData = { ...curData, ffmpegAvailable: true };
            triedBlobFallback = false;
            void pollOnce();
            return;
          }
          if (!st.downloading) {
            renderFallbackCard(reasonText, st);
            return;
          }
          renderFallbackCard(reasonText, st);
          const pollDl = async () => {
            if (disposed || typeof opts.onGetFfmpegStatus !== 'function') return;
            try {
              const curSt = await opts.onGetFfmpegStatus(false);
              if (disposed) return;
              if (curSt?.available) {
                curData = { ...curData, ffmpegAvailable: true };
                triedBlobFallback = false;
                void pollOnce();
                return;
              }
              if (curSt?.downloading) {
                renderFallbackCard(reasonText, curSt);
                ffmpegFallbackPollTimer = setTimeout(() => void pollDl(), 420);
              } else {
                renderFallbackCard(reasonText, curSt || null);
              }
            } catch {}
          };
          ffmpegFallbackPollTimer = setTimeout(() => void pollDl(), 420);
        } catch (err) {
          if (!disposed) renderFallbackCard(reasonText, { downloading: false, error: String(err?.message || err) });
        }
      });
    }

    function renderPreparingView(d) {
      curData = d;
      const posterHtml = d.posterDataUrl
        ? `<img class="aw-video-poster-img" src="${d.posterDataUrl}" alt="${esc(d.title || '')}" />`
        : '';
      const chips = buildSpecChips(d);
      hostEl.innerHTML = `
        <div class="aw-media-stage aw-video-stage">
          <div class="aw-video-preparing">
            ${posterHtml}
            <div class="aw-video-prep-pill">
              <span class="aw-video-spinner" aria-hidden="true"></span>
              <span>正在${esc(d.strategyReason || '准备兼容媒体流')}...</span>
            </div>
          </div>
          ${chips.length ? `<div class="aw-video-meta-strip">${chips.map((c) => `<span>${esc(c)}</span>`).join('<span class="aw-video-meta-dot">·</span>')}</div>` : ''}
        </div>
      `;
    }

    async function tryBlobFallbackOrError(errMsg) {
      if (disposed) return;
      if (!triedBlobFallback && curData?.canInlineBlob && typeof opts.onReadMediaBlob === 'function') {
        triedBlobFallback = true;
        try {
          const blobRes = await opts.onReadMediaBlob(curData.path, curData.strategy);
          if (disposed) return;
          if (blobRes?.ok && blobRes.base64) {
            const url = base64ToBlobUrl(doc, blobRes.base64, blobRes.mime || (isAudio ? 'audio/mpeg' : 'video/mp4'));
            if (url && mediaEl) {
              ownedBlobUrls.push(url);
              mediaEl.src = url;
              mediaEl.load();
              return;
            }
          }
        } catch {}
      }
      renderFallbackCard(errMsg);
    }

    // ── Popovers & Shape Right-Click Context Menu ────────────────────────────
    function closeVolumePopover({ immediate = false } = {}) {
      if (volPopEl) {
        const el = volPopEl;
        volPopEl = null;
        if (immediate) {
          try { el.remove(); } catch {}
        } else {
          closeAnimatedPopover(el);
        }
      }
      volPopOpen = false;
      hostEl.querySelector('[data-aw-media-act="vol"]')?.setAttribute('data-active', '0');
    }

    function closeToolsPopover({ immediate = false } = {}) {
      if (toolsPopEl) {
        const el = toolsPopEl;
        toolsPopEl = null;
        if (immediate) {
          try { el.remove(); } catch {}
        } else {
          closeAnimatedPopover(el);
        }
      }
      hostEl.querySelectorAll('[data-aw-vid-act="tools-menu"], [data-aw-fs-act="tools"]').forEach((b) => {
        b.setAttribute('data-active', '0');
      });
    }

    function closeSendMenuPopover({ immediate = false } = {}) {
      if (sendMenuPopEl) {
        const el = sendMenuPopEl;
        sendMenuPopEl = null;
        if (immediate) {
          try { el.remove(); } catch {}
        } else {
          closeAnimatedPopover(el);
        }
      }
      hostEl.querySelectorAll('[data-aw-media-act="send-menu"], [data-aw-fs-act="send-menu"]').forEach((b) => {
        b.setAttribute('data-active', '0');
      });
    }

    function closeShapeContextMenu({ immediate = false } = {}) {
      if (shapeCtxPopEl) {
        const el = shapeCtxPopEl;
        shapeCtxPopEl = null;
        if (immediate) {
          try { el.remove(); } catch {}
        } else {
          closeAnimatedPopover(el);
        }
      }
    }

    function syncFsVertScrubButtonUi() {
      const btn = hostEl.querySelector('[data-aw-fs-act="vert-scrub"]');
      if (!btn) return;
      const isDetached = fsVertScrubMode === 'detached';
      const active = Boolean(fsVertScrubOpen && fsVertScrubPopEl && fsVertScrubPopEl.isConnected);
      btn.setAttribute('data-active', active ? '1' : '0');
      btn.setAttribute('data-detached', isDetached ? '1' : '0');
      if (isDetached) {
        btn.title = active ? '隐藏独立进度条' : '显示独立进度条';
      } else {
        btn.title = active ? '收起进度条' : '展开时间码与进度条';
      }
    }

    function persistFsVertScrubState() {
      const cleanWidth =
        Number.isFinite(fsVertScrubWidth) && fsVertScrubWidth >= 220
          ? Math.round(Math.max(220, Math.min(1360, fsVertScrubWidth)))
          : null;
      const isDetached = fsVertScrubMode === 'detached';
      const cleanRx = isDetached ? clampUnitRatio(fsVertScrubPosRatio?.rx) : null;
      const cleanRy = isDetached ? clampUnitRatio(fsVertScrubPosRatio?.ry) : null;
      const payload =
        !isDetached && cleanWidth === null
          ? null
          : {
              mode: isDetached ? 'detached' : 'attached',
              rx: cleanRx,
              ry: cleanRy,
              width: cleanWidth,
            };
      try {
        if (cleanWidth !== null) {
          writeLsPref(win, LS_FS_SCRUB_WIDTH_KEY, String(cleanWidth));
        } else {
          win?.localStorage?.removeItem?.(LS_FS_SCRUB_WIDTH_KEY);
        }
        if (payload) {
          writeLsPref(win, LS_FS_SCRUB_STATE_KEY, JSON.stringify(payload));
        } else {
          win?.localStorage?.removeItem?.(LS_FS_SCRUB_STATE_KEY);
        }
      } catch {}
      if (typeof opts.onUpdateFullscreenPrefs === 'function') {
        opts.onUpdateFullscreenPrefs({ videoFullscreenScrubState: payload });
      }
    }

    function persistFsVertScrubWidth() {
      persistFsVertScrubState();
    }

    function captureFsVertScrubRatioFromCurrentDom() {
      if (fsVertScrubMode !== 'detached' || !fsVertScrubPos) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      if (!stageEl) return;
      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(260, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);
      const popW = fsVertScrubPopEl?.offsetWidth || fsVertScrubWidth || 360;
      const popH = fsVertScrubPopEl?.offsetHeight || 74;
      fsVertScrubPosRatio = computeStageRatioPos(fsVertScrubPos.x, fsVertScrubPos.y, popW, popH, stageW, stageH, 8);
    }

    function syncFsVertScrubDetachBtnUi() {
      if (!fsVertScrubPopEl) return;
      const isDetached = fsVertScrubMode === 'detached';
      fsVertScrubPopEl.setAttribute('data-detached', isDetached ? '1' : '0');
      fsVertScrubPopEl.setAttribute('data-edge', fsEdge);
      const detachBtn = fsVertScrubPopEl.querySelector('[data-aw-fs-act="scrub-detach"]');
      if (detachBtn) {
        detachBtn.setAttribute('data-detached', isDetached ? '1' : '0');
        detachBtn.innerHTML = isDetached ? MEDIA_ICONS.dockBack : MEDIA_ICONS.detachPop;
        const tip = isDetached ? '固定回全屏工具条' : '脱离工具条独立悬浮（可自由拖动位置，不随工具条隐藏）';
        detachBtn.title = tip;
        detachBtn.setAttribute('aria-label', tip);
      }
    }

    function positionFsVertScrubPopover({ animateDock = false } = {}) {
      if (!isVideo || !isFullscreen || !fsVertScrubPopEl || !fsVertScrubPopEl.isConnected || fsVertScrubDragging) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      if (!stageEl) return;
      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(260, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);
      const pop = fsVertScrubPopEl;
      const isDetached = fsVertScrubMode === 'detached';
      pop.setAttribute('data-detached', isDetached ? '1' : '0');
      pop.setAttribute('data-edge', fsEdge);

      const anchorBtn = hostEl.querySelector('[data-aw-fs-act="vert-scrub"]');
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      const btnRect = anchorBtn && anchorBtn.offsetWidth > 0 ? anchorBtn.getBoundingClientRect() : null;
      const tbRect = toolbarEl && !toolbarEl.hidden && toolbarEl.offsetWidth > 0 ? toolbarEl.getBoundingClientRect() : null;
      const refRect = btnRect || tbRect;

      const minW = Math.min(260, Math.max(220, stageW - 24));
      let maxAllowedW = Math.max(minW, Math.min(1360, stageW - 16));
      if (!isDetached && refRect && (fsEdge === 'left' || fsEdge === 'right')) {
        const refLeft = refRect.left - sr.left;
        const refRight = refRect.right - sr.left;
        const sideAvail = fsEdge === 'right' ? refLeft - 18 : stageW - refRight - 18;
        maxAllowedW = Math.max(minW, Math.min(1280, sideAvail));
      }

      const defaultW = isDetached ? 360 : 320;
      const targetW = fsVertScrubWidth
        ? Math.max(minW, Math.min(maxAllowedW, Math.round(fsVertScrubWidth)))
        : Math.min(defaultW, maxAllowedW);
      pop.style.width = `${targetW}px`;

      const popW = pop.offsetWidth || targetW;
      const popH = pop.offsetHeight || 74;

      let left = 12;
      let top = 12;
      if (isDetached && fsVertScrubPosRatio) {
        const projected = projectStageRatioPos(fsVertScrubPosRatio, popW, popH, stageW, stageH, 8);
        left = projected.x;
        top = projected.y;
      } else if (isDetached && fsVertScrubPos) {
        left = fsVertScrubPos.x;
        top = fsVertScrubPos.y;
      } else if (refRect && (fsEdge === 'left' || fsEdge === 'right')) {
        const refLeft = refRect.left - sr.left;
        const refRight = refRect.right - sr.left;
        const refMidY = refRect.top - sr.top + refRect.height / 2;
        left = fsEdge === 'right' ? refLeft - popW - 10 : refRight + 10;
        top = refMidY - popH / 2;
      } else {
        left = (stageW - popW) / 2;
        top = stageH - popH - 68;
      }

      left = Math.max(8, Math.min(Math.max(8, stageW - popW - 8), left));
      top = Math.max(8, Math.min(Math.max(8, stageH - popH - 8), top));
      if (isDetached) {
        fsVertScrubPos = { x: Math.round(left), y: Math.round(top) };
        if (!fsVertScrubPosRatio) {
          fsVertScrubPosRatio = computeStageRatioPos(left, top, popW, popH, stageW, stageH, 8);
        }
      }

      if (animateDock && isClickMotionActive()) {
        pop.setAttribute('data-aw-scrub-snap', '1');
        clearTimeout(pop.__awSnapTimer);
        pop.__awSnapTimer = setTimeout(() => {
          pop.__awSnapTimer = null;
          try { pop.removeAttribute('data-aw-scrub-snap'); } catch {}
        }, 240);
      } else {
        pop.removeAttribute('data-aw-scrub-snap');
      }

      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    function setFsVertScrubMode(nextMode, { fromDrag = false } = {}) {
      const targetMode = nextMode === 'detached' ? 'detached' : 'attached';
      if (fsVertScrubMode === targetMode && fsVertScrubPopEl) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');

      if (targetMode === 'detached') {
        if (fsVertScrubPopEl && stageEl && !fsVertScrubPos && !fsVertScrubPosRatio) {
          const sr = stageEl.getBoundingClientRect();
          const pr = fsVertScrubPopEl.getBoundingClientRect();
          const stageW = Math.max(260, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
          const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);
          const curLeft = Math.round(pr.left - sr.left);
          const curTop = Math.round(pr.top - sr.top);
          const curW = Math.round(pr.width || fsVertScrubPopEl.offsetWidth || 320);
          const curH = Math.round(pr.height || fsVertScrubPopEl.offsetHeight || 74);
          const nextW = fsVertScrubWidth ? Math.min(stageW - 16, fsVertScrubWidth) : Math.max(curW, Math.min(360, stageW - 24));
          const deltaW = Math.max(0, nextW - curW);
          const adjustedX = fsEdge === 'right' ? curLeft - deltaW : curLeft;
          fsVertScrubPos = { x: adjustedX, y: curTop };
          fsVertScrubPosRatio = computeStageRatioPos(adjustedX, curTop, nextW, curH, stageW, stageH, 8);
        }
        fsVertScrubMode = 'detached';
        syncFsVertScrubDetachBtnUi();
        if (!fromDrag) {
          if (fsVertScrubPopEl) fsVertScrubPopEl.removeAttribute('data-aw-pop-open');
          positionFsVertScrubPopover({ animateDock: true });
          if (fsVertScrubPopEl) triggerShortFx(fsVertScrubPopEl, 'data-aw-scrub-fx', 'detach', 240);
          captureFsVertScrubRatioFromCurrentDom();
          persistFsVertScrubState();
        }
        syncFsToolbarUi();
        if (isFullscreen) wakeFullscreenControls();
        return;
      }

      // Re-docking back onto the fullscreen toolbar
      fsVertScrubMode = 'attached';
      fsVertScrubPos = null;
      fsVertScrubPosRatio = null;
      persistFsVertScrubState();
      const isHoriz = fsEdge === 'bottom' || fsEdge === 'top';
      if (isHoriz) {
        if (fsToolbarCollapsed) setFsToolbarCollapsed(false, { persist: false });
        closeFsVertScrubPopover({ resetMode: false });
        syncFsToolbarUi();
        return;
      }
      if (fsToolbarCollapsed) {
        fsToolbarCollapsed = false;
      }
      syncFsVertScrubDetachBtnUi();
      syncFsToolbarUi();
      if (fsVertScrubPopEl) fsVertScrubPopEl.removeAttribute('data-aw-pop-open');
      positionFsVertScrubPopover({ animateDock: true });
      if (fsVertScrubPopEl) triggerShortFx(fsVertScrubPopEl, 'data-aw-scrub-fx', 'dock', 240);
      if (isFullscreen) {
        clearFsIdleTimer();
        setFsIdleState(false);
      }
    }

    function closeFsVertScrubPopover({ immediate = false, resetMode = false } = {}) {
      fsVertScrubOpen = false;
      fsVertScrubDragging = false;
      if (resetMode) {
        fsVertScrubMode = 'attached';
        fsVertScrubPos = null;
        fsVertScrubPosRatio = null;
      }
      if (fsVertScrubPopEl) {
        const el = fsVertScrubPopEl;
        fsVertScrubPopEl = null;
        if (immediate) {
          try { el.remove(); } catch {}
        } else {
          closeAnimatedPopover(el);
        }
      }
      syncFsVertScrubButtonUi();
      if (isFullscreen) wakeFullscreenControls();
    }

    function closeQualityPopover() {
      if (qualityPopEl) {
        try { qualityPopEl.remove(); } catch {}
        qualityPopEl = null;
      }
      const btn = hostEl.querySelector('[data-aw-media-act="quality"]');
      if (btn) btn.setAttribute('data-active', '0');
    }

    function syncQualityButtonUi() {
      const qMeta = MEDIA_QUALITY_TIERS[activeQuality] || MEDIA_QUALITY_TIERS.balanced;
      for (const btn of hostEl.querySelectorAll('[data-aw-media-act="quality"]')) {
        btn.setAttribute('data-quality', qMeta.id);
        btn.title = `当前预览画质：${qMeta.label}（点击切换极速 / 均衡 / 原画）`;
        const lbl = btn.querySelector('.aw-quality-txt');
        if (lbl) lbl.textContent = qMeta.shortLabel;
      }
      const metaStrip = hostEl.querySelector('.aw-video-meta-strip');
      if (metaStrip && curData) {
        const chips = buildSpecChips(curData);
        metaStrip.innerHTML = `${chips.map((c) => `<span>${esc(c)}</span>`).join('<span class="aw-video-meta-dot">·</span>')}${
          curData.strategyReason ? `<span class="aw-video-meta-dot">·</span><span>${esc(curData.strategyReason)}</span>` : ''
        }`;
      }
    }

    async function switchMediaQuality(nextQuality) {
      const targetQ = normalizeQuality(nextQuality);
      if (disposed || qualitySwitching || targetQ === activeQuality) {
        closeQualityPopover();
        return false;
      }
      const fetcher =
        typeof opts.onSwitchMediaQuality === 'function'
          ? (p, q) => opts.onSwitchMediaQuality(p, q)
          : typeof opts.onPollVideoReady === 'function'
          ? (p, q) => opts.onPollVideoReady(p, { quality: q })
          : null;
      if (!fetcher || !curData?.path) {
        closeQualityPopover();
        return false;
      }

      closeQualityPopover();
      qualitySwitching = true;
      const resumeSec = getEffectiveTime();
      const wasPlaying = Boolean(mediaEl && !mediaEl.paused && !mediaEl.ended);
      const qMeta = MEDIA_QUALITY_TIERS[targetQ];
      showBufferPill(`正在切换至${qMeta.label}…`, { spinner: true, showRetry: false });

      try {
        const res = await fetcher(curData.path, targetQ);
        if (disposed) return false;
        if (!res || !res.ok) {
          hideBufferPill();
          opts.onNotify?.(`画质切换失败：${res?.error || '未知错误'}`);
          return false;
        }
        activeQuality = targetQ;
        curData = { ...curData, ...res, quality: targetQ };
        spriteData = null;
        spriteRequested = false;
        syncQualityButtonUi();

        if (res.ready === false) {
          pendingQualityResume = { sec: resumeSec, play: wasPlaying };
          clearPoll();
          renderPreparingView(curData);
          pollTimer = setTimeout(() => void pollOnce(), 500);
          return true;
        }

        const freshSrc = curData.streamUrl || curData.relStreamUrl || '';
        if (mediaEl && freshSrc) {
          clearAllMediaWatchdogs();
          autoRecoveryAttempts = 0;
          manualReloadNeeded = false;
          recoveryAnchorSec = resumeSec;
          lastSeekTargetSec = resumeSec;
          const myToken = ++streamRecoverToken;
          mediaEl.preload = curData.preloadMode || (targetQ === 'fast' ? 'metadata' : 'auto');
          const bustedUrl = appendStreamCacheBuster(freshSrc, ++streamReloadSeq);
          try { mediaEl.pause(); } catch {}
          mediaEl.src = bustedUrl;
          mediaEl.load();
          mediaEl.playbackRate = playbackRate;
          mediaEl.loop = loopEnabled;
          gainEngine.setGain(gainEngine.getGain(), mediaEl);

          await new Promise((resolve) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              clearTimeout(tm);
              try {
                mediaEl?.removeEventListener?.('loadedmetadata', finish);
                mediaEl?.removeEventListener?.('canplay', finish);
                mediaEl?.removeEventListener?.('error', finish);
              } catch {}
              resolve();
            };
            const tm = setTimeout(finish, Math.max(5000, stallWatchdogMs));
            if (mediaEl.readyState >= 1) {
              finish();
              return;
            }
            mediaEl.addEventListener('loadedmetadata', finish, { once: true });
            mediaEl.addEventListener('canplay', finish, { once: true });
            mediaEl.addEventListener('error', finish, { once: true });
          });

          if (!disposed && myToken === streamRecoverToken && mediaEl && mediaEl.readyState >= 1) {
            const dur = getTotalDuration();
            const clamped = dur > 0 ? Math.max(0, Math.min(dur, resumeSec)) : Math.max(0, resumeSec);
            try { mediaEl.currentTime = clamped; } catch {}
            syncTimeUi();
            syncScrubUi();
            waveDeck?.redraw?.();
            if (wasPlaying) {
              try {
                const p = mediaEl.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
              } catch {}
            }
            syncPlayBtnUi();
          }
          hideBufferPill();
          if (isVideo && !curData.lazyEnrich && targetQ !== 'fast') {
            const spTimer = setTimeout(() => {
              if (!disposed && activeQuality === targetQ) void fetchSpriteAsync();
            }, 900);
            if (typeof spTimer?.unref === 'function') spTimer.unref();
          }
        } else {
          hideBufferPill();
        }
        opts.onNotify?.(`已切换为「${qMeta.label}」预览`);
        return true;
      } catch (err) {
        if (!disposed) {
          hideBufferPill();
          opts.onNotify?.(`画质切换失败：${err?.message || err}`);
        }
        return false;
      } finally {
        qualitySwitching = false;
      }
    }

    function openQualityPopover(anchorBtn) {
      if (!anchorBtn) return;
      if (qualityPopEl) {
        closeQualityPopover();
        return;
      }
      closeAllMediaPopovers();
      const portal = getPopoverPortalHost();
      if (!portal) return;
      const pop = mark(doc.createElement('div'));
      pop.className = 'aw-media-quality-pop';
      applyCurrentThemeAttr(pop);
      const tiers = [MEDIA_QUALITY_TIERS.fast, MEDIA_QUALITY_TIERS.balanced, MEDIA_QUALITY_TIERS.high];
      const canSaveDefault = typeof opts.onSaveDefaultMediaQuality === 'function';
      pop.innerHTML = `
        <div class="aw-media-quality-pop-head">预览画质与流控档位</div>
        ${tiers
          .map(
            (t) => `
          <button type="button" class="aw-media-quality-opt" data-aw-q-tier="${t.id}" data-active="${activeQuality === t.id ? '1' : '0'}">
            <span class="aw-media-quality-opt-top"><span>${esc(t.label)}</span><span>${activeQuality === t.id ? '✓' : ''}</span></span>
            <span class="aw-media-quality-opt-desc">${esc(t.desc)}</span>
          </button>`
          )
          .join('')}
        ${
          canSaveDefault
            ? `<div class="aw-media-quality-pop-foot">
                <button type="button" class="aw-ghost-btn aw-media-quality-default-btn" data-aw-q-save-default="1">将「${esc(MEDIA_QUALITY_TIERS[activeQuality]?.label || '当前档位')}」设为全局默认</button>
              </div>`
            : ''
        }
      `;
      pop.addEventListener('click', (e) => e.stopPropagation());
      pop.addEventListener('mousedown', (e) => e.stopPropagation());
      for (const optBtn of pop.querySelectorAll('[data-aw-q-tier]')) {
        optBtn.addEventListener('click', () => {
          const nextQ = optBtn.getAttribute('data-aw-q-tier');
          void switchMediaQuality(nextQ);
        });
      }
      pop.querySelector('[data-aw-q-save-default="1"]')?.addEventListener('click', () => {
        const curQ = activeQuality;
        closeQualityPopover();
        opts.onSaveDefaultMediaQuality?.(curQ);
      });
      portal.appendChild(pop);
      qualityPopEl = pop;
      anchorBtn.setAttribute('data-active', '1');

      const aRect = anchorBtn.getBoundingClientRect();
      const pRect = pop.getBoundingClientRect();
      const vw = win.innerWidth || 1200;
      const vh = win.innerHeight || 800;
      let left = aRect.right - pRect.width;
      if (left < 10) left = Math.max(10, aRect.left);
      if (left + pRect.width > vw - 10) left = Math.max(10, vw - pRect.width - 10);
      let top = aRect.top - pRect.height - 8;
      if (top < 10) top = Math.min(vh - pRect.height - 10, aRect.bottom + 8);
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    function closeAllMediaPopovers({
      immediate = false,
      includeAttachedScrub = false,
      includeDetachedScrub = false,
      resetScrubMode = false,
    } = {}) {
      closeQualityPopover();
      closeVolumePopover({ immediate });
      closeToolsPopover({ immediate });
      closeSendMenuPopover({ immediate });
      closeShapeContextMenu({ immediate });
      if (fsVertScrubPopEl) {
        const isDetached = fsVertScrubMode === 'detached';
        if ((isDetached && includeDetachedScrub) || (!isDetached && includeAttachedScrub)) {
          closeFsVertScrubPopover({ immediate, resetMode: Boolean(resetScrubMode) });
        }
      }
    }

    function getPopoverPortalHost() {
      const stageEl = hostEl.querySelector('.aw-media-stage');
      if (isFullscreen && stageEl) return stageEl;
      return doc.body;
    }

    function applyCurrentThemeAttr(el) {
      const themeHost = hostEl.closest?.('[data-aw-theme]') || doc.documentElement;
      const t = themeHost?.getAttribute?.('data-aw-theme');
      if (t) el.setAttribute('data-aw-theme', t);
      if (isClickMotionActive()) el.setAttribute('data-aw-click-motion', '1');
      else el.removeAttribute('data-aw-click-motion');
    }

    function syncVolumeButtonUi() {
      const btn = hostEl.querySelector('[data-aw-media-act="vol"]');
      if (!btn) return;
      const g = gainEngine.getGain();
      const m = gainEngine.isMuted();
      const boosted = !m && g > 1.01;
      const pct = Math.round((m ? 0 : g) * 100);
      btn.setAttribute('data-boost', boosted ? '1' : '0');
      btn.innerHTML = `${m || g <= 0.001 ? MEDIA_ICONS.mute : boosted ? MEDIA_ICONS.volumeBoost : MEDIA_ICONS.volume}${
        boosted ? `<span class="aw-media-vol-boost-tag">${pct}%</span>` : ''
      }`;
      btn.title = boosted ? `音量增益 ${pct}%（WebAudio 无损放大）` : `音量 ${pct}%（点击展开 0%～200% 推子）`;
    }

    function openVolumePopover(anchorBtn) {
      if (volPopOpen) {
        closeVolumePopover();
        return;
      }
      closeAllMediaPopovers({ includeAttachedScrub: true });
      volPopOpen = true;
      anchorBtn.setAttribute('data-active', '1');
      const maxPct = gainEngine.isSupported() ? 200 : 100;
      const curPct = Math.round((gainEngine.isMuted() ? 0 : gainEngine.getGain()) * 100);

      const pop = mark(doc.createElement('div'));
      pop.className = 'aw-media-vol-pop';
      pop.setAttribute('data-aw-wheel-passthrough', '1');
      pop.setAttribute('data-aw-media-drag', '1');
      applyCurrentThemeAttr(pop);

      pop.innerHTML = `
        <div class="aw-media-vol-head">
          <button type="button" class="aw-media-mini-icon-btn" data-aw-vol-mute="1" title="静音 / 取消静音">${
            gainEngine.isMuted() ? MEDIA_ICONS.mute : MEDIA_ICONS.volume
          }</button>
          <span class="aw-media-vol-val" data-boost="${curPct > 100 ? '1' : '0'}">${curPct}%</span>
        </div>
        <div class="aw-media-vol-slider-wrap">
          <input type="range" class="aw-media-vol-range" min="0" max="${maxPct}" step="1" value="${curPct}" />
          ${maxPct > 100 ? '<span class="aw-media-vol-detent" title="100% 原音刻度"></span>' : ''}
        </div>
        <div class="aw-media-vol-scale">
          <span>0%</span>
          <button type="button" class="aw-media-vol-snap" data-aw-vol-preset="100">100%</button>
          ${maxPct > 100 ? '<button type="button" class="aw-media-vol-snap aw-media-vol-snap-boost" data-aw-vol-preset="200">200%</button>' : ''}
        </div>
      `;

      pop.addEventListener('click', (e) => e.stopPropagation());
      pop.addEventListener('pointerdown', (e) => e.stopPropagation());

      const rangeEl = pop.querySelector('.aw-media-vol-range');
      const valEl = pop.querySelector('.aw-media-vol-val');
      const muteBtn = pop.querySelector('[data-aw-vol-mute]');

      const updatePopUi = (pctVal) => {
        if (rangeEl) rangeEl.value = String(pctVal);
        if (valEl) {
          valEl.textContent = `${pctVal}%`;
          valEl.setAttribute('data-boost', pctVal > 100 ? '1' : '0');
        }
        if (muteBtn) muteBtn.innerHTML = pctVal === 0 ? MEDIA_ICONS.mute : MEDIA_ICONS.volume;
        syncVolumeButtonUi();
      };

      rangeEl?.addEventListener('input', () => {
        let p = Number(rangeEl.value || 0);
        if (maxPct > 100 && Math.abs(p - 100) <= 4) {
          p = 100;
          rangeEl.value = '100';
        }
        gainEngine.setGain(p / 100, mediaEl);
        updatePopUi(p);
      });
      rangeEl?.addEventListener('dblclick', () => {
        gainEngine.setGain(1.0, mediaEl);
        updatePopUi(100);
      });
      muteBtn?.addEventListener('click', () => {
        const nextMuted = !gainEngine.isMuted();
        gainEngine.setMuted(nextMuted, mediaEl);
        updatePopUi(nextMuted ? 0 : Math.round(gainEngine.getGain() * 100));
        triggerVolumeFx(hostEl.querySelector('[data-aw-media-act="vol"]'), nextMuted ? 'mute' : 'unmute');
      });
      for (const pBtn of pop.querySelectorAll('[data-aw-vol-preset]')) {
        pBtn.addEventListener('click', () => {
          const p = Number(pBtn.getAttribute('data-aw-vol-preset') || 100);
          gainEngine.setGain(p / 100, mediaEl);
          updatePopUi(p);
          if (p > 100) triggerVolumeFx(hostEl.querySelector('[data-aw-media-act="vol"]'), 'boost');
        });
      }

      if (isClickMotionActive()) pop.setAttribute('data-aw-pop-open', '1');
      getPopoverPortalHost().appendChild(pop);
      volPopEl = pop;
      positionFixedPopover(pop, anchorBtn, { preferAbove: true });
    }

    function positionFixedPopover(pop, anchorBtn, { preferAbove = true } = {}) {
      const btnRect = anchorBtn.getBoundingClientRect();
      const popRect = pop.getBoundingClientRect();
      const vw = win.innerWidth || 1000;
      const vh = win.innerHeight || 700;
      let left = Math.max(8, Math.min(vw - popRect.width - 8, btnRect.right - popRect.width));
      let top;
      if (isFullscreen && (fsEdge === 'left' || fsEdge === 'right')) {
        left = fsEdge === 'right'
          ? Math.max(8, btnRect.left - popRect.width - 8)
          : Math.min(vw - popRect.width - 8, btnRect.right + 8);
        top = Math.max(8, Math.min(vh - popRect.height - 8, btnRect.top + btnRect.height / 2 - popRect.height / 2));
      } else {
        const wantAbove = isFullscreen && fsEdge === 'top' ? false : preferAbove;
        const topAbove = btnRect.top - popRect.height - 8;
        const topBelow = btnRect.bottom + 8;
        top = wantAbove
          ? (topAbove >= 8 ? topAbove : Math.min(vh - popRect.height - 8, topBelow))
          : (topBelow + popRect.height <= vh - 8 ? topBelow : Math.max(8, topAbove));
      }
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(Math.max(8, top))}px`;
    }

    function openToolsPopover(anchorBtn) {
      if (toolsPopEl) {
        closeToolsPopover();
        return;
      }
      closeAllMediaPopovers({ includeAttachedScrub: true });
      anchorBtn.setAttribute('data-active', '1');
      const pop = mark(doc.createElement('div'));
      pop.className = 'aw-video-tools-pop';
      pop.setAttribute('data-aw-wheel-passthrough', '1');
      pop.setAttribute('data-aw-media-drag', '1');
      applyCurrentThemeAttr(pop);
      const isZoomed = videoZoom > 1.01 || Math.abs(videoPanX) > 0.5 || Math.abs(videoPanY) > 0.5;
      const curWaveState = isFullscreen ? fsWaveFloatOpen : videoWaveOpen;
      const curVolPct = Math.round((gainEngine.isMuted() ? 0 : gainEngine.getGain()) * 100);
      const fsExtraHtml = isFullscreen
        ? `
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="fs-loop" data-active="${loopEnabled ? '1' : '0'}">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.loop}<span>循环播放</span></span>
          <span class="aw-media-menu-state">${loopEnabled ? '已开' : '已关'}</span>
        </button>
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="fs-speed" data-active="${playbackRate !== 1 ? '1' : '0'}">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.speed}<span>切换播放倍速</span></span>
          <span class="aw-media-menu-state">${esc(formatRateLabel(playbackRate))}</span>
        </button>
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="fs-vol">
          <span class="aw-media-menu-item-left">${gainEngine.isMuted() ? MEDIA_ICONS.mute : MEDIA_ICONS.volume}<span>音量与静音</span></span>
          <span class="aw-media-menu-state">${curVolPct}%</span>
        </button>
        <div class="aw-media-menu-sep" aria-hidden="true"></div>`
        : '';

      pop.innerHTML = `
        ${fsExtraHtml}
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="wave-toggle" data-active="${curWaveState ? '1' : '0'}" ${hasAudioTrack ? '' : 'disabled'}>
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.waveform}<span>同步音轨波形</span></span>
          <span class="aw-media-menu-state">${hasAudioTrack ? (curWaveState ? '已开' : '已关') : '无音轨'}</span>
        </button>
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="checker" data-active="${videoBackdrop === 'checker' ? '1' : '0'}">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.checker}<span>透明棋盘格底</span></span>
          <span class="aw-media-menu-state">${videoBackdrop === 'checker' ? '已开' : '已关'}</span>
        </button>
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="reset-zoom" data-active="${isZoomed ? '1' : '0'}" ${isZoomed ? '' : 'disabled'}>
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.zoomReset}<span>恢复 1:1 原大小</span></span>
          <span class="aw-media-menu-state">${isZoomed ? `${videoZoom.toFixed(1)}×` : '1.0×'}</span>
        </button>
        <div class="aw-media-menu-sep" aria-hidden="true"></div>
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="copy-frame">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.copy}<span>复制当前帧图片</span></span>
        </button>
        <button type="button" class="aw-media-menu-item" data-aw-vid-act="save-frame">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.download}<span>保存当前帧 PNG</span></span>
        </button>
      `;

      pop.addEventListener('click', (e) => e.stopPropagation());
      pop.addEventListener('pointerdown', (e) => e.stopPropagation());
      pop.querySelector('[data-aw-vid-act="fs-loop"]')?.addEventListener('click', () => {
        loopEnabled = !loopEnabled;
        if (mediaEl) mediaEl.loop = loopEnabled;
        const hasAb = loopA !== null && loopB !== null && loopB > loopA + 0.05;
        hostEl.querySelector('[data-aw-doc-act="vloop"]')?.setAttribute('data-active', loopEnabled || hasAb ? '1' : '0');
        showSeekHudPill(loopEnabled ? '循环播放：已开启' : '循环播放：已关闭');
        closeToolsPopover();
      });
      pop.querySelector('[data-aw-vid-act="fs-speed"]')?.addEventListener('click', () => {
        const nextIdx = (speedIdx + 1) % SPEED_STEPS.length;
        const prevRate = playbackRate;
        speedIdx = nextIdx;
        playbackRate = SPEED_STEPS[speedIdx];
        if (mediaEl) mediaEl.playbackRate = playbackRate;
        const spdBtn = hostEl.querySelector('[data-aw-doc-act="vspeed"]');
        if (spdBtn) {
          animateSpeedRoll(spdBtn, prevRate, playbackRate);
          spdBtn.setAttribute('data-active', playbackRate !== 1 ? '1' : '0');
        }
        showSeekHudPill(`倍速 ${formatRateLabel(playbackRate)}`);
        closeToolsPopover();
      });
      pop.querySelector('[data-aw-vid-act="fs-vol"]')?.addEventListener('click', () => {
        closeToolsPopover({ immediate: true });
        openVolumePopover(anchorBtn);
      });
      pop.querySelector('[data-aw-vid-act="wave-toggle"]')?.addEventListener('click', () => {
        if (isFullscreen) {
          fsWaveFloatOpen = !fsWaveFloatOpen;
          syncFsWaveFloat();
        } else {
          toggleVideoWaveDrawer();
        }
        closeToolsPopover();
      });
      pop.querySelector('[data-aw-vid-act="checker"]')?.addEventListener('click', () => {
        toggleVideoBackdrop();
        closeToolsPopover();
      });
      pop.querySelector('[data-aw-vid-act="reset-zoom"]')?.addEventListener('click', () => {
        resetVideoZoom();
        closeToolsPopover();
      });
      pop.querySelector('[data-aw-vid-act="copy-frame"]')?.addEventListener('click', () => {
        closeToolsPopover();
        void performFrameCapture({ mode: 'copy', triggerBtn: anchorBtn });
      });
      pop.querySelector('[data-aw-vid-act="save-frame"]')?.addEventListener('click', () => {
        closeToolsPopover();
        void performFrameCapture({ mode: 'download' });
      });

      if (isClickMotionActive()) pop.setAttribute('data-aw-pop-open', '1');
      getPopoverPortalHost().appendChild(pop);
      toolsPopEl = pop;
      positionFixedPopover(pop, anchorBtn, { preferAbove: true });
    }

    function openSendMenuPopover(anchorBtn) {
      if (sendMenuPopEl) {
        closeSendMenuPopover();
        return;
      }
      closeAllMediaPopovers({ includeAttachedScrub: true });
      anchorBtn.setAttribute('data-active', '1');
      const pop = mark(doc.createElement('div'));
      pop.className = 'aw-media-more-pop';
      pop.setAttribute('data-aw-wheel-passthrough', '1');
      pop.setAttribute('data-aw-media-drag', '1');
      applyCurrentThemeAttr(pop);

      pop.innerHTML = `
        ${isVideo && isFullscreen ? `<button type="button" class="aw-media-menu-item" data-aw-send-opt="frame"><span class="aw-media-menu-item-left">${MEDIA_ICONS.camera}<span>截取当前帧发给 AI</span></span></button>` : ''}
        <button type="button" class="aw-media-menu-item" data-aw-send-opt="timecode">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.quoteTime}<span>仅发当前时间码</span></span>
        </button>
        <button type="button" class="aw-media-menu-item" data-aw-send-opt="notebook">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.notebook}<span>${isFullscreen ? (fsAnnotPanelOpen ? '收起批注面板' : '打开批注面板') : (annotDrawerOpen ? '收起批注本' : '打开批注本')}</span></span>
        </button>
      `;

      pop.addEventListener('click', (e) => e.stopPropagation());
      pop.addEventListener('pointerdown', (e) => e.stopPropagation());
      pop.querySelector('[data-aw-send-opt="frame"]')?.addEventListener('click', () => {
        closeSendMenuPopover();
        void performFrameCapture({ mode: 'send_ai', triggerBtn: anchorBtn });
      });
      pop.querySelector('[data-aw-send-opt="timecode"]')?.addEventListener('click', () => {
        closeSendMenuPopover();
        void sendTimecodeQuoteToAi({ triggerBtn: hostEl.querySelector(isVideo ? (isFullscreen ? '[data-aw-fs-act="send-ai"]' : '[data-aw-vid-act="capture-ai"]') : '[data-aw-media-act="quote-ai"]') });
      });
      pop.querySelector('[data-aw-send-opt="notebook"]')?.addEventListener('click', () => {
        closeSendMenuPopover();
        if (isFullscreen) {
          setFsAnnotPanelOpen(!fsAnnotPanelOpen);
        } else {
          toggleAnnotDrawer(!annotDrawerOpen);
        }
      });

      if (isClickMotionActive()) pop.setAttribute('data-aw-pop-open', '1');
      getPopoverPortalHost().appendChild(pop);
      sendMenuPopEl = pop;
      positionFixedPopover(pop, anchorBtn, { preferAbove: true });
    }

    function openFsVertScrubPopover(anchorBtn, { forceOpen = false } = {}) {
      if (fsVertScrubOpen && fsVertScrubPopEl && !forceOpen) {
        closeFsVertScrubPopover();
        return;
      }
      closeAllMediaPopovers();
      if (fsVertScrubPopEl) {
        try { fsVertScrubPopEl.remove(); } catch {}
        fsVertScrubPopEl = null;
      }
      const stageEl = hostEl.querySelector('.aw-video-stage');
      if (!stageEl || !isFullscreen) return;

      fsVertScrubOpen = true;
      const isDetached = fsVertScrubMode === 'detached';
      const pop = mark(doc.createElement('div'));
      pop.className = 'aw-fs-vert-scrub-pop';
      pop.setAttribute('data-aw-wheel-passthrough', '1');
      pop.setAttribute('data-aw-media-drag', '1');
      pop.setAttribute('data-detached', isDetached ? '1' : '0');
      pop.setAttribute('data-edge', fsEdge);
      pop.setAttribute('data-drawing-avoid', fsDrawingAvoid ? '1' : '0');
      const dur = getTotalDuration();
      const detachTip = isDetached ? '固定回全屏工具条' : '脱离工具条独立悬浮（可自由拖动位置，不随工具条隐藏）';
      pop.innerHTML = `
        <div class="aw-fs-vert-scrub-resizer" data-aw-scrub-resize="w" title="拖动调整进度条长度（双击恢复默认宽度）" aria-hidden="true"></div>
        <div class="aw-fs-vert-scrub-resizer" data-aw-scrub-resize="e" title="拖动调整进度条长度（双击恢复默认宽度）" aria-hidden="true"></div>
        <div class="aw-fs-vert-scrub-head" data-aw-scrub-drag="1" title="按住此处拖动移动进度条位置">
          <span class="aw-fs-scrub-grip" aria-hidden="true">${MEDIA_ICONS.grip}</span>
          <button type="button" class="aw-media-time-btn aw-fs-time-btn" data-aw-fs-act="vert-time-toggle" title="点击切换时间码 / 帧号">00:00.00 / ${esc(formatTimecode(dur))}</button>
          <div class="aw-fs-scrub-zoom-ctrl" role="group" aria-label="时间轴缩放">
            <button type="button" class="aw-fs-scrub-zoom-btn" data-aw-scrub-zoom="out" disabled title="缩小时间轴（或在进度条上向下滚轮）" aria-label="缩小时间轴">${MEDIA_ICONS.minus}</button>
            <button type="button" class="aw-fs-scrub-zoom-val" data-aw-scrub-zoom="reset" data-zoomed="0" title="时间轴缩放倍率（点击恢复完整视图）">1×</button>
            <button type="button" class="aw-fs-scrub-zoom-btn" data-aw-scrub-zoom="in" title="放大时间轴（或在进度条上向上滚轮）" aria-label="放大时间轴">${MEDIA_ICONS.plus}</button>
          </div>
          <button type="button" class="aw-fs-scrub-detach-btn" data-aw-fs-act="scrub-detach" data-detached="${isDetached ? '1' : '0'}" title="${esc(detachTip)}" aria-label="${esc(detachTip)}">${isDetached ? MEDIA_ICONS.dockBack : MEDIA_ICONS.detachPop}</button>
        </div>
        <div class="aw-media-scrub aw-fs-scrub" data-aw-wheel-passthrough="1" data-aw-media-drag="1" role="slider" aria-label="全屏视频进度条">
          <div class="aw-media-scrub-track">
            <div class="aw-media-scrub-buf"></div>
            <div class="aw-media-scrub-ab" hidden></div>
            <div class="aw-media-scrub-fill"></div>
            <div class="aw-scrub-annot-dots"></div>
            <div class="aw-media-scrub-thumb"></div>
          </div>
        </div>
        ${buildScrubZoomRailHtml({ hideResetPill: true })}
      `;
      pop.addEventListener('click', (e) => e.stopPropagation());
      pop.addEventListener('pointerdown', (e) => e.stopPropagation());
      pop.addEventListener('pointerenter', () => {
        if (fsVertScrubMode === 'attached') {
          fsPointerOverToolbarOrPanel = true;
          clearFsIdleTimer();
          setFsIdleState(false);
        }
      });
      pop.addEventListener('pointerleave', () => {
        if (fsVertScrubMode === 'attached') {
          fsPointerOverToolbarOrPanel = false;
          if (isFullscreen) wakeFullscreenControls();
        }
      });
      pop.querySelector('[data-aw-fs-act="vert-time-toggle"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        timecodeMode = timecodeMode === 'clock' ? 'smpte' : 'clock';
        triggerShortFx(e.currentTarget, 'data-aw-time-flip', '1', 260);
        syncTimeUi();
      });
      pop.querySelector('[data-aw-fs-act="scrub-detach"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        setFsVertScrubMode(fsVertScrubMode === 'detached' ? 'attached' : 'detached');
      });

      // Drag header to move anywhere in stage (auto-detaches seamlessly if dragged from attached state)
      const dragHead = pop.querySelector('[data-aw-scrub-drag="1"]');
      if (dragHead) {
        let sDragging = false;
        let sMoved = false;
        let sStartX = 0;
        let sStartY = 0;
        let sOrigX = 0;
        let sOrigY = 0;
        dragHead.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || e.target?.closest?.('button')) return;
          e.stopPropagation();
          e.preventDefault();
          const sr = stageEl.getBoundingClientRect();
          const pr = pop.getBoundingClientRect();
          sDragging = true;
          sMoved = false;
          sStartX = e.clientX;
          sStartY = e.clientY;
          sOrigX = Math.round(pr.left - sr.left);
          sOrigY = Math.round(pr.top - sr.top);
          try { dragHead.setPointerCapture(e.pointerId); } catch {}
        });
        dragHead.addEventListener('pointermove', (e) => {
          if (!sDragging) return;
          const dx = e.clientX - sStartX;
          const dy = e.clientY - sStartY;
          if (!sMoved && Math.hypot(dx, dy) >= 5) {
            sMoved = true;
            fsVertScrubDragging = true;
            pop.setAttribute('data-dragging', '1');
            if (fsVertScrubMode !== 'detached') {
              fsVertScrubPos = { x: sOrigX, y: sOrigY };
              setFsVertScrubMode('detached', { fromDrag: true });
            }
          }
          if (!sMoved) return;
          const sr = stageEl.getBoundingClientRect();
          const sw = Math.max(260, sr.width || stageEl.clientWidth || 1000);
          const sh = Math.max(180, sr.height || stageEl.clientHeight || 700);
          const pw = pop.offsetWidth || 320;
          const ph = pop.offsetHeight || 74;
          const nx = Math.max(8, Math.min(Math.max(8, sw - pw - 8), sOrigX + dx));
          const ny = Math.max(8, Math.min(Math.max(8, sh - ph - 8), sOrigY + dy));
          fsVertScrubPos = { x: Math.round(nx), y: Math.round(ny) };
          pop.style.left = `${Math.round(nx)}px`;
          pop.style.top = `${Math.round(ny)}px`;
        });
        const endScrubDrag = (e) => {
          if (!sDragging) return;
          const didMove = sMoved;
          sDragging = false;
          sMoved = false;
          fsVertScrubDragging = false;
          pop.setAttribute('data-dragging', '0');
          try { dragHead.releasePointerCapture(e.pointerId); } catch {}
          if (didMove && fsVertScrubMode === 'detached') {
            captureFsVertScrubRatioFromCurrentDom();
            persistFsVertScrubState();
          }
        };
        dragHead.addEventListener('pointerup', endScrubDrag);
        dragHead.addEventListener('pointercancel', endScrubDrag);
      }

      // Left / Right edge width resizing in BOTH attached (free outer edge) and detached modes
      const isResizerAllowed = (dir) => {
        if (fsVertScrubMode === 'detached') return true;
        if (fsEdge === 'left' && dir === 'e') return true;
        if (fsEdge === 'right' && dir === 'w') return true;
        return false;
      };
      pop.querySelectorAll('[data-aw-scrub-resize]').forEach((resizer) => {
        const dir = resizer.getAttribute('data-aw-scrub-resize');
        let rActive = false;
        let rStartX = 0;
        let rOrigX = 0;
        let rOrigW = 0;
        resizer.addEventListener('dblclick', (e) => {
          if (!isResizerAllowed(dir)) return;
          e.stopPropagation();
          e.preventDefault();
          fsVertScrubWidth = null;
          persistFsVertScrubWidth();
          positionFsVertScrubPopover({ animateDock: true });
          syncScrubUi();
          renderScrubAnnotDots();
        });
        resizer.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || !isResizerAllowed(dir)) return;
          e.stopPropagation();
          e.preventDefault();
          pop.removeAttribute('data-aw-pop-open');
          const sr = stageEl.getBoundingClientRect();
          const pr = pop.getBoundingClientRect();
          rActive = true;
          fsVertScrubDragging = true;
          clearFsIdleTimer();
          setFsIdleState(false);
          rStartX = e.clientX;
          rOrigX = Math.round(pr.left - sr.left);
          rOrigW = Math.round(pr.width || pop.offsetWidth || 320);
          pop.setAttribute('data-resizing', '1');
          try { resizer.setPointerCapture(e.pointerId); } catch {}
        });
        resizer.addEventListener('pointermove', (e) => {
          if (!rActive) return;
          const sr = stageEl.getBoundingClientRect();
          const sw = Math.max(260, sr.width || stageEl.clientWidth || 1000);
          const minW = Math.min(260, Math.max(220, sw - 24));
          const capW = fsVertScrubMode === 'detached' ? 1360 : 1280;
          const maxW = Math.max(minW, Math.min(capW, sw - 16));
          const dx = e.clientX - rStartX;
          if (dir === 'w') {
            const anchorRight = rOrigX + rOrigW;
            const nextW = Math.max(minW, Math.min(Math.min(maxW, anchorRight - 8), rOrigW - dx));
            const nextX = anchorRight - nextW;
            fsVertScrubWidth = Math.round(nextW);
            if (fsVertScrubMode === 'detached') {
              fsVertScrubPos = { x: Math.round(nextX), y: fsVertScrubPos?.y ?? Math.round(pop.offsetTop || 12) };
            }
            pop.style.width = `${Math.round(nextW)}px`;
            pop.style.left = `${Math.round(nextX)}px`;
          } else {
            const nextW = Math.max(minW, Math.min(Math.min(maxW, sw - 8 - rOrigX), rOrigW + dx));
            fsVertScrubWidth = Math.round(nextW);
            pop.style.width = `${Math.round(nextW)}px`;
          }
          syncScrubUi();
          renderScrubAnnotDots();
        });
        const endScrubResize = (e) => {
          if (!rActive) return;
          rActive = false;
          fsVertScrubDragging = false;
          pop.setAttribute('data-resizing', '0');
          if (fsVertScrubMode === 'detached') {
            captureFsVertScrubRatioFromCurrentDom();
          }
          persistFsVertScrubState();
          try { resizer.releasePointerCapture(e.pointerId); } catch {}
        };
        resizer.addEventListener('pointerup', endScrubResize);
        resizer.addEventListener('pointercancel', endScrubResize);
      });

      const scrubInPop = pop.querySelector('.aw-fs-scrub');
      if (scrubInPop) bindScrubElement(scrubInPop);
      const zoomRailInPop = pop.querySelector('.aw-scrub-zoom-rail');
      if (zoomRailInPop) bindScrubZoomRail(zoomRailInPop);
      bindScrubZoomButtons(pop);
      if (isClickMotionActive()) {
        pop.setAttribute('data-aw-pop-open', '1');
        setTimeout(() => {
          try { pop.removeAttribute('data-aw-pop-open'); } catch {}
        }, 210);
      }
      stageEl.appendChild(pop);
      fsVertScrubPopEl = pop;
      syncFsVertScrubButtonUi();
      syncTimeUi();
      syncScrubZoomUi();
      syncScrubUi();
      renderScrubAnnotDots();
      cutInspector?.syncTicks?.();
      positionFsVertScrubPopover();
      if (fsVertScrubMode === 'attached') {
        clearFsIdleTimer();
        setFsIdleState(false);
      }
    }

    function openShapeContextMenu(ref, clientX, clientY) {
      closeAllMediaPopovers();
      const pending = getPendingAnnotations();
      const curAnn = pending.find((a) => a.id === ref.annotationId);
      const curAnc = curAnn?.anchors?.find((x) => x.id === ref.anchorId);
      const curShape = curAnc?.shapes?.find((s) => s.id === ref.shapeId);
      if (!curAnn || !curAnc || !curShape) return;

      const pop = mark(doc.createElement('div'));
      pop.className = 'aw-shape-ctx-menu';
      pop.setAttribute('data-aw-wheel-passthrough', '1');
      pop.setAttribute('data-aw-media-drag', '1');
      applyCurrentThemeAttr(pop);

      const assignItemsHtml = pending
        .map((a) => {
          const isCur = a.id === curAnn.id;
          const summary = String(a.note || '').trim().slice(0, 14) || `批注 ${a.seq}`;
          return `<button type="button" class="aw-media-menu-item aw-shape-ctx-subitem" data-aw-ctx-assign="${esc(a.id)}" data-active="${isCur ? '1' : '0'}">
            <span class="aw-media-menu-item-left"><span class="aw-annot-dot-swatch" style="background:${esc(a.color)}"></span><span>#${a.seq} ${esc(summary)}</span></span>
            <span class="aw-media-menu-state">${isCur ? '当前' : ''}</span>
          </button>`;
        })
        .join('');

      pop.innerHTML = `
        <div class="aw-shape-ctx-section">
          <div class="aw-shape-ctx-label">归属批注 ▸</div>
          <div class="aw-shape-ctx-assign-list">
            ${assignItemsHtml}
            <button type="button" class="aw-media-menu-item aw-shape-ctx-subitem" data-aw-ctx-assign="__new__">
              <span class="aw-media-menu-item-left">${MEDIA_ICONS.plus}<span>归入新建批注</span></span>
            </button>
          </div>
        </div>
        <div class="aw-media-menu-sep" aria-hidden="true"></div>
        <div class="aw-shape-ctx-section">
          <div class="aw-shape-ctx-label">修改颜色 ▸</div>
          <div class="aw-shape-ctx-colors">
            ${ANNOT_COLORS.map(
              (hex, i) =>
                `<button type="button" class="aw-annot-color-btn" data-aw-ctx-color="${hex}" data-active="${curShape.color === hex ? '1' : '0'}" style="background:${hex}" title="切换为颜色 ${i + 1}" aria-label="切换为颜色 ${i + 1}"></button>`
            ).join('')}
          </div>
        </div>
        <div class="aw-media-menu-sep" aria-hidden="true"></div>
        <button type="button" class="aw-media-menu-item" data-aw-ctx-act="duplicate">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.copy}<span>复制一份</span></span>
        </button>
        <button type="button" class="aw-media-menu-item aw-media-menu-danger" data-aw-ctx-act="delete">
          <span class="aw-media-menu-item-left">${MEDIA_ICONS.trash}<span>删除此圈选</span></span>
        </button>
      `;

      pop.addEventListener('click', (e) => e.stopPropagation());
      pop.addEventListener('pointerdown', (e) => e.stopPropagation());
      pop.addEventListener('contextmenu', (e) => e.preventDefault());

      pop.querySelectorAll('[data-aw-ctx-assign]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.getAttribute('data-aw-ctx-assign');
          closeShapeContextMenu();
          if (targetId && targetId !== ref.annotationId) {
            reassignShapeToAnnotation(ref, targetId);
          }
        });
      });

      pop.querySelectorAll('[data-aw-ctx-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-aw-ctx-color');
          if (hex) {
            if (curShape.color !== hex) {
              flushPendingTextEdit({ silent: true });
              const beforeSnapshot = captureAnnotationHistoryState();
              curShape.color = hex;
              pushAnnotationHistorySnapshot('修改圈选颜色', beforeSnapshot);
            }
            annotColor = hex;
            drawAnnotOverlay();
            renderAnnotationNotebook();
            schedulePersistAnnotations({ immediate: true });
          }
          closeShapeContextMenu();
        });
      });

      pop.querySelector('[data-aw-ctx-act="duplicate"]')?.addEventListener('click', () => {
        closeShapeContextMenu();
        duplicateShapeByRef(ref);
      });

      pop.querySelector('[data-aw-ctx-act="delete"]')?.addEventListener('click', () => {
        closeShapeContextMenu();
        deleteShapeByRef(ref);
      });

      if (isClickMotionActive()) pop.setAttribute('data-aw-pop-open', '1');
      getPopoverPortalHost().appendChild(pop);
      shapeCtxPopEl = pop;

      const pr = pop.getBoundingClientRect();
      const vw = win.innerWidth || 1000;
      const vh = win.innerHeight || 700;
      const left = Math.max(8, Math.min(vw - pr.width - 8, clientX + 4));
      const top = Math.max(8, Math.min(vh - pr.height - 8, clientY + 4));
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    // ── Video Zoom, Wave Drawer, Backdrop & Fullscreen Cinema Mode ──────────
    function setLoopRange(a, b) {
      if (a === null || b === null) {
        loopA = null;
        loopB = null;
      } else {
        const dur = getTotalDuration();
        loopA = Math.max(0, Math.min(dur || a, a));
        loopB = Math.max(loopA, Math.min(dur || b, b));
      }
      const loopBtn = hostEl.querySelector('[data-aw-doc-act="vloop"]');
      if (loopBtn) {
        const hasAb = loopA !== null && loopB !== null && loopB > loopA + 0.05;
        loopBtn.setAttribute('data-active', loopEnabled || hasAb ? '1' : '0');
        loopBtn.setAttribute('data-ab', hasAb ? '1' : '0');
      }
      waveDeck?.redraw?.();
      syncScrubUi();
    }

    function appendStreamCacheBuster(rawUrl, seq) {
      const s = String(rawUrl || '').trim();
      if (!s || !/^(?:https?:\/\/|\/)/i.test(s)) return s;
      const cleaned = s.replace(/([?&])_r=\d+(&?)/g, (_, sep, trail) => (sep === '?' && trail ? '?' : trail ? sep : ''));
      const joiner = cleaned.includes('?') ? (cleaned.endsWith('?') || cleaned.endsWith('&') ? '' : '&') : '?';
      return `${cleaned}${joiner}_r=${seq}`;
    }

    function hasRecoverableHttpStream() {
      if (!mediaEl || isLiveStream()) return false;
      const src = String(mediaEl.currentSrc || mediaEl.src || curData?.streamUrl || curData?.relStreamUrl || '').trim();
      return /^(?:https?:\/\/|\/)/i.test(src);
    }

    function setSeekingStageAttr(active) {
      seekingUiActive = Boolean(active);
      const stage = hostEl.querySelector('.aw-media-stage');
      if (!stage) return;
      if (seekingUiActive) stage.setAttribute('data-aw-seeking', '1');
      else stage.removeAttribute('data-aw-seeking');
    }

    function showBufferPill(text, { spinner = true, showRetry = false, title = '' } = {}) {
      const pill = hostEl.querySelector('.aw-media-buffer-pill');
      if (!pill) return;
      pill.hidden = false;
      pill.setAttribute('data-interactive', showRetry ? '1' : '0');
      if (title) pill.title = String(title);
      else pill.removeAttribute('title');
      pill.innerHTML = `${spinner ? '<span class="aw-media-buffer-pill-spin" aria-hidden="true"></span>' : ''}<span>${esc(text || (isAudio ? '正在缓冲音频…' : '正在定位画面…'))}</span>${showRetry ? '<button type="button" class="aw-media-buffer-retry" data-aw-media-reload="1">重试加载</button>' : ''}`;
      if (showRetry) {
        pill.querySelector('[data-aw-media-reload="1"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          void recoverStalledMediaStream('manual_retry', { resetAttempts: true });
        });
      }
    }

    function hideBufferPill() {
      clearTimeout(bufferPillDelayTimer);
      bufferPillDelayTimer = null;
      setSeekingStageAttr(false);
      const pill = hostEl.querySelector('.aw-media-buffer-pill');
      if (pill) {
        pill.hidden = true;
        pill.setAttribute('data-interactive', '0');
      }
    }

    function scheduleBufferPill(text) {
      setSeekingStageAttr(true);
      if (manualReloadNeeded || recoveryInFlight) return;
      if (bufferPillDelayTimer) return;
      bufferPillDelayTimer = setTimeout(() => {
        bufferPillDelayTimer = null;
        if (disposed || !mediaEl || recoveryInFlight || manualReloadNeeded) return;
        if (mediaEl.seeking || mediaEl.readyState < 3) {
          showBufferPill(text || (isAudio ? '正在缓冲音频…' : '正在定位画面…'), { spinner: true, showRetry: false });
        }
      }, bufferPillDelayMs);
    }

    function clearSeekWatchdog() {
      clearTimeout(seekWatchdogTimer);
      seekWatchdogTimer = null;
    }

    function stopPlayStallWatchdog() {
      if (playStallCheckTimer) {
        clearInterval(playStallCheckTimer);
        playStallCheckTimer = null;
      }
    }

    function clearDragSeekState() {
      clearTimeout(dragSeekTimer);
      dragSeekTimer = null;
      pendingDragSeekSec = null;
      scrubPreviewSec = null;
      scrubbingActive = false;
    }

    function clearAllMediaWatchdogs() {
      clearSeekWatchdog();
      stopPlayStallWatchdog();
      clearDragSeekState();
      hideBufferPill();
    }

    function armSeekWatchdog(targetSec, delayMs = stallWatchdogMs) {
      if (!hasRecoverableHttpStream()) return;
      clearSeekWatchdog();
      const expectedTarget = targetSec;
      seekWatchdogTimer = setTimeout(() => {
        seekWatchdogTimer = null;
        if (disposed || !mediaEl || scrubbingActive || recoveryInFlight) return;
        if (mediaEl.seeking || mediaEl.readyState < 2) {
          if (lastSeekTargetSec === null && Number.isFinite(expectedTarget)) {
            lastSeekTargetSec = expectedTarget;
          }
          void recoverStalledMediaStream('seek_timeout');
        }
      }, delayMs);
    }

    function getBufferedEndAround(sec) {
      if (!mediaEl || !mediaEl.buffered || !mediaEl.buffered.length) return -1;
      let best = -1;
      for (let i = 0; i < mediaEl.buffered.length; i++) {
        const s = mediaEl.buffered.start(i);
        const e = mediaEl.buffered.end(i);
        if (sec >= s - 0.5 && sec <= e + 0.5) {
          if (e > best) best = e;
        }
      }
      if (best < 0 && mediaEl.buffered.length > 0) {
        best = mediaEl.buffered.end(mediaEl.buffered.length - 1);
      }
      return best;
    }

    function startPlayStallWatchdog() {
      if (!hasRecoverableHttpStream() || playStallCheckTimer) return;
      lastPlayProgressSec = getEffectiveTime();
      lastPlayProgressAt = Date.now();
      lastPlayBufferedEnd = getBufferedEndAround(lastPlayProgressSec);
      playStallCheckTimer = setInterval(() => {
        if (disposed || !mediaEl) {
          stopPlayStallWatchdog();
          return;
        }
        if (mediaEl.paused || mediaEl.ended) {
          stopPlayStallWatchdog();
          return;
        }
        if (scrubbingActive || recoveryInFlight || qualitySwitching) {
          lastPlayProgressAt = Date.now();
          return;
        }
        const cur = getEffectiveTime();
        if (Math.abs(cur - lastPlayProgressSec) >= 0.015) {
          lastPlayProgressSec = cur;
          lastPlayProgressAt = Date.now();
          lastPlayBufferedEnd = getBufferedEndAround(cur);
          recoveryAnchorSec = null;
          if (autoRecoveryAttempts > 0) autoRecoveryAttempts = 0;
          if (manualReloadNeeded) manualReloadNeeded = false;
          hideBufferPill();
          return;
        }
        // Buffer-progress awareness: never abort a healthy buffering stream while bytes are actively arriving!
        const curBufEnd = getBufferedEndAround(cur);
        if (mediaEl.networkState === 2 && curBufEnd > lastPlayBufferedEnd + 0.08) {
          lastPlayBufferedEnd = curBufEnd;
          lastPlayProgressAt = Date.now();
          if (mediaEl.readyState < 3) {
            showBufferPill(isAudio ? '正在缓冲音频…' : '正在缓冲画面…', { spinner: true, showRetry: false });
          }
          return;
        }
        const stalledFor = Date.now() - lastPlayProgressAt;
        if (stalledFor >= bufferPillDelayMs && (mediaEl.seeking || mediaEl.readyState < 3)) {
          showBufferPill(isAudio ? '正在缓冲音频…' : '正在缓冲画面…', { spinner: true, showRetry: false });
        }
        const hardLimit = mediaEl.seeking || mediaEl.readyState < 3 || mediaEl.networkState === 2 ? stallWatchdogMs : stallWatchdogMs + 1500;
        if (stalledFor >= hardLimit) {
          lastPlayProgressAt = Date.now();
          void recoverStalledMediaStream('play_stall', { forcePlay: true });
        }
      }, 450);
    }

    async function probeStreamDiagnostics(streamUrl, { reason = '', errCode = 0, errMsg = '' } = {}) {
      let streamHost = '';
      try {
        streamHost = new URL(streamUrl, win?.location?.href || 'http://127.0.0.1').host;
      } catch {}
      let httpProbe = 'skipped';
      let pillText = '媒体流暂时无法连接';
      if (streamUrl && typeof win?.fetch === 'function') {
        const ac = typeof win.AbortController === 'function' ? new win.AbortController() : null;
        const tm = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, 2500) : null;
        try {
          const resp = await win.fetch(streamUrl, {
            method: 'HEAD',
            cache: 'no-store',
            ...(ac ? { signal: ac.signal } : {}),
          });
          httpProbe = `head_${resp.status}`;
          if (resp.status === 403) {
            pillText = '媒体流鉴权或跨域受限（HTTP 403）';
          } else if (resp.status === 404) {
            pillText = '原媒体文件未找到或已移动（HTTP 404）';
          } else if (resp.status === 409) {
            pillText = '媒体仍在后台准备中，请稍候重试';
          } else if (resp.ok || resp.status === 206) {
            pillText =
              errCode === 4
                ? '媒体流可达但当前解码器拒绝加载'
                : '本地流可达但播放器解码未响应（可重启 AGY 或点重试）';
          } else {
            pillText = `媒体流响应异常（HTTP ${resp.status}）`;
          }
        } catch (fetchErr) {
          const fMsg = String(fetchErr?.name || fetchErr?.message || 'fetch_err').slice(0, 60);
          httpProbe = `head_err:${fMsg}`;
          // Distinguish CORS rejection from unreachable loopback port using an opaque no-cors probe
          try {
            const ac2 = typeof win.AbortController === 'function' ? new win.AbortController() : null;
            const tm2 = ac2 ? setTimeout(() => { try { ac2.abort(); } catch {} }, 2000) : null;
            try {
              const r2 = await win.fetch(streamUrl, {
                method: 'HEAD',
                mode: 'no-cors',
                cache: 'no-store',
                ...(ac2 ? { signal: ac2.signal } : {}),
              });
              if (r2) {
                httpProbe += '|nocors_ok';
                pillText = '本地流跨域校验受限，请点重试加载';
              }
            } finally {
              if (tm2) clearTimeout(tm2);
            }
          } catch {
            httpProbe += '|nocors_err';
            pillText = '本地媒体端口暂不可达（可切换重启插件）';
          }
        } finally {
          if (tm) clearTimeout(tm);
        }
      } else if (errCode) {
        pillText = `媒体流暂时无法连接（错误码 ${errCode}）`;
      }

      const diag = {
        reason: String(reason || ''),
        path: String(curData?.path || ''),
        readyState: Number(mediaEl?.readyState ?? -1),
        networkState: Number(mediaEl?.networkState ?? -1),
        errorCode: Number(errCode || mediaEl?.error?.code || 0),
        errorMessage: String(errMsg || mediaEl?.error?.message || ''),
        httpProbe,
        crossOriginDegraded,
        origin: String(win?.location?.origin || ''),
        streamHost,
      };
      if (typeof opts.onLogMediaDiag === 'function') {
        try {
          void Promise.resolve(opts.onLogMediaDiag(diag)).catch(() => {});
        } catch {}
      }
      const detailTip = `诊断信息：reason=${diag.reason} | http=${diag.httpProbe} | rs=${diag.readyState} | ns=${diag.networkState} | err=${diag.errorCode}${diag.errorMessage ? ` (${diag.errorMessage})` : ''} | corsOff=${diag.crossOriginDegraded ? '1' : '0'}`;
      return { pillText, detailTip, diag };
    }

    async function recoverStalledMediaStream(reason = 'stall', { resetAttempts = false, forcePlay = false } = {}) {
      if (disposed || !mediaEl || !hasRecoverableHttpStream()) return false;
      if (recoveryInFlight) return false;
      if (resetAttempts) {
        autoRecoveryAttempts = 0;
        manualReloadNeeded = false;
      }
      if (autoRecoveryAttempts >= 2) {
        manualReloadNeeded = true;
        stopPlayStallWatchdog();
        try { mediaEl.pause(); } catch {}
        syncPlayBtnUi();
        showBufferPill('媒体流暂时卡住，未能刷新画面', { spinner: false, showRetry: true });
        return false;
      }

      recoveryInFlight = true;
      manualReloadNeeded = false;
      autoRecoveryAttempts += 1;
      totalRecoveryCount += 1;
      const myToken = ++streamRecoverToken;
      clearSeekWatchdog();
      stopPlayStallWatchdog();
      // Preserve pre-stall timestamp across retries so mediaEl.load() resetting currentTime=0 never loses position!
      if (recoveryAnchorSec === null || !Number.isFinite(recoveryAnchorSec)) {
        const snap =
          lastSeekTargetSec !== null && Number.isFinite(lastSeekTargetSec) ? lastSeekTargetSec : getEffectiveTime();
        recoveryAnchorSec = snap;
      }
      const targetSec =
        lastSeekTargetSec !== null && Number.isFinite(lastSeekTargetSec)
          ? lastSeekTargetSec
          : recoveryAnchorSec;
      const wantPlay = Boolean(forcePlay || (!mediaEl.paused && !mediaEl.ended));
      showBufferPill('正在重新连接媒体流…', { spinner: true, showRetry: false });

      let freshSrc = curData?.streamUrl || curData?.relStreamUrl || mediaEl.currentSrc || mediaEl.src || '';
      if (typeof opts.onPollVideoReady === 'function' && curData?.path) {
        try {
          const fresh = await Promise.race([
            opts.onPollVideoReady(curData.path, { quality: activeQuality }),
            new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
          ]);
          if (disposed || myToken !== streamRecoverToken || !mediaEl) {
            recoveryInFlight = false;
            return false;
          }
          if (fresh && fresh.ok && fresh.ready !== false) {
            curData = { ...curData, ...fresh };
            if (fresh.streamUrl || fresh.relStreamUrl) {
              freshSrc = fresh.streamUrl || fresh.relStreamUrl;
            }
          }
        } catch {}
      }

      if (disposed || myToken !== streamRecoverToken || !mediaEl || !freshSrc) {
        recoveryInFlight = false;
        return false;
      }

      // On 2nd recovery attempt (or after a media_error), drop `crossorigin="anonymous"` so any
      // Electron cross-origin / CORS restriction immediately falls back to plain no-CORS streaming.
      if ((autoRecoveryAttempts >= 2 || reason === 'media_error') && mediaEl.hasAttribute('crossorigin')) {
        try {
          mediaEl.removeAttribute('crossorigin');
          mediaEl.crossOrigin = null;
          crossOriginDegraded = true;
        } catch {}
      }

      const bustedUrl = appendStreamCacheBuster(freshSrc, ++streamReloadSeq);
      try { mediaEl.pause(); } catch {}
      syncPlayBtnUi();
      mediaEl.src = bustedUrl;
      mediaEl.load();
      mediaEl.playbackRate = playbackRate;
      mediaEl.loop = loopEnabled;
      gainEngine.setGain(gainEngine.getGain(), mediaEl);

      let loadErrCode = 0;
      let loadErrMsg = '';
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(metaTimer);
          try {
            mediaEl?.removeEventListener?.('loadedmetadata', onMeta);
            mediaEl?.removeEventListener?.('canplay', onMeta);
            mediaEl?.removeEventListener?.('error', onErr);
          } catch {}
          resolve();
        };
        const onMeta = () => finish();
        const onErr = () => {
          loadErrCode = Number(mediaEl?.error?.code || 0);
          loadErrMsg = String(mediaEl?.error?.message || '');
          finish();
        };
        const metaTimer = setTimeout(finish, Math.max(5000, stallWatchdogMs + 2000));
        if (mediaEl.readyState >= 1) {
          finish();
          return;
        }
        mediaEl.addEventListener('loadedmetadata', onMeta, { once: true });
        mediaEl.addEventListener('canplay', onMeta, { once: true });
        mediaEl.addEventListener('error', onErr, { once: true });
      });

      recoveryInFlight = false;
      if (disposed || myToken !== streamRecoverToken || !mediaEl) return false;

      if (mediaEl.readyState < 1) {
        try { mediaEl.pause(); } catch {}
        syncPlayBtnUi();
        if (autoRecoveryAttempts >= 2) {
          manualReloadNeeded = true;
          showBufferPill('媒体流暂时无法连接', { spinner: false, showRetry: true });
          void probeStreamDiagnostics(freshSrc, {
            reason: `${reason}_attempt${autoRecoveryAttempts}`,
            errCode: loadErrCode,
            errMsg: loadErrMsg,
          }).then(({ pillText, detailTip }) => {
            if (!disposed && manualReloadNeeded && mediaEl && mediaEl.readyState < 1) {
              showBufferPill(pillText, { spinner: false, showRetry: true, title: detailTip });
            }
          });
        } else {
          armSeekWatchdog(targetSec, Math.max(stallWatchdogMs, 4000));
        }
        return false;
      }

      const dur = getTotalDuration();
      const latestTarget =
        lastSeekTargetSec !== null && Number.isFinite(lastSeekTargetSec)
          ? lastSeekTargetSec
          : recoveryAnchorSec !== null && Number.isFinite(recoveryAnchorSec)
          ? recoveryAnchorSec
          : targetSec;
      const clamped = dur > 0 ? Math.max(0, Math.min(dur, latestTarget)) : Math.max(0, latestTarget);
      try {
        mediaEl.currentTime = clamped;
      } catch {}
      syncTimeUi();
      syncScrubUi();
      waveDeck?.redraw?.();
      if (isVideo) {
        syncAnnotControlsUi();
        drawAnnotOverlay();
      }
      armSeekWatchdog(clamped, Math.max(stallWatchdogMs + 1500, 4500));
      if (wantPlay) {
        try {
          const p = mediaEl.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
      }
      syncPlayBtnUi();
      return true;
    }

    function seekTo(targetSec, { preferFast = false } = {}) {
      if (!mediaEl) return;
      const dur = getTotalDuration();
      const clamped = dur > 0 ? Math.max(0, Math.min(dur, targetSec)) : Math.max(0, targetSec);
      lastSeekTargetSec = clamped;
      recoveryAnchorSec = clamped;
      if (isVideo && !scrubbingActive) {
        ensureTimeInScrubView(clamped, { mode: 'center' });
      }

      if (isLiveStream()) {
        const localTarget = clamped - liveOffsetSec;
        let inBuffer = false;
        if (localTarget >= 0 && mediaEl.buffered?.length) {
          for (let i = 0; i < mediaEl.buffered.length; i++) {
            if (localTarget >= mediaEl.buffered.start(i) && localTarget <= mediaEl.buffered.end(i)) {
              inBuffer = true;
              break;
            }
          }
        }
        if (inBuffer) {
          mediaEl.currentTime = localTarget;
        } else {
          const wasPlaying = !mediaEl.paused;
          liveOffsetSec = Math.floor(clamped * 100) / 100;
          const baseSrc = curData.streamUrl || curData.relStreamUrl || '';
          const nextSrc = `${baseSrc}${baseSrc.includes('?') ? '&' : '?'}start=${encodeURIComponent(liveOffsetSec.toFixed(2))}`;
          mediaEl.src = nextSrc;
          mediaEl.load();
          mediaEl.playbackRate = playbackRate;
          gainEngine.setGain(gainEngine.getGain(), mediaEl);
          if (wasPlaying) {
            try {
              const p = mediaEl.play();
              if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch {}
          }
        }
      } else {
        if (manualReloadNeeded && !preferFast) {
          void recoverStalledMediaStream('seek_after_stall', { resetAttempts: true });
        } else {
          try {
            if (preferFast && isVideo && typeof mediaEl.fastSeek === 'function') {
              mediaEl.fastSeek(clamped);
            } else {
              mediaEl.currentTime = clamped;
            }
          } catch {
            try {
              mediaEl.currentTime = clamped;
            } catch {}
          }
          if (!preferFast && hasRecoverableHttpStream()) {
            scheduleBufferPill(isAudio ? '正在缓冲音频…' : '正在定位画面…');
            armSeekWatchdog(clamped);
          }
        }
      }
      selectedShapeRef = null;
      syncTimeUi();
      syncScrubUi();
      waveDeck?.redraw?.();
      if (isVideo) {
        syncAnnotControlsUi();
        drawAnnotOverlay();
      }
    }

    function stepVideoFrame(dir) {
      if (!isVideo || !mediaEl) return;
      try { mediaEl.pause(); } catch {}
      const fps = getFps();
      const step = 1 / fps;
      const cur = getEffectiveTime();
      const next = dir > 0 ? cur + step + 0.0005 : Math.max(0, cur - step - 0.0005);
      seekTo(next);
    }

    function togglePlay() {
      if (!mediaEl) return;
      if (mediaEl.paused) {
        if (manualReloadNeeded && hasRecoverableHttpStream()) {
          void recoverStalledMediaStream('play_after_stall', { resetAttempts: true, forcePlay: true });
          return;
        }
        if (loopA !== null && loopB !== null && loopB > loopA + 0.05) {
          const cur = getEffectiveTime();
          if (cur < loopA || cur >= loopB - 0.03) seekTo(loopA);
        }
        if (viewMode === 'spectrum') gainEngine.ensureSpectrumReady(mediaEl);
        gainEngine.setGain(gainEngine.getGain(), mediaEl);
        const p = mediaEl.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
        startPlayStallWatchdog();
      } else {
        mediaEl.pause();
      }
    }

    function isMediaUiControlVisible(el) {
      if (!el || !el.isConnected) return false;
      if (el.closest?.('[hidden]')) return false;
      if (isFullscreen && el.closest?.('.aw-video-controls-dock')) return false;
      const tb = el.closest?.('.aw-fs-toolbar');
      if (tb) {
        if (tb.hidden || tb.getAttribute('data-collapsed') === '1') return false;
        const isVert = tb.getAttribute('data-orientation') === 'vertical';
        if (isVert && (el.closest?.('.aw-fs-scrub-wrap') || el.classList?.contains('aw-fs-time-btn'))) {
          return false;
        }
        if (tb.getAttribute('data-scrub-detached') === '1' && el.closest?.('.aw-fs-scrub-wrap')) {
          return false;
        }
      }
      return true;
    }

    function syncTimeUi() {
      const btns = hostEl.querySelectorAll('.aw-media-time-btn');
      if (!btns.length) return;
      let anyVisible = false;
      for (let i = 0; i < btns.length; i++) {
        if (isMediaUiControlVisible(btns[i])) {
          anyVisible = true;
          break;
        }
      }
      if (!anyVisible) return;
      const cur = getEffectiveTime();
      const dur = getTotalDuration();
      let labelText = '';
      if (isVideo && timecodeMode === 'smpte') {
        const { smpte, frameNo } = formatSmpteFrame(cur, getFps());
        labelText = `${smpte} · #${frameNo}`;
      } else {
        const showHours = dur >= 3600;
        labelText = `${formatTimecode(cur, { showHours })} / ${formatTimecode(dur, { showHours })}`;
      }
      btns.forEach((btn) => {
        if (!isMediaUiControlVisible(btn)) return;
        if (btn.textContent !== labelText) btn.textContent = labelText;
      });
    }

    function syncPlayBtnUi() {
      if (!mediaEl) return;
      const playing = !mediaEl.paused && !mediaEl.ended;
      const hkHint =
        mediaShortcutsEnabled && mediaPlayPauseHotkey
          ? ` (${Shared?.formatMediaHotkeyLabel ? Shared.formatMediaHotkeyLabel(mediaPlayPauseHotkey) : mediaPlayPauseHotkey})`
          : '';
      const titleText = playing ? `暂停${hkHint}` : `播放${hkHint}`;
      hostEl.querySelectorAll('[data-aw-media-act="play"], [data-aw-fs-act="play"]').forEach((playBtn) => {
        playBtn.setAttribute('data-playing', playing ? '1' : '0');
        playBtn.innerHTML = playing ? MEDIA_ICONS.pause : MEDIA_ICONS.play;
        playBtn.title = titleText;
      });
    }

    function buildScrubZoomRailHtml({ hideResetPill = false } = {}) {
      return `
        <div class="aw-scrub-zoom-rail" data-aw-wheel-passthrough="1" data-aw-media-drag="1" hidden>
          <span class="aw-scrub-zoom-edge" data-aw-zoom-edge="start">00:00.00</span>
          <div class="aw-scrub-zoom-track" data-aw-zoom-track="1" title="拖动滑块平移时间轴，拖动两端圆点缩放，双击恢复完整视图">
            <div class="aw-scrub-zoom-dots"></div>
            <div class="aw-scrub-zoom-playhead"></div>
            <div class="aw-scrub-zoom-thumb" data-aw-zoom-drag="pan">
              <span class="aw-scrub-zoom-handle aw-scrub-zoom-handle-l" data-aw-zoom-drag="left" title="向左或向右拖动缩放时间轴左边界"></span>
              <span class="aw-scrub-zoom-handle aw-scrub-zoom-handle-r" data-aw-zoom-drag="right" title="向左或向右拖动缩放时间轴右边界"></span>
            </div>
          </div>
          <span class="aw-scrub-zoom-edge" data-aw-zoom-edge="end">00:00.00</span>
          ${hideResetPill ? '' : '<button type="button" class="aw-scrub-zoom-reset-pill" data-aw-scrub-zoom="reset" title="点击恢复 1× 完整时间轴">1×</button>'}
        </div>`;
    }

    function getMaxScrubZoom() {
      const dur = getTotalDuration();
      if (!Number.isFinite(dur) || dur <= 0) return 12;
      return Math.max(12, Math.min(80, Math.ceil(dur / 1.5)));
    }

    function getScrubViewWindow() {
      const dur = getTotalDuration();
      const maxZ = getMaxScrubZoom();
      const zoom = Math.max(1, Math.min(maxZ, Number(scrubZoom) || 1));
      const spanNorm = 1 / zoom;
      const startNorm = zoom <= 1.001 ? 0 : Math.max(0, Math.min(1 - spanNorm, Number(scrubViewStart) || 0));
      const endNorm = Math.min(1, startNorm + spanNorm);
      return {
        zoom,
        startNorm,
        endNorm,
        spanNorm,
        startSec: startNorm * dur,
        endSec: endNorm * dur,
        dur,
      };
    }

    function formatScrubZoomLabel(z) {
      const n = Math.max(1, Number(z) || 1);
      if (n <= 1.02) return '1×';
      if (n < 10) return `${n.toFixed(1).replace(/\.0$/, '')}×`;
      return `${Math.round(n)}×`;
    }

    let lastScrubZoomRailVisible = false;

    function syncScrubZoomUi({ keepRailOpen = false } = {}) {
      if (!isVideo) return;
      const w = getScrubViewWindow();
      const isZoomed = w.zoom > 1.01;
      const showRail = isZoomed || Boolean(keepRailOpen);
      const zoomLabel = formatScrubZoomLabel(w.zoom);
      const maxZ = getMaxScrubZoom();

      hostEl.querySelectorAll('[data-aw-scrub-zoom="out"]').forEach((btn) => {
        btn.disabled = !isZoomed;
      });
      hostEl.querySelectorAll('[data-aw-scrub-zoom="in"]').forEach((btn) => {
        btn.disabled = w.zoom >= maxZ - 0.05;
      });
      hostEl.querySelectorAll('[data-aw-scrub-zoom="reset"]').forEach((btn) => {
        btn.textContent = zoomLabel;
        btn.setAttribute('data-zoomed', isZoomed ? '1' : '0');
        if (btn.classList.contains('aw-fs-horiz-zoom-pill')) {
          btn.hidden = !isZoomed;
        }
      });

      hostEl.querySelectorAll('.aw-scrub-zoom-rail').forEach((rail) => {
        rail.hidden = !showRail;
        const startEl = rail.querySelector('[data-aw-zoom-edge="start"]');
        const endEl = rail.querySelector('[data-aw-zoom-edge="end"]');
        if (startEl) startEl.textContent = formatTimecode(w.startSec);
        if (endEl) endEl.textContent = formatTimecode(w.endSec);
        const thumb = rail.querySelector('.aw-scrub-zoom-thumb');
        if (thumb) {
          const leftPct = w.startNorm * 100;
          const widthPct = Math.max(4, w.spanNorm * 100);
          thumb.style.left = `${Math.min(100 - widthPct, leftPct).toFixed(2)}%`;
          thumb.style.width = `${widthPct.toFixed(2)}%`;
        }
      });

      if (showRail !== lastScrubZoomRailVisible) {
        lastScrubZoomRailVisible = showRail;
        if (fsVertScrubOpen && fsVertScrubPopEl && !fsVertScrubDragging) {
          positionFsVertScrubPopover();
        }
      }
    }

    function setScrubViewWindow(nextZoom, nextStartNorm, { keepRailOpen = false } = {}) {
      if (!isVideo) return;
      const maxZ = getMaxScrubZoom();
      const rawZ = Number(nextZoom) || 1;
      const clampedZ = !keepRailOpen && rawZ < 1.04 ? 1 : Math.max(1, Math.min(maxZ, rawZ));
      scrubZoom = clampedZ;
      if (scrubZoom <= 1.001) {
        scrubZoom = 1;
        scrubViewStart = 0;
      } else {
        const span = 1 / scrubZoom;
        scrubViewStart = Math.max(0, Math.min(1 - span, Number(nextStartNorm) || 0));
      }
      syncScrubZoomUi({ keepRailOpen });
      syncScrubUi();
      renderScrubAnnotDots();
      cutInspector?.syncTicks?.();
    }

    function zoomScrubAroundNorm(factor, anchorNormInView = null) {
      if (!isVideo) return;
      const prev = getScrubViewWindow();
      let anchor = anchorNormInView;
      if (!Number.isFinite(anchor)) {
        const curNorm = prev.dur > 0 ? Math.max(0, Math.min(1, getEffectiveTime() / prev.dur)) : 0;
        if (curNorm >= prev.startNorm && curNorm <= prev.endNorm && prev.spanNorm > 0) {
          anchor = (curNorm - prev.startNorm) / prev.spanNorm;
        } else {
          anchor = 0.5;
        }
      }
      anchor = Math.max(0, Math.min(1, anchor));
      const focusNorm = prev.startNorm + anchor * prev.spanNorm;
      const rawNextZ = prev.zoom * factor;
      const nextZ = rawNextZ < 1.04 ? 1 : Math.min(getMaxScrubZoom(), rawNextZ);
      const nextSpan = 1 / nextZ;
      const nextStart = focusNorm - anchor * nextSpan;
      setScrubViewWindow(nextZ, nextStart);
    }

    function resetScrubZoom() {
      if (!isVideo) return;
      setScrubViewWindow(1, 0);
    }

    function ensureTimeInScrubView(targetSec, { mode = 'center' } = {}) {
      if (!isVideo || scrubZoom <= 1.01) return;
      const w = getScrubViewWindow();
      if (w.dur <= 0) return;
      const norm = Math.max(0, Math.min(1, targetSec / w.dur));
      if (mode === 'page') {
        if (norm < w.startNorm || norm > w.startNorm + w.spanNorm * 0.94) {
          const nextStart = Math.max(0, Math.min(1 - w.spanNorm, norm - w.spanNorm * 0.12));
          setScrubViewWindow(w.zoom, nextStart);
        }
        return;
      }
      const pad = w.spanNorm * 0.04;
      if (norm < w.startNorm + pad || norm > w.endNorm - pad) {
        const nextStart = Math.max(0, Math.min(1 - w.spanNorm, norm - w.spanNorm * 0.5));
        setScrubViewWindow(w.zoom, nextStart);
      }
    }

    function bindScrubZoomButtons(containerEl) {
      if (!containerEl) return;
      containerEl.querySelectorAll('[data-aw-scrub-zoom]').forEach((btn) => {
        if (btn.__awScrubZoomBtnBound) return;
        btn.__awScrubZoomBtnBound = true;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const act = btn.getAttribute('data-aw-scrub-zoom');
          if (act === 'in') {
            zoomScrubAroundNorm(1.65, null);
          } else if (act === 'out') {
            zoomScrubAroundNorm(1 / 1.65, null);
          } else if (act === 'reset') {
            resetScrubZoom();
          }
          triggerShortFx(btn, 'data-aw-zoom-fx', '1', 180);
        });
      });
    }

    function bindScrubZoomRail(railEl) {
      if (!railEl || railEl.__awZoomRailBound) return;
      railEl.__awZoomRailBound = true;
      const trackEl = railEl.querySelector('[data-aw-zoom-track="1"]');
      if (!trackEl) return;

      let dragMode = ''; // 'pan' | 'left' | 'right'
      let startX = 0;
      let origStart = 0;
      let origEnd = 1;

      const onPointerDown = (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        const r = trackEl.getBoundingClientRect();
        if (r.width <= 0) return;
        const w = getScrubViewWindow();
        const handleEl = e.target?.closest?.('[data-aw-zoom-drag]');
        const modeAttr = handleEl?.getAttribute?.('data-aw-zoom-drag') || '';
        startX = e.clientX;
        origStart = w.startNorm;
        origEnd = w.endNorm;
        if (modeAttr === 'left' || modeAttr === 'right' || modeAttr === 'pan') {
          dragMode = modeAttr;
        } else {
          // Clicked directly on the minimap track outside thumb: jump viewport centered at click, then allow immediate drag pan
          const clickNorm = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          const nextStart = Math.max(0, Math.min(1 - w.spanNorm, clickNorm - w.spanNorm / 2));
          setScrubViewWindow(w.zoom, nextStart, { keepRailOpen: true });
          dragMode = 'pan';
          origStart = nextStart;
          origEnd = nextStart + w.spanNorm;
        }
        railEl.setAttribute('data-dragging', '1');
        try { trackEl.setPointerCapture(e.pointerId); } catch {}
      };

      const onPointerMove = (e) => {
        if (!dragMode) return;
        const r = trackEl.getBoundingClientRect();
        if (r.width <= 0) return;
        const dxNorm = (e.clientX - startX) / r.width;
        const minSpan = 1 / getMaxScrubZoom();
        if (dragMode === 'pan') {
          const span = Math.max(minSpan, origEnd - origStart);
          const nextStart = Math.max(0, Math.min(1 - span, origStart + dxNorm));
          setScrubViewWindow(1 / span, nextStart, { keepRailOpen: true });
        } else if (dragMode === 'left') {
          const nextStart = Math.max(0, Math.min(origEnd - minSpan, origStart + dxNorm));
          const span = Math.max(minSpan, Math.min(1, origEnd - nextStart));
          setScrubViewWindow(1 / span, nextStart, { keepRailOpen: true });
        } else if (dragMode === 'right') {
          const nextEnd = Math.min(1, Math.max(origStart + minSpan, origEnd + dxNorm));
          const span = Math.max(minSpan, Math.min(1, nextEnd - origStart));
          setScrubViewWindow(1 / span, origStart, { keepRailOpen: true });
        }
      };

      const endDrag = (e) => {
        if (!dragMode) return;
        dragMode = '';
        railEl.setAttribute('data-dragging', '0');
        try { trackEl.releasePointerCapture(e.pointerId); } catch {}
        if (scrubZoom <= 1.03) {
          resetScrubZoom();
        } else {
          syncScrubZoomUi({ keepRailOpen: false });
        }
      };

      trackEl.addEventListener('pointerdown', onPointerDown);
      trackEl.addEventListener('pointermove', onPointerMove);
      trackEl.addEventListener('pointerup', endDrag);
      trackEl.addEventListener('pointercancel', endDrag);
      trackEl.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        resetScrubZoom();
      });
      railEl.addEventListener(
        'wheel',
        (e) => {
          if (getTotalDuration() <= 0) return;
          e.preventDefault();
          e.stopPropagation();
          const w = getScrubViewWindow();
          const usePan = Math.abs(e.deltaX) > Math.abs(e.deltaY) || (e.shiftKey && w.zoom > 1.01);
          if (usePan && w.zoom > 1.01) {
            const rawD = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            setScrubViewWindow(w.zoom, w.startNorm + rawD * 0.0012 * w.spanNorm);
            return;
          }
          const r = trackEl.getBoundingClientRect();
          const globalNorm = r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0.5;
          const anchorInView = w.spanNorm > 0 ? Math.max(0, Math.min(1, (globalNorm - w.startNorm) / w.spanNorm)) : 0.5;
          const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
          zoomScrubAroundNorm(factor, anchorInView);
        },
        { passive: false }
      );
      bindScrubZoomButtons(railEl);
    }

    function renderScrubAnnotDots() {
      if (!isVideo) return;
      const wraps = hostEl.querySelectorAll('.aw-scrub-annot-dots');
      const miniDotWraps = hostEl.querySelectorAll('.aw-scrub-zoom-dots');
      if (!wraps.length && !miniDotWraps.length) return;
      const dur = getTotalDuration();
      const w = getScrubViewWindow();
      const pins = getAllPendingPins();
      const html = !pins.length || dur <= 0
        ? ''
        : pins
            .map((p) => {
              const rawPct = ((p.timeSec / dur - w.startNorm) / w.spanNorm) * 100;
              if (rawPct < -1.5 || rawPct > 101.5) return '';
              const pct = Math.max(0.6, Math.min(99.4, rawPct));
              const tip = `#${p.seq} ${p.note ? `${p.note.slice(0, 28)} · ` : ''}${formatTimecode(p.timeSec)}`;
              return `<button type="button" class="aw-scrub-annot-dot" style="left:${pct.toFixed(2)}%;--aw-pin-color:${esc(p.color)}" data-aw-pin-ann="${esc(p.annotationId)}" data-aw-pin-anc="${esc(p.anchorId)}" title="${esc(tip)}" aria-label="${esc(tip)}"></button>`;
            })
            .filter(Boolean)
            .join('');
      wraps.forEach((dotsWrap) => {
        dotsWrap.innerHTML = html;
        dotsWrap.querySelectorAll('.aw-scrub-annot-dot').forEach((dot) => {
          dot.addEventListener('pointerdown', (e) => e.stopPropagation());
          dot.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(dot, 'data-aw-dot-pulse', '1', 420);
            jumpToAnnotationAnchor(dot.getAttribute('data-aw-pin-ann'), dot.getAttribute('data-aw-pin-anc'));
          });
        });
      });
      if (miniDotWraps.length) {
        const miniHtml = !pins.length || dur <= 0
          ? ''
          : pins
              .map((p) => {
                const gPct = Math.max(0.5, Math.min(99.5, (p.timeSec / dur) * 100));
                return `<span class="aw-scrub-zoom-mini-dot" style="left:${gPct.toFixed(2)}%;background:${esc(p.color)}"></span>`;
              })
              .join('');
        miniDotWraps.forEach((mw) => {
          mw.innerHTML = miniHtml;
        });
      }
    }

    function syncScrubUi() {
      if (!isVideo) return;
      const scrubs = hostEl.querySelectorAll('.aw-media-scrub');
      if (!scrubs.length) return;
      const visibleScrubs = [];
      scrubs.forEach((s) => {
        if (isMediaUiControlVisible(s)) visibleScrubs.push(s);
      });
      const visiblePlayheads = [];
      hostEl.querySelectorAll('.aw-scrub-zoom-playhead').forEach((ph) => {
        if (isMediaUiControlVisible(ph)) visiblePlayheads.push(ph);
      });
      if (!visibleScrubs.length && !visiblePlayheads.length) return;

      const dur = getTotalDuration();
      const cur = getEffectiveTime();
      const w = getScrubViewWindow();
      const curNorm = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
      const rawPct = dur > 0 ? ((curNorm - w.startNorm) / w.spanNorm) * 100 : 0;
      const clampedFillPct = Math.max(0, Math.min(100, rawPct));
      const fillStr = `${clampedFillPct.toFixed(2)}%`;
      const thumbOp = rawPct >= -1 && rawPct <= 101 ? '1' : '0';
      const endBufNorm =
        mediaEl?.buffered?.length && dur > 0
          ? Math.max(0, Math.min(1, ((isLiveStream() ? liveOffsetSec : 0) + mediaEl.buffered.end(mediaEl.buffered.length - 1)) / dur))
          : null;
      const endBufPct = endBufNorm !== null ? Math.max(0, Math.min(100, ((endBufNorm - w.startNorm) / w.spanNorm) * 100)) : null;
      const bufStr = endBufPct !== null ? `${endBufPct.toFixed(2)}%` : '';
      const hasAb = loopA !== null && loopB !== null && dur > 0 && loopB > loopA + 0.05;
      visibleScrubs.forEach((scrub) => {
        const fill = scrub.querySelector('.aw-media-scrub-fill');
        const thumb = scrub.querySelector('.aw-media-scrub-thumb');
        const bufEl = scrub.querySelector('.aw-media-scrub-buf');
        const abEl = scrub.querySelector('.aw-media-scrub-ab');
        if (fill && scrub.__awLastFill !== fillStr) {
          fill.style.width = fillStr;
          scrub.__awLastFill = fillStr;
        }
        if (thumb) {
          if (scrub.__awLastThumbLeft !== fillStr) {
            thumb.style.left = fillStr;
            scrub.__awLastThumbLeft = fillStr;
          }
          if (scrub.__awLastThumbOp !== thumbOp) {
            thumb.style.opacity = thumbOp;
            scrub.__awLastThumbOp = thumbOp;
          }
        }
        if (bufEl && endBufPct !== null && scrub.__awLastBuf !== bufStr) {
          bufEl.style.width = bufStr;
          scrub.__awLastBuf = bufStr;
        }
        if (abEl) {
          if (hasAb) {
            const abStartNorm = Math.max(w.startNorm, loopA / dur);
            const abEndNorm = Math.min(w.endNorm, loopB / dur);
            if (abEndNorm > abStartNorm) {
              const abL = `${(((abStartNorm - w.startNorm) / w.spanNorm) * 100).toFixed(2)}%`;
              const abW = `${Math.max(0.5, ((abEndNorm - abStartNorm) / w.spanNorm) * 100).toFixed(2)}%`;
              const abKey = `${abL}|${abW}`;
              if (scrub.__awLastAb !== abKey) {
                abEl.hidden = false;
                abEl.style.left = abL;
                abEl.style.width = abW;
                scrub.__awLastAb = abKey;
              }
            } else if (scrub.__awLastAb !== 'hidden') {
              abEl.hidden = true;
              scrub.__awLastAb = 'hidden';
            }
          } else if (scrub.__awLastAb !== 'hidden') {
            abEl.hidden = true;
            scrub.__awLastAb = 'hidden';
          }
        }
      });
      const phLeft = `${(curNorm * 100).toFixed(2)}%`;
      visiblePlayheads.forEach((ph) => {
        if (ph.__awLastLeft !== phLeft) {
          ph.style.left = phLeft;
          ph.__awLastLeft = phLeft;
        }
      });
    }

    function bindScrubElement(scrubEl) {
      if (!scrubEl || scrubEl.__awScrubBound) return;
      scrubEl.__awScrubBound = true;
      let scrubbing = false;
      let scrubStartX = 0;
      let scrubMoved = false;
      let lastDragSeekAt = 0;
      const scrubClientToTime = (clientX) => {
        const r = scrubEl.getBoundingClientRect();
        const ratio = r.width > 0 ? Math.max(0, Math.min(1, (clientX - r.left) / r.width)) : 0;
        const w = getScrubViewWindow();
        return (w.startNorm + ratio * w.spanNorm) * w.dur;
      };
      const flushCoalescedDragSeek = () => {
        dragSeekTimer = null;
        if (!scrubbing || pendingDragSeekSec === null) return;
        if (mediaEl?.seeking && Date.now() - lastDragSeekAt < 260) {
          dragSeekTimer = setTimeout(flushCoalescedDragSeek, 70);
          return;
        }
        const target = pendingDragSeekSec;
        pendingDragSeekSec = null;
        lastDragSeekAt = Date.now();
        seekTo(target, { preferFast: true });
      };
      scrubEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target?.closest?.('.aw-scrub-annot-dot')) return;
        e.stopPropagation();
        e.preventDefault();
        scrubbing = true;
        scrubbingActive = true;
        scrubStartX = e.clientX;
        scrubMoved = false;
        scrubPreviewSec = null;
        pendingDragSeekSec = null;
        clearTimeout(dragSeekTimer);
        dragSeekTimer = null;
        try { scrubEl.setPointerCapture(e.pointerId); } catch {}
        lastDragSeekAt = Date.now();
        seekTo(scrubClientToTime(e.clientX));
      });
      scrubEl.addEventListener('pointermove', (e) => {
        const dur = getTotalDuration();
        if (dur > 0) {
          const t = scrubClientToTime(e.clientX);
          showSpriteHoverPreview(t, e.clientX, scrubEl.getBoundingClientRect());
          if (scrubbing) {
            if (!scrubMoved && Math.abs(e.clientX - scrubStartX) < 3) return;
            scrubMoved = true;
            scrubPreviewSec = t;
            pendingDragSeekSec = t;
            syncTimeUi();
            syncScrubUi();
            waveDeck?.redraw?.();
            const elapsed = Date.now() - lastDragSeekAt;
            if (!mediaEl?.seeking && elapsed >= 90) {
              clearTimeout(dragSeekTimer);
              dragSeekTimer = null;
              flushCoalescedDragSeek();
            } else if (!dragSeekTimer) {
              dragSeekTimer = setTimeout(flushCoalescedDragSeek, Math.max(40, 90 - elapsed));
            }
          }
        }
      });
      const endScrub = (e) => {
        if (!scrubbing) return;
        scrubbing = false;
        scrubbingActive = false;
        clearTimeout(dragSeekTimer);
        dragSeekTimer = null;
        const wasMoved = scrubMoved;
        const finalTarget = pendingDragSeekSec !== null ? pendingDragSeekSec : scrubPreviewSec;
        pendingDragSeekSec = null;
        scrubPreviewSec = null;
        scrubMoved = false;
        try { scrubEl.releasePointerCapture(e.pointerId); } catch {}
        if (wasMoved && Number.isFinite(finalTarget)) {
          seekTo(finalTarget);
        }
      };
      scrubEl.addEventListener('pointerup', endScrub);
      scrubEl.addEventListener('pointercancel', endScrub);
      scrubEl.addEventListener('pointerleave', () => {
        if (!scrubbing) hideSpriteHoverPreview();
      });
      scrubEl.addEventListener(
        'wheel',
        (e) => {
          const dur = getTotalDuration();
          if (dur <= 0) return;
          e.preventDefault();
          e.stopPropagation();
          const w = getScrubViewWindow();
          const usePan = Math.abs(e.deltaX) > Math.abs(e.deltaY) || (e.shiftKey && w.zoom > 1.01);
          if (usePan && w.zoom > 1.01) {
            const rawD = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            setScrubViewWindow(w.zoom, w.startNorm + rawD * 0.0012 * w.spanNorm);
          } else {
            const r = scrubEl.getBoundingClientRect();
            const ratio = r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0.5;
            const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
            zoomScrubAroundNorm(factor, ratio);
          }
          showSpriteHoverPreview(scrubClientToTime(e.clientX), e.clientX, scrubEl.getBoundingClientRect());
        },
        { passive: false }
      );
    }

    function resetVideoZoom() {
      const wasZoomed = videoZoom > 1.01 || Math.abs(videoPanX) > 0.5 || Math.abs(videoPanY) > 0.5;
      videoZoom = 1;
      videoPanX = 0;
      videoPanY = 0;
      if (wasZoomed && mediaEl && isClickMotionActive()) {
        mediaEl.style.transition = 'transform 340ms cubic-bezier(0.22, 1.24, 0.36, 1)';
        triggerRefocusReticle();
        setTimeout(() => {
          if (mediaEl) mediaEl.style.transition = '';
        }, 360);
      }
      applyVideoZoomTransform();
    }

    function zoomVideoAtClientPoint(nextZoomRaw, clientX, clientY) {
      const frame = hostEl.querySelector('.aw-video-frame');
      if (!isVideo || !mediaEl || !frame) return;
      const oldZoom = videoZoom;
      const clamped = nextZoomRaw < 1.04 ? 1 : Math.min(5.0, Math.max(1, nextZoomRaw));
      if (clamped <= 1.01) {
        videoZoom = 1;
        videoPanX = 0;
        videoPanY = 0;
      } else {
        const fr = frame.getBoundingClientRect();
        const cx = fr.left + fr.width / 2;
        const cy = fr.top + fr.height / 2;
        const mx = Number.isFinite(clientX) ? clientX - cx : 0;
        const my = Number.isFinite(clientY) ? clientY - cy : 0;
        const ratio = clamped / Math.max(0.01, oldZoom);
        videoPanX = mx - (mx - videoPanX) * ratio;
        videoPanY = my - (my - videoPanY) * ratio;
        videoZoom = clamped;
      }
      applyVideoZoomTransform();
    }

    function applyVideoZoomTransform() {
      if (!isVideo || !mediaEl) return;
      const frame = hostEl.querySelector('.aw-video-frame');
      if (videoZoom <= 1.01) {
        videoZoom = 1;
        videoPanX = 0;
        videoPanY = 0;
        mediaEl.style.transform = '';
      } else {
        const maxX = ((frame?.clientWidth || 400) * (videoZoom - 1)) / 2;
        const maxY = ((frame?.clientHeight || 260) * (videoZoom - 1)) / 2;
        videoPanX = Math.max(-maxX, Math.min(maxX, videoPanX));
        videoPanY = Math.max(-maxY, Math.min(maxY, videoPanY));
        mediaEl.style.transform = `translate(${videoPanX.toFixed(1)}px, ${videoPanY.toFixed(1)}px) scale(${videoZoom.toFixed(3)})`;
      }
      const isZoomedOrPanned = videoZoom > 1.01 || Math.abs(videoPanX) > 0.5 || Math.abs(videoPanY) > 0.5;
      const zoomBadge = hostEl.querySelector('[data-aw-vid-zoom-reset="1"]');
      if (zoomBadge) {
        zoomBadge.hidden = !isZoomedOrPanned;
        zoomBadge.innerHTML = `${MEDIA_ICONS.zoomReset}<span>1:1 复原 (${videoZoom.toFixed(1)}×)</span>`;
      }
      if (frame) {
        frame.setAttribute('data-zoomed', isZoomedOrPanned ? '1' : '0');
      }
      drawAnnotOverlay();
      if (isFullscreen && fsInlineOpen) {
        positionFsInlineNote({ useCustomIfSet: true });
      }
    }

    function toggleVideoWaveDrawer() {
      if (!isVideo || !hasAudioTrack) return;
      videoWaveOpen = !videoWaveOpen;
      const myToken = ++waveDrawerAnimToken;
      writeLsPref(win, LS_VIDEO_WAVE_PREF_KEY, videoWaveOpen ? 'open' : 'closed');
      hostEl.querySelector('.aw-video-stage')?.setAttribute('data-wave-open', videoWaveOpen ? '1' : '0');
      const drawer = hostEl.querySelector('.aw-video-wave-drawer');
      const dur = getTotalDuration();
      const originNorm = dur > 0 ? getEffectiveTime() / dur : 0.5;
      if (videoWaveOpen) {
        if (drawer) {
          drawer.removeAttribute('data-aw-fold');
          drawer.hidden = false;
          if (isClickMotionActive()) {
            drawer.removeAttribute('data-aw-unfold');
            try { void drawer.offsetWidth; } catch {}
            drawer.setAttribute('data-aw-unfold', '1');
          }
        }
        if (!waveform && !waveformEmpty) void fetchWaveformAsync();
        requestAnimationFrame(() => {
          if (disposed || waveDrawerAnimToken !== myToken) return;
          if (isClickMotionActive()) {
            waveDeck?.triggerRevealWave?.(originNorm);
          } else {
            waveDeck?.redraw?.();
          }
          if (mediaEl && !mediaEl.paused && !mediaEl.ended) {
            waveDeck?.startAnim?.();
          }
        });
      } else {
        if (drawer) {
          if (isClickMotionActive() && !drawer.hidden) {
            waveDeck?.triggerCollapseWave?.(originNorm);
            drawer.removeAttribute('data-aw-unfold');
            drawer.removeAttribute('data-aw-fold');
            try { void drawer.offsetWidth; } catch {}
            drawer.setAttribute('data-aw-fold', '1');
            setTimeout(() => {
              if (disposed || waveDrawerAnimToken !== myToken || videoWaveOpen) return;
              drawer.removeAttribute('data-aw-fold');
              drawer.hidden = true;
              requestAnimationFrame(() => drawAnnotOverlay());
            }, 260);
          } else {
            drawer.removeAttribute('data-aw-unfold');
            drawer.removeAttribute('data-aw-fold');
            drawer.hidden = true;
          }
        }
      }
      requestAnimationFrame(() => drawAnnotOverlay());
    }

    function toggleVideoBackdrop() {
      if (!isVideo) return;
      videoBackdrop = videoBackdrop === 'checker' ? 'dark' : 'checker';
      hostEl.querySelector('.aw-video-frame')?.setAttribute('data-backdrop', videoBackdrop);
      triggerCheckerDiagonalReveal();
    }

    // ── Fullscreen Dual-Layer Mode (4-Edge Compact Toolbar + Independent Panel + Inline Note) ──
    function saveFsPositionPref() {
      try {
        writeLsPref(
          win,
          LS_FS_STRIP_POS_KEY,
          JSON.stringify({ edge: fsEdge, offset: Number(fsOffset.toFixed(3)) })
        );
      } catch {}
    }

    function clearFsIdleTimer() {
      if (fsIdleTimer) {
        clearTimeout(fsIdleTimer);
        fsIdleTimer = null;
      }
    }

    function setFsIdleState(idle) {
      fsIdleHidden = Boolean(idle);
      if (fsIdleHidden) fsTopbarRevealed = false;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      if (stageEl) {
        if (isFullscreen && fsIdleHidden) stageEl.setAttribute('data-aw-fs-idle', '1');
        else stageEl.removeAttribute('data-aw-fs-idle');
        stageEl.setAttribute('data-aw-fs-topbar', isFullscreen && fsTopbarRevealed && fsEdge !== 'top' && !fsIdleHidden ? '1' : '0');
      }
      if (toolbarEl) {
        toolbarEl.setAttribute(
          'data-idle',
          isFullscreen && fsIdleHidden && !fsStripPinned && !fsToolbarCollapsed ? '1' : '0'
        );
      }
    }

    function canAutoFadeFsToolbar() {
      if (!isFullscreen) return false;
      if (fsStripPinned || fsToolbarCollapsed || fsToolbarDragging) return false;
      if (fsAnnotPanelOpen || fsInlineOpen || annotMode || fsPointerOverToolbarOrPanel) return false;
      if (volPopOpen || toolsPopEl || sendMenuPopEl || shapeCtxPopEl) return false;
      if (fsVertScrubOpen && fsVertScrubMode === 'attached') return false;
      if (!mediaEl || mediaEl.paused || mediaEl.ended) return false;
      return true;
    }

    function wakeFullscreenControls() {
      if (!isFullscreen) return;
      setFsIdleState(false);
      clearFsIdleTimer();
      if (!canAutoFadeFsToolbar()) return;
      fsIdleTimer = setTimeout(() => {
        fsIdleTimer = null;
        if (!disposed && canAutoFadeFsToolbar()) {
          setFsIdleState(true);
        }
      }, FS_IDLE_HIDE_MS);
    }

    function setFsDrawingAvoid(avoid, { includePanel = true } = {}) {
      fsDrawingAvoid = Boolean(avoid);
      const val = fsDrawingAvoid && isFullscreen ? '1' : '0';
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      const paletteEl = hostEl.querySelector('.aw-fs-draw-palette');
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      if (toolbarEl) toolbarEl.setAttribute('data-drawing-avoid', val);
      if (paletteEl) paletteEl.setAttribute('data-drawing-avoid', val);
      if (panelEl) panelEl.setAttribute('data-drawing-avoid', includePanel ? val : '0');
      if (fsVertScrubPopEl) fsVertScrubPopEl.setAttribute('data-drawing-avoid', val);
    }

    function positionFsToolbar({ animateSnap = false } = {}) {
      if (!isVideo || !isFullscreen || fsToolbarDragging) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      if (!stageEl || !toolbarEl || toolbarEl.hidden) return;

      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(240, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);
      const isHoriz = fsEdge === 'bottom' || fsEdge === 'top';
      toolbarEl.setAttribute('data-edge', fsEdge);
      toolbarEl.setAttribute('data-orientation', isHoriz ? 'horizontal' : 'vertical');
      toolbarEl.setAttribute('data-collapsed', fsToolbarCollapsed ? '1' : '0');
      toolbarEl.style.transform = '';

      const tbW = toolbarEl.offsetWidth || (fsToolbarCollapsed ? (isHoriz ? 104 : 16) : (isHoriz ? Math.min(stageW - 24, 720) : 48));
      const tbH = toolbarEl.offsetHeight || (fsToolbarCollapsed ? (isHoriz ? 16 : 104) : (isHoriz ? 44 : Math.min(stageH - 24, 420)));

      let left = 12;
      let top = 12;
      if (fsEdge === 'bottom') {
        left = Math.max(12, Math.min(Math.max(12, stageW - tbW - 12), stageW * fsOffset - tbW / 2));
        top = fsToolbarCollapsed ? Math.max(0, stageH - tbH) : Math.max(12, stageH - tbH - 10);
      } else if (fsEdge === 'top') {
        left = Math.max(12, Math.min(Math.max(12, stageW - tbW - 12), stageW * fsOffset - tbW / 2));
        top = fsToolbarCollapsed ? 0 : 10;
      } else if (fsEdge === 'left') {
        left = fsToolbarCollapsed ? 0 : 10;
        top = Math.max(12, Math.min(Math.max(12, stageH - tbH - 12), stageH * fsOffset - tbH / 2));
      } else {
        left = fsToolbarCollapsed ? Math.max(0, stageW - tbW) : Math.max(12, stageW - tbW - 10);
        top = Math.max(12, Math.min(Math.max(12, stageH - tbH - 12), stageH * fsOffset - tbH / 2));
      }

      if (animateSnap && isClickMotionActive()) {
        toolbarEl.setAttribute('data-aw-snap', '1');
        clearTimeout(toolbarEl.__awSnapTimer);
        toolbarEl.__awSnapTimer = setTimeout(() => {
          toolbarEl.__awSnapTimer = null;
          try { toolbarEl.removeAttribute('data-aw-snap'); } catch {}
        }, 240);
      } else {
        toolbarEl.removeAttribute('data-aw-snap');
      }

      toolbarEl.style.left = `${Math.round(left)}px`;
      toolbarEl.style.top = `${Math.round(top)}px`;
    }

    function positionFsDrawPalette() {
      if (!isVideo || !isFullscreen) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      const paletteEl = hostEl.querySelector('.aw-fs-draw-palette');
      if (!stageEl || !paletteEl) return;
      if (!annotMode) {
        paletteEl.hidden = true;
        return;
      }
      paletteEl.hidden = false;
      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(240, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);
      const tbRect = toolbarEl && !toolbarEl.hidden ? toolbarEl.getBoundingClientRect() : null;
      const tbLeft = tbRect ? tbRect.left - sr.left : 12;
      const tbTop = tbRect ? tbRect.top - sr.top : stageH - 54;
      const tbW = tbRect ? tbRect.width : 300;
      const tbH = tbRect ? tbRect.height : 44;

      const isHoriz = fsEdge === 'bottom' || fsEdge === 'top';
      paletteEl.setAttribute('data-orientation', isHoriz ? 'horizontal' : 'vertical');
      const pW = paletteEl.offsetWidth || (isHoriz ? 340 : 44);
      const pH = paletteEl.offsetHeight || (isHoriz ? 38 : 300);

      let left = 12;
      let top = 12;
      if (fsEdge === 'bottom') {
        left = tbLeft + tbW / 2 - pW / 2;
        top = tbTop - pH - 8;
      } else if (fsEdge === 'top') {
        left = tbLeft + tbW / 2 - pW / 2;
        top = tbTop + tbH + 8;
      } else if (fsEdge === 'left') {
        left = tbLeft + tbW + 8;
        top = tbTop + tbH / 2 - pH / 2;
      } else {
        left = tbLeft - pW - 8;
        top = tbTop + tbH / 2 - pH / 2;
      }

      left = Math.max(12, Math.min(Math.max(12, stageW - pW - 12), left));
      top = Math.max(12, Math.min(Math.max(12, stageH - pH - 12), top));
      paletteEl.style.left = `${Math.round(left)}px`;
      paletteEl.style.top = `${Math.round(top)}px`;
    }

    function ensureAnnotNoteMirror() {
      if (annotNoteMirrorEl && annotNoteMirrorEl.isConnected) return annotNoteMirrorEl;
      if (!doc?.body) return null;
      const m = mark(doc.createElement('div'));
      m.className = 'aw-annot-note-mirror';
      m.setAttribute('aria-hidden', 'true');
      m.style.cssText =
        'position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;z-index:-1;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;box-sizing:border-box;overflow:hidden;';
      doc.body.appendChild(m);
      annotNoteMirrorEl = m;
      return m;
    }

    function syncAnnotTextareaHeight(ta) {
      if (!ta || !ta.isConnected || ta.__awComposing) return;
      const isInline = ta.classList.contains('aw-fs-inline-input');
      const inFsPanel = Boolean(ta.closest?.('.aw-fs-annot-panel'));
      const minH = isInline ? 30 : 32;
      const maxH = isInline ? 108 : inFsPanel ? 240 : 148;
      const w = ta.offsetWidth || ta.clientWidth || 0;
      if (w < 24) {
        ta.style.height = `${minH}px`;
        ta.style.overflowY = 'hidden';
        return;
      }
      const mirror = ensureAnnotNoteMirror();
      if (!mirror) return;
      const cs = win?.getComputedStyle?.(ta);
      if (cs) {
        mirror.style.width = `${w}px`;
        mirror.style.fontFamily = cs.fontFamily;
        mirror.style.fontSize = cs.fontSize;
        mirror.style.fontWeight = cs.fontWeight;
        mirror.style.lineHeight = cs.lineHeight;
        mirror.style.letterSpacing = cs.letterSpacing;
        mirror.style.paddingTop = cs.paddingTop;
        mirror.style.paddingBottom = cs.paddingBottom;
        mirror.style.paddingLeft = cs.paddingLeft;
        mirror.style.paddingRight = cs.paddingRight;
        mirror.style.borderTopWidth = cs.borderTopWidth;
        mirror.style.borderBottomWidth = cs.borderBottomWidth;
        mirror.style.borderLeftWidth = cs.borderLeftWidth;
        mirror.style.borderRightWidth = cs.borderRightWidth;
        mirror.style.borderStyle = 'solid';
      } else {
        mirror.style.width = `${w}px`;
      }
      const val = String(ta.value || '');
      mirror.textContent = val ? (val.endsWith('\n') ? `${val} ` : val) : ' ';
      const measured = Math.ceil(mirror.scrollHeight || minH);
      const nextH = Math.max(minH, Math.min(maxH, measured));
      ta.style.height = `${nextH}px`;
      ta.style.overflowY = measured > maxH ? 'auto' : 'hidden';
    }

    function syncAllAnnotTextareaHeights() {
      if (disposed) return;
      hostEl.querySelectorAll('.aw-annot-card-note, .aw-fs-inline-input').forEach((ta) => {
        syncAnnotTextareaHeight(ta);
      });
    }

    function captureFsAnnotPanelRatioFromCurrentDom() {
      if (!fsAnnotPanelPos) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      if (!stageEl || !panelEl) return;
      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(240, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);
      const pW = panelEl.offsetWidth || fsAnnotPanelSize?.w || Math.min(368, stageW - 24);
      const pH = panelEl.offsetHeight || fsAnnotPanelSize?.h || Math.min(stageH * 0.56, stageH - 96);
      fsAnnotPanelPosRatio = computeStageRatioPos(fsAnnotPanelPos.x, fsAnnotPanelPos.y, pW, pH, stageW, stageH, 8);
    }

    function saveFsPanelSizePref() {
      const rx = clampUnitRatio(fsAnnotPanelPosRatio?.rx);
      const ry = clampUnitRatio(fsAnnotPanelPosRatio?.ry);
      const w = fsAnnotPanelSize && Number.isFinite(fsAnnotPanelSize.w) ? Math.round(fsAnnotPanelSize.w) : null;
      const h = fsAnnotPanelSize && Number.isFinite(fsAnnotPanelSize.h) ? Math.round(fsAnnotPanelSize.h) : null;
      const layoutPayload = rx === null && ry === null && w === null && h === null ? null : { rx, ry, w, h };
      try {
        if (fsAnnotPanelSize) {
          writeLsPref(win, LS_FS_PANEL_SIZE_KEY, JSON.stringify(fsAnnotPanelSize));
        } else {
          win?.localStorage?.removeItem?.(LS_FS_PANEL_SIZE_KEY);
        }
        if (rx !== null && ry !== null) {
          writeLsPref(win, LS_FS_PANEL_POS_KEY, JSON.stringify({ rx, ry }));
        } else {
          win?.localStorage?.removeItem?.(LS_FS_PANEL_POS_KEY);
        }
      } catch {}
      if (typeof opts.onUpdateFullscreenPrefs === 'function') {
        opts.onUpdateFullscreenPrefs({ videoFullscreenAnnotPanelLayout: layoutPayload });
      }
    }

    function updateFsAnnotPanelFreeCorner(panelEl, x, pW, stageW) {
      if (!panelEl) return;
      const cx = x + pW / 2;
      panelEl.setAttribute('data-free-corner', cx >= stageW / 2 ? 'sw' : 'se');
    }

    function positionFsAnnotPanel({ clampOnly = false, animateReset = false } = {}) {
      if (!isVideo || !isFullscreen || fsAnnotPanelResizing) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      if (!stageEl || !panelEl || panelEl.hidden) return;
      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(240, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);

      const minW = Math.min(300, Math.max(220, stageW - 16));
      const maxW = Math.max(minW, Math.min(760, stageW - 16));
      const minH = Math.min(190, Math.max(140, stageH - 16));
      const maxH = Math.max(minH, Math.min(stageH - 16, Math.round(stageH * 0.86)));

      if (fsAnnotPanelSize) {
        const clampedW = Math.max(minW, Math.min(maxW, Math.round(fsAnnotPanelSize.w)));
        const clampedH = Math.max(minH, Math.min(maxH, Math.round(fsAnnotPanelSize.h)));
        panelEl.style.width = `${clampedW}px`;
        panelEl.style.height = `${clampedH}px`;
        panelEl.style.maxHeight = `${maxH}px`;
        panelEl.setAttribute('data-resized', '1');
      } else {
        panelEl.style.width = '';
        panelEl.style.height = '';
        panelEl.style.maxHeight = '';
        panelEl.setAttribute('data-resized', '0');
      }

      const pW = panelEl.offsetWidth || (fsAnnotPanelSize ? Math.min(maxW, fsAnnotPanelSize.w) : Math.min(368, stageW - 24));
      const pH = panelEl.offsetHeight || (fsAnnotPanelSize ? Math.min(maxH, fsAnnotPanelSize.h) : Math.min(stageH * 0.56, stageH - 96));

      let x;
      let y;
      if (fsAnnotPanelPosRatio) {
        const projected = projectStageRatioPos(fsAnnotPanelPosRatio, pW, pH, stageW, stageH, 8);
        x = projected.x;
        y = projected.y;
      } else if (fsAnnotPanelPos) {
        x = fsAnnotPanelPos.x;
        y = fsAnnotPanelPos.y;
      } else if (!clampOnly) {
        if (fsEdge === 'right') {
          x = 16;
          y = 56;
        } else if (fsEdge === 'left') {
          x = stageW - pW - 16;
          y = 56;
        } else if (fsEdge === 'top') {
          x = stageW - pW - 16;
          y = stageH - pH - 16;
        } else {
          x = stageW - pW - 16;
          y = 56;
        }
      } else {
        x = stageW - pW - 16;
        y = 56;
      }
      x = Math.max(8, Math.min(Math.max(8, stageW - pW - 8), x));
      y = Math.max(8, Math.min(Math.max(8, stageH - pH - 8), y));
      if (fsAnnotPanelPos || fsAnnotPanelPosRatio) fsAnnotPanelPos = { x: Math.round(x), y: Math.round(y) };
      if (animateReset && isClickMotionActive()) {
        panelEl.setAttribute('data-aw-panel-reset', '1');
        clearTimeout(panelEl.__awResetTimer);
        panelEl.__awResetTimer = setTimeout(() => {
          panelEl.__awResetTimer = null;
          try { panelEl.removeAttribute('data-aw-panel-reset'); } catch {}
        }, 220);
      }
      updateFsAnnotPanelFreeCorner(panelEl, x, pW, stageW);
      panelEl.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      requestAnimationFrame(() => syncAllAnnotTextareaHeights());
    }

    function mountNotebookIntoFullscreenPanel() {
      const notebook = hostEl.querySelector('.aw-annot-notebook');
      const panelBody = hostEl.querySelector('.aw-fs-annot-panel-body');
      if (notebook && panelBody && notebook.parentElement !== panelBody) {
        panelBody.appendChild(notebook);
      }
      if (notebook) {
        notebook.removeAttribute('data-aw-fold');
        notebook.removeAttribute('data-aw-unfold');
        notebook.hidden = false;
      }
    }

    function restoreNotebookToDock() {
      const notebook = hostEl.querySelector('.aw-annot-notebook');
      const dock = hostEl.querySelector('.aw-video-controls-dock');
      const metaStrip = dock?.querySelector('.aw-video-meta-strip');
      if (notebook && dock && notebook.parentElement !== dock) {
        if (metaStrip) dock.insertBefore(notebook, metaStrip);
        else dock.appendChild(notebook);
      }
      if (notebook) {
        notebook.removeAttribute('data-aw-fold');
        notebook.removeAttribute('data-aw-unfold');
        notebook.hidden = !annotDrawerOpen;
      }
    }

    function syncFsWaveFloat() {
      if (!isVideo) return;
      const waveDrawer = hostEl.querySelector('.aw-video-wave-drawer');
      const floatHost = hostEl.querySelector('.aw-fs-wave-float');
      const dock = hostEl.querySelector('.aw-video-controls-dock');
      if (!waveDrawer) return;
      if (isFullscreen) {
        if (floatHost && waveDrawer.parentElement !== floatHost) {
          floatHost.appendChild(waveDrawer);
        }
        if (floatHost) {
          floatHost.hidden = !(fsWaveFloatOpen && hasAudioTrack);
          floatHost.setAttribute('data-edge', fsEdge);
        }
        waveDrawer.removeAttribute('data-aw-fold');
        waveDrawer.removeAttribute('data-aw-unfold');
        waveDrawer.hidden = !(fsWaveFloatOpen && hasAudioTrack);
        if (fsWaveFloatOpen && hasAudioTrack && !waveform && !waveformEmpty) {
          void fetchWaveformAsync();
        }
      } else {
        if (floatHost) floatHost.hidden = true;
        if (dock && waveDrawer.parentElement !== dock) {
          const transport = dock.querySelector('.aw-media-transport');
          if (transport) dock.insertBefore(waveDrawer, transport);
          else dock.appendChild(waveDrawer);
        }
        waveDrawer.hidden = !videoWaveOpen;
      }
      requestAnimationFrame(() => {
        waveDeck?.redraw?.();
        if (mediaEl && !mediaEl.paused && !mediaEl.ended) {
          waveDeck?.startAnim?.();
        }
      });
    }

    function setFsAnnotPanelOpen(nextOpen, { immediate = false } = {}) {
      if (!isVideo) return;
      const want = Boolean(nextOpen) && isFullscreen;
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const myToken = ++fsPanelAnimToken;
      fsAnnotPanelOpen = want;
      if (stageEl) stageEl.setAttribute('data-aw-fs-panel', want ? 'open' : 'closed');
      if (!panelEl) {
        syncFsToolbarUi();
        return;
      }
      if (want) {
        mountNotebookIntoFullscreenPanel();
        renderAnnotationNotebook();
        panelEl.removeAttribute('data-aw-panel-out');
        panelEl.hidden = false;
        positionFsAnnotPanel({ clampOnly: false });
        if (!immediate && isClickMotionActive()) {
          panelEl.removeAttribute('data-aw-panel-in');
          try { void panelEl.offsetWidth; } catch {}
          panelEl.setAttribute('data-aw-panel-in', '1');
        }
        clearFsIdleTimer();
        setFsIdleState(false);
      } else {
        if (!immediate && isClickMotionActive() && !panelEl.hidden) {
          panelEl.removeAttribute('data-aw-panel-in');
          panelEl.removeAttribute('data-aw-panel-out');
          try { void panelEl.offsetWidth; } catch {}
          panelEl.setAttribute('data-aw-panel-out', '1');
          setTimeout(() => {
            if (disposed || fsPanelAnimToken !== myToken || fsAnnotPanelOpen) return;
            panelEl.removeAttribute('data-aw-panel-out');
            panelEl.hidden = true;
          }, 200);
        } else {
          panelEl.removeAttribute('data-aw-panel-in');
          panelEl.removeAttribute('data-aw-panel-out');
          panelEl.hidden = true;
        }
        if (isFullscreen) wakeFullscreenControls();
      }
      syncFsToolbarUi();
    }

    function setFsToolbarCollapsed(nextCollapsed, { persist = false } = {}) {
      const want = Boolean(nextCollapsed);
      const changed = fsToolbarCollapsed !== want;
      fsToolbarCollapsed = want;
      if (persist) {
        fsToolbarCollapsedPref = want;
      }
      if (want) closeAllMediaPopovers({ includeAttachedScrub: true });
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      if (changed && toolbarEl && isClickMotionActive()) {
        triggerShortFx(toolbarEl, 'data-aw-tb-fx', want ? 'collapse' : 'expand', 240);
      }
      syncFsToolbarUi();
      if (isFullscreen) {
        positionFsToolbar();
        positionFsDrawPalette();
        if (fsVertScrubOpen) positionFsVertScrubPopover();
        if (fsInlineOpen) positionFsInlineNote({ useCustomIfSet: true });
        wakeFullscreenControls();
      }
      if (persist && typeof opts.onUpdateFullscreenPrefs === 'function') {
        opts.onUpdateFullscreenPrefs({ videoFullscreenToolbarCollapsed: want });
      }
    }

    function setFsToolbarEdge(nextEdge, nextOffset, { persist = true, animateSnap = false } = {}) {
      fsEdge = normalizeFsEdge(nextEdge);
      fsControlMode = fsEdge === 'left' || fsEdge === 'right' ? 'side_strip' : 'bottom_bar';
      if (nextOffset !== undefined) fsOffset = normalizeFsOffset(nextOffset);
      const isHoriz = fsEdge === 'bottom' || fsEdge === 'top';
      if (isHoriz && fsVertScrubOpen && fsVertScrubMode === 'attached') {
        closeFsVertScrubPopover({ immediate: true });
      }
      saveFsPositionPref();
      syncFsToolbarUi();
      if (isFullscreen) {
        positionFsToolbar({ animateSnap });
        positionFsDrawPalette();
        if (fsVertScrubOpen) positionFsVertScrubPopover();
        if (!fsAnnotPanelPos) positionFsAnnotPanel({ clampOnly: false });
        if (fsInlineOpen) positionFsInlineNote({ useCustomIfSet: true });
        syncFsWaveFloat();
      }
      if (persist && typeof opts.onUpdateFullscreenPrefs === 'function') {
        opts.onUpdateFullscreenPrefs({
          videoFullscreenStripSide: fsEdge,
          videoFullscreenStripOffset: Number(fsOffset.toFixed(3)),
          videoFullscreenControlMode: fsControlMode,
        });
      }
    }

    function toggleFsStripPin(nextVal) {
      fsStripPinned = typeof nextVal === 'boolean' ? nextVal : !fsStripPinned;
      syncFsToolbarUi();
      if (fsStripPinned) {
        clearFsIdleTimer();
        setFsIdleState(false);
      } else if (isFullscreen) {
        wakeFullscreenControls();
      }
      if (typeof opts.onUpdateFullscreenPrefs === 'function') {
        opts.onUpdateFullscreenPrefs({ videoFullscreenStripPinned: fsStripPinned });
      }
    }

    function computeShapeStageBounds(shape) {
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const frameEl = hostEl.querySelector('.aw-video-frame');
      const canvasEl = hostEl.querySelector('.aw-video-annot-canvas');
      if (!stageEl || !frameEl || !mediaEl || !shape) return null;
      const contentRect = computeRenderedVideoContentRect(mediaEl, frameEl, curData?.videoMeta || curData);
      if (!contentRect.width || !contentRect.height) return null;
      const b = getShapeNormalizedBounds(shape);
      const refRect = canvasEl && !canvasEl.hidden ? canvasEl.getBoundingClientRect() : frameEl.getBoundingClientRect();
      const stageRect = stageEl.getBoundingClientRect();
      const offX = refRect.left - stageRect.left;
      const offY = refRect.top - stageRect.top;
      const left = offX + contentRect.left + b.x1 * contentRect.width;
      const top = offY + contentRect.top + b.y1 * contentRect.height;
      const right = offX + contentRect.left + b.x2 * contentRect.width;
      const bottom = offY + contentRect.top + b.y2 * contentRect.height;
      return {
        left,
        top,
        right,
        bottom,
        cx: (left + right) / 2,
        cy: (top + bottom) / 2,
      };
    }

    function positionFsInlineNote({ useCustomIfSet = true } = {}) {
      if (!isVideo || !isFullscreen || !fsInlineOpen) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const inlineEl = hostEl.querySelector('.aw-fs-inline-note');
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      if (!stageEl || !inlineEl) return;

      const sr = stageEl.getBoundingClientRect();
      const stageW = Math.max(240, sr.width || stageEl.clientWidth || win.innerWidth || 1000);
      const stageH = Math.max(180, sr.height || stageEl.clientHeight || win.innerHeight || 700);

      // Flicker-free measurement of card dimensions
      const wasHidden = inlineEl.hidden;
      if (wasHidden) {
        inlineEl.style.visibility = 'hidden';
        inlineEl.hidden = false;
      }
      const cardW = inlineEl.offsetWidth || Math.min(304, stageW - 24);
      const cardH = inlineEl.offsetHeight || 82;
      if (wasHidden) {
        inlineEl.style.visibility = '';
      }

      let chosenX;
      let chosenY;
      if (useCustomIfSet && fsInlineCustomPos) {
        chosenX = fsInlineCustomPos.x;
        chosenY = fsInlineCustomPos.y;
      } else {
        // Compute stage safe area avoiding the active expanded fullscreen toolbar
        let safeL = 12;
        let safeT = 12;
        let safeR = stageW - 12;
        let safeB = stageH - 12;
        if (toolbarEl && !toolbarEl.hidden && !fsToolbarCollapsed) {
          const tr = toolbarEl.getBoundingClientRect();
          const tbW = tr.width || 48;
          const tbH = tr.height || 44;
          if (fsEdge === 'bottom') safeB = Math.max(safeT + cardH, stageH - (tbH + 10 + 14));
          else if (fsEdge === 'top') safeT = Math.min(safeB - cardH, tbH + 10 + 14);
          else if (fsEdge === 'left') safeL = Math.min(safeR - cardW, tbW + 10 + 14);
          else if (fsEdge === 'right') safeR = Math.max(safeL + cardW, stageW - (tbW + 10 + 14));
        }

        const ann = fsInlineRef ? annotations.find((a) => a.id === fsInlineRef.annotationId) : null;
        const anc = ann?.anchors?.find((x) => x.id === fsInlineRef?.anchorId);
        const shape = anc?.shapes?.find((s) => s.id === fsInlineRef?.shapeId);
        const B = shape ? computeShapeStageBounds(shape) : null;

        if (B) {
          const gap = 12;
          const clampX = (v) => Math.max(safeL, Math.min(Math.max(safeL, safeR - cardW), v));
          const clampY = (v) => Math.max(safeT, Math.min(Math.max(safeT, safeB - cardH), v));
          const fitsSafe = (x, y) =>
            x >= safeL - 0.5 && x + cardW <= safeR + 0.5 && y >= safeT - 0.5 && y + cardH <= safeB + 0.5;
          const candidates = [
            { x: clampX(B.cx - cardW / 2), y: B.bottom + gap }, // 1. Below
            { x: clampX(B.cx - cardW / 2), y: B.top - gap - cardH }, // 2. Above
            { x: B.right + gap, y: clampY(B.cy - cardH / 2) }, // 3. Right
            { x: B.left - gap - cardW, y: clampY(B.cy - cardH / 2) }, // 4. Left
          ];
          const picked = candidates.find((c) => fitsSafe(c.x, c.y)) || {
            // 5. Full-frame interior bottom-right fallback
            x: Math.min(B.right - cardW - 12, safeR - cardW),
            y: Math.min(B.bottom - cardH - 12, safeB - cardH),
          };
          chosenX = picked.x;
          chosenY = picked.y;
        } else {
          chosenX = (safeL + safeR - cardW) / 2;
          chosenY = (safeT + safeB - cardH) / 2;
        }
      }

      const finalX = Math.max(8, Math.min(Math.max(8, stageW - cardW - 8), chosenX));
      const finalY = Math.max(8, Math.min(Math.max(8, stageH - cardH - 8), chosenY));
      fsInlinePos = { x: finalX, y: finalY };
      if (fsInlineCustomPos) fsInlineCustomPos = { x: finalX, y: finalY };
      inlineEl.style.transform = `translate3d(${Math.round(finalX)}px, ${Math.round(finalY)}px, 0)`;
    }

    function openFsInlineNote({ annotationId, anchorId, shapeId, focusInput = true } = {}) {
      if (!isVideo || !isFullscreen) return;
      const inlineEl = hostEl.querySelector('.aw-fs-inline-note');
      if (!inlineEl) return;
      const ann = annotations.find((a) => a.id === annotationId && a.status !== 'sent');
      const anc = ann?.anchors?.find((x) => x.id === anchorId);
      if (!ann || !anc) return;

      fsInlineAnimToken += 1;
      fsInlineOpen = true;
      fsInlineRef = { annotationId: ann.id, anchorId: anc.id, shapeId: shapeId || '' };
      fsInlineCustomPos = null;
      selectedAnnotationId = ann.id;

      const dotEl = inlineEl.querySelector('.aw-fs-inline-dot');
      const metaEl = inlineEl.querySelector('.aw-fs-inline-meta');
      const inputEl = inlineEl.querySelector('.aw-fs-inline-input');
      if (dotEl) dotEl.style.background = ann.color || ANNOT_COLORS[0];
      if (metaEl) metaEl.textContent = `#${ann.seq} · ${formatTimecode(anc.timeSec)}`;
      if (inputEl) inputEl.value = String(ann.note || '');

      inlineEl.removeAttribute('data-aw-inline-out');
      inlineEl.hidden = false;
      if (inputEl) syncAnnotTextareaHeight(inputEl);
      positionFsInlineNote({ useCustomIfSet: false });
      if (isClickMotionActive()) {
        inlineEl.removeAttribute('data-aw-inline-in');
        try { void inlineEl.offsetWidth; } catch {}
        inlineEl.setAttribute('data-aw-inline-in', '1');
      }
      clearFsIdleTimer();
      setFsIdleState(false);

      if (focusInput && inputEl) {
        requestAnimationFrame(() => {
          if (disposed || !fsInlineOpen) return;
          try {
            inputEl.focus({ preventScroll: true });
            inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
          } catch {}
        });
      }
    }

    function closeFsInlineNote({ immediate = false, returnFocus = false } = {}) {
      const inlineEl = hostEl.querySelector('.aw-fs-inline-note');
      const myToken = ++fsInlineAnimToken;
      fsInlineOpen = false;
      fsInlineRef = null;
      fsInlineCustomPos = null;
      if (inlineEl) {
        if (!immediate && isClickMotionActive() && !inlineEl.hidden) {
          inlineEl.removeAttribute('data-aw-inline-in');
          inlineEl.removeAttribute('data-aw-inline-out');
          try { void inlineEl.offsetWidth; } catch {}
          inlineEl.setAttribute('data-aw-inline-out', '1');
          setTimeout(() => {
            if (disposed || fsInlineAnimToken !== myToken || fsInlineOpen) return;
            inlineEl.removeAttribute('data-aw-inline-out');
            inlineEl.hidden = true;
          }, 160);
        } else {
          inlineEl.removeAttribute('data-aw-inline-in');
          inlineEl.removeAttribute('data-aw-inline-out');
          inlineEl.hidden = true;
        }
      }
      if (returnFocus) {
        try { hostEl.querySelector('.aw-video-stage')?.focus?.({ preventScroll: true }); } catch {}
      }
      if (isFullscreen) wakeFullscreenControls();
    }

    function syncFsToolbarUi() {
      if (!isVideo) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
      const paletteEl = hostEl.querySelector('.aw-fs-draw-palette');
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      const topbarEl = hostEl.querySelector('.aw-video-fs-topbar');
      const pendingCnt = getPendingAnnotations().length;
      const isHoriz = fsEdge === 'bottom' || fsEdge === 'top';

      if (stageEl) {
        stageEl.setAttribute('data-aw-fs-edge', fsEdge);
        stageEl.setAttribute('data-aw-fs-mode', fsControlMode);
        stageEl.setAttribute('data-aw-fs-collapsed', fsToolbarCollapsed ? '1' : '0');
        stageEl.setAttribute('data-aw-fs-pinned', fsStripPinned ? '1' : '0');
        stageEl.setAttribute('data-aw-fs-panel', isFullscreen && fsAnnotPanelOpen ? 'open' : 'closed');
        stageEl.setAttribute('data-aw-fs-topbar', isFullscreen && fsTopbarRevealed && fsEdge !== 'top' && !fsIdleHidden ? '1' : '0');
        stageEl.style.setProperty('--aw-fs-toolbar-opacity', String(fsToolbarOpacity));
      }
      if (topbarEl) {
        topbarEl.hidden = !isFullscreen || fsEdge === 'top';
      }
      if (toolbarEl) {
        toolbarEl.hidden = !isFullscreen;
        toolbarEl.setAttribute('data-edge', fsEdge);
        toolbarEl.setAttribute('data-orientation', isHoriz ? 'horizontal' : 'vertical');
        toolbarEl.setAttribute('data-collapsed', fsToolbarCollapsed ? '1' : '0');
        toolbarEl.setAttribute('data-has-pending', pendingCnt > 0 ? '1' : '0');
        toolbarEl.setAttribute('data-scrub-detached', fsVertScrubMode === 'detached' ? '1' : '0');
        toolbarEl.style.setProperty('--aw-fs-toolbar-opacity', String(fsToolbarOpacity));
        syncFsVertScrubButtonUi();
        const annotBtn = toolbarEl.querySelector('[data-aw-fs-act="annot"]');
        if (annotBtn) annotBtn.setAttribute('data-active', annotMode ? '1' : '0');
        const panelBtn = toolbarEl.querySelector('[data-aw-fs-act="panel"]');
        if (panelBtn) {
          panelBtn.setAttribute('data-active', fsAnnotPanelOpen ? '1' : '0');
          const badge = panelBtn.querySelector('.aw-fs-panel-badge');
          if (badge) {
            badge.hidden = pendingCnt === 0;
            badge.textContent = String(pendingCnt);
          }
        }
        const sendBtn = toolbarEl.querySelector('[data-aw-fs-act="send-ai"]');
        if (sendBtn) {
          sendBtn.disabled = pendingCnt === 0;
          sendBtn.setAttribute('data-has-annot', pendingCnt > 0 ? '1' : '0');
          sendBtn.title =
            pendingCnt > 0
              ? `发送 ${pendingCnt} 条待发批注给 AI`
              : '暂无待发批注（右侧下拉可仅发时间码或当前帧）';
        }
        const pinBtn = toolbarEl.querySelector('[data-aw-fs-act="pin"]');
        if (pinBtn) {
          pinBtn.setAttribute('data-active', fsStripPinned ? '1' : '0');
          pinBtn.title = fsStripPinned
            ? '已固定全屏工具条（播放空闲时不降透明度）'
            : '固定全屏工具条（关闭时闲置 2.6 秒原地淡化）';
        }
      }
      if (paletteEl) {
        paletteEl.hidden = !(isFullscreen && annotMode);
        paletteEl.querySelectorAll('[data-aw-annot-tool]').forEach((b) => {
          b.setAttribute('data-active', b.getAttribute('data-aw-annot-tool') === annotTool ? '1' : '0');
        });
        paletteEl.querySelectorAll('[data-aw-annot-color]').forEach((b) => {
          b.setAttribute('data-active', b.getAttribute('data-aw-annot-color') === annotColor ? '1' : '0');
        });
        const curShapes = getCurrentFrameShapeEntries();
        const clearBtn = paletteEl.querySelector('[data-aw-annot-act="clear"]');
        if (clearBtn) clearBtn.disabled = curShapes.length === 0;
        syncAnnotHistoryButtonsUi();
      }
      if (panelEl) {
        const countEl = panelEl.querySelector('.aw-fs-panel-head-count');
        if (countEl) {
          countEl.hidden = pendingCnt === 0;
          countEl.textContent = `${pendingCnt} 条待发`;
        }
      }
      if (isFullscreen) {
        positionFsToolbar();
        positionFsDrawPalette();
        if (fsVertScrubOpen) positionFsVertScrubPopover();
      }
    }

    function syncFullscreenButtonUi() {
      const stageEl = hostEl.querySelector('.aw-video-stage');
      const fsBtn = hostEl.querySelector('[data-aw-vid-act="fullscreen"]');
      if (stageEl) {
        if (isFullscreen) stageEl.setAttribute('data-aw-fullscreen', fullscreenMode || 'window');
        else {
          stageEl.removeAttribute('data-aw-fullscreen');
          stageEl.removeAttribute('data-aw-fs-idle');
        }
      }
      if (fsBtn) {
        fsBtn.setAttribute('data-active', isFullscreen ? '1' : '0');
        fsBtn.innerHTML = isFullscreen
          ? `${MEDIA_ICONS.exitFullscreen}<span class="aw-media-btn-lbl">退出全屏</span>`
          : `${MEDIA_ICONS.fullscreen}<span class="aw-media-btn-lbl">全屏</span>`;
        fsBtn.title = isFullscreen ? '退出全屏 (Esc)' : '进入全屏';
      }
      syncFsToolbarUi();
      syncFsWaveFloat();
      requestAnimationFrame(() => {
        if (isFullscreen) {
          positionFsToolbar();
          positionFsDrawPalette();
          if (fsVertScrubOpen) positionFsVertScrubPopover();
          if (fsAnnotPanelOpen) positionFsAnnotPanel({ clampOnly: true });
          if (fsInlineOpen) positionFsInlineNote({ useCustomIfSet: true });
        }
        waveDeck?.redraw?.();
        drawAnnotOverlay();
      });
    }

    function cleanupAfterFullscreenExit() {
      isFullscreen = false;
      fullscreenMode = '';
      fsToolbarDragging = false;
      fsPointerOverToolbarOrPanel = false;
      fsTopbarRevealed = false;
      fsWaveFloatOpen = false;
      syncFsWaveFloat();
      setFsDrawingAvoid(false);
      closeAllMediaPopovers({ immediate: true, includeAttachedScrub: true, includeDetachedScrub: true });
      closeFsInlineNote({ immediate: true });
      fsAnnotPanelOpen = false;
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      if (panelEl) {
        panelEl.removeAttribute('data-aw-panel-in');
        panelEl.removeAttribute('data-aw-panel-out');
        panelEl.hidden = true;
      }
      const guideEl = hostEl.querySelector('.aw-fs-dock-guide');
      if (guideEl) guideEl.hidden = true;
      restoreNotebookToDock();
      clearFsIdleTimer();
      setFsIdleState(false);
      syncFullscreenButtonUi();
      applyVideoZoomTransform();
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      requestAnimationFrame(() => {
        applyVideoZoomTransform();
        waveDeck?.redraw?.();
        drawAnnotOverlay();
      });
    }

    function enterFullscreen() {
      if (!isVideo || isFullscreen) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      if (!stageEl) return;
      closeAllMediaPopovers({ immediate: true, includeAttachedScrub: true, includeDetachedScrub: true });
      isFullscreen = true;
      fullscreenMode = 'window';
      fsToolbarCollapsed = fsToolbarCollapsedPref;
      fsAnnotPanelOpen = false;
      fsWaveFloatOpen = false;
      fsToolbarDragging = false;
      setFsDrawingAvoid(false);
      mountNotebookIntoFullscreenPanel();
      const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
      if (panelEl) panelEl.hidden = true;
      syncFullscreenButtonUi();
      wakeFullscreenControls();

      if (typeof stageEl.requestFullscreen === 'function' && doc.fullscreenEnabled !== false) {
        try {
          const p = stageEl.requestFullscreen();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (!disposed && isFullscreen && doc.fullscreenElement === stageEl) {
                fullscreenMode = 'native';
                syncFullscreenButtonUi();
              }
            }).catch(() => {
              if (!disposed && isFullscreen) {
                fullscreenMode = 'window';
                syncFullscreenButtonUi();
              }
            });
          }
        } catch {
          fullscreenMode = 'window';
          syncFullscreenButtonUi();
        }
      }
    }

    function exitFullscreen() {
      if (!isFullscreen) return;
      const wasNative = fullscreenMode === 'native' && doc.fullscreenElement;
      cleanupAfterFullscreenExit();
      if (wasNative && typeof doc.exitFullscreen === 'function') {
        try {
          const p = doc.exitFullscreen();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
      }
    }

    function toggleFullscreen() {
      if (isFullscreen) exitFullscreen();
      else enterFullscreen();
    }

    const onFullscreenChange = () => {
      if (disposed) return;
      const stageEl = hostEl.querySelector('.aw-video-stage');
      if (fullscreenMode === 'native' && doc.fullscreenElement !== stageEl) {
        cleanupAfterFullscreenExit();
      }
    };
    doc.addEventListener('fullscreenchange', onFullscreenChange);

    // ── Annotation Notebook UI & Canvas Rendering ────────────────────────────
    function syncSendButtonUi() {
      const pendingCount = getPendingAnnotations().length;
      const mainBtn = hostEl.querySelector(isVideo ? '[data-aw-vid-act="capture-ai"]' : '[data-aw-media-act="quote-ai"]');
      const caretBtn = hostEl.querySelector('[data-aw-media-act="send-menu"]');
      if (caretBtn) {
        caretBtn.setAttribute('data-has-annot', pendingCount > 0 ? '1' : '0');
      }
      if (mainBtn) {
        mainBtn.setAttribute('data-has-annot', pendingCount > 0 ? '1' : '0');
        if (pendingCount > 0) {
          mainBtn.innerHTML = `${MEDIA_ICONS.sendAi}<span>发送批注给 AI (${pendingCount} 条)</span>`;
          mainBtn.title = `将 ${pendingCount} 条待发批注与标注截图一并填入主对话栏`;
        } else {
          mainBtn.innerHTML = isVideo
            ? `${MEDIA_ICONS.sendAi}<span>发给 AI</span>`
            : `${MEDIA_ICONS.sendAi}<span>发给 AI</span>`;
          mainBtn.title = isVideo
            ? '截取当前高清帧并填入主对话栏（右侧小箭头可仅发时间码或打开批注本）'
            : '将当前时间点或 A-B 选区填入主对话栏';
        }
      }
      const toggleBtn = hostEl.querySelector(isVideo ? '[data-aw-vid-act="annotate-toggle"]' : '[data-aw-media-act="marker"]');
      if (toggleBtn) {
        toggleBtn.setAttribute('data-active', (isVideo ? annotMode : annotDrawerOpen) ? '1' : '0');
        const lbl = toggleBtn.querySelector('.aw-media-btn-lbl');
        if (lbl) {
          lbl.textContent = isVideo
            ? pendingCount > 0
              ? `圈选 (${pendingCount})`
              : '圈选批注'
            : pendingCount > 0
            ? `批注 (${pendingCount})`
            : '记入批注';
        }
      }
    }

    function applyNotebookVisibility(open) {
      const notebook = hostEl.querySelector('.aw-annot-notebook');
      if (!notebook) return;
      const myToken = ++notebookAnimToken;
      if (open) {
        const wasHidden = notebook.hidden;
        notebook.removeAttribute('data-aw-fold');
        notebook.hidden = false;
        if (wasHidden && isClickMotionActive()) {
          notebook.removeAttribute('data-aw-unfold');
          try { void notebook.offsetWidth; } catch {}
          notebook.setAttribute('data-aw-unfold', '1');
        }
      } else {
        if (isClickMotionActive() && !notebook.hidden) {
          notebook.removeAttribute('data-aw-unfold');
          notebook.removeAttribute('data-aw-fold');
          try { void notebook.offsetWidth; } catch {}
          notebook.setAttribute('data-aw-fold', '1');
          setTimeout(() => {
            if (disposed || notebookAnimToken !== myToken || annotDrawerOpen) return;
            notebook.removeAttribute('data-aw-fold');
            notebook.hidden = true;
            requestAnimationFrame(() => drawAnnotOverlay());
          }, 220);
        } else {
          notebook.removeAttribute('data-aw-unfold');
          notebook.removeAttribute('data-aw-fold');
          notebook.hidden = true;
        }
      }
    }

    function syncAnnotControlsUi() {
      syncSendButtonUi();
      const notebook = hostEl.querySelector('.aw-annot-notebook');
      if (notebook) {
        if (!isFullscreen) {
          if (annotDrawerOpen && notebook.hidden) applyNotebookVisibility(true);
          else if (!annotDrawerOpen && !notebook.hidden && !notebook.hasAttribute('data-aw-fold')) {
            applyNotebookVisibility(false);
          }
        } else {
          notebook.hidden = false;
        }
        if (isVideo) {
          notebook.querySelectorAll('[data-aw-annot-tool]').forEach((b) => {
            b.setAttribute('data-active', b.getAttribute('data-aw-annot-tool') === annotTool ? '1' : '0');
          });
          notebook.querySelectorAll('[data-aw-annot-color]').forEach((b) => {
            b.setAttribute('data-active', b.getAttribute('data-aw-annot-color') === annotColor ? '1' : '0');
          });
          const curShapes = getCurrentFrameShapeEntries();
          const clearBtn = notebook.querySelector('[data-aw-annot-act="clear"]');
          if (clearBtn) clearBtn.disabled = curShapes.length === 0;
        }
        syncAnnotHistoryButtonsUi();
      }
      if (isVideo) {
        const stage = hostEl.querySelector('.aw-video-stage');
        if (stage) stage.setAttribute('data-annot-open', (isFullscreen ? fsAnnotPanelOpen : annotDrawerOpen) ? '1' : '0');
        const frame = hostEl.querySelector('.aw-video-frame');
        const canvas = hostEl.querySelector('.aw-video-annot-canvas');
        const hasShapesHere = getCurrentFrameShapeEntries().length > 0;
        if (frame) {
          frame.setAttribute('data-annot', annotMode ? '1' : '0');
          frame.setAttribute('data-annot-tool', annotTool);
        }
        if (canvas) {
          canvas.hidden = !annotMode && !hasShapesHere;
          canvas.setAttribute('data-interactive', annotMode ? '1' : '0');
          canvas.style.cursor = annotTool === 'select' ? 'default' : 'crosshair';
        }
        syncFsToolbarUi();
      }
    }

    function renderRecoveryBanner() {
      const bannerHost = hostEl.querySelector('.aw-annot-recovery-banner');
      if (!bannerHost) return;
      if (duplicateCandidates.length > 0) {
        const cand = duplicateCandidates[0];
        const countText = cand.pendingCount > 0 ? `${cand.pendingCount} 条待发批注` : `${cand.totalCount} 条批注记录`;
        bannerHost.hidden = false;
        bannerHost.setAttribute('data-tone', 'prompt');
        bannerHost.innerHTML = `
          <span class="aw-annot-recovery-text">发现同内容文件「${esc(cand.fileName)}」存有 ${esc(countText)}</span>
          <div class="aw-annot-recovery-actions">
            <button type="button" class="aw-annot-sent-mini-btn" data-aw-rec-import="${esc(cand.recordId)}">复制导入到本文件</button>
            <button type="button" class="aw-annot-sent-mini-btn" data-aw-rec-dismiss="1">忽略</button>
          </div>
        `;
        bannerHost.querySelector('[data-aw-rec-import]')?.addEventListener('click', async (e) => {
          e.stopPropagation();
          const recId = e.currentTarget.getAttribute('data-aw-rec-import');
          if (!recId || typeof opts.onRelinkAnnotations !== 'function') return;
          e.currentTarget.disabled = true;
          try {
            const res = await opts.onRelinkAnnotations({ recordId: recId, targetPath: curData.path, mode: 'copy' });
            if (!disposed && res?.ok && res.record) {
              flushPendingTextEdit({ silent: true });
              const beforeSnapshot = captureAnnotationHistoryState();
              hydrateRecordIntoMemory(res.record, { merge: true });
              pushAnnotationHistorySnapshot('导入历史批注', beforeSnapshot);
              duplicateCandidates = [];
              annotRecoveryNotice = `已从「${cand.fileName}」复制导入批注到当前文件`;
              annotDrawerOpen = true;
              renderRecoveryBanner();
              renderAnnotationNotebook();
              syncAllAnnotationViews();
            }
          } catch {}
        });
        bannerHost.querySelector('[data-aw-rec-dismiss]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          duplicateCandidates = [];
          renderRecoveryBanner();
        });
        return;
      }
      if (annotRecoveryNotice) {
        bannerHost.hidden = false;
        bannerHost.setAttribute('data-tone', 'info');
        bannerHost.innerHTML = `
          <span class="aw-annot-recovery-text">${esc(annotRecoveryNotice)}</span>
          <button type="button" class="aw-annot-sent-mini-btn" data-aw-rec-dismiss="1">知道了</button>
        `;
        bannerHost.querySelector('[data-aw-rec-dismiss]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          annotRecoveryNotice = '';
          renderRecoveryBanner();
        });
        return;
      }
      bannerHost.hidden = true;
      bannerHost.innerHTML = '';
    }

    function renderArchiveDrawer() {
      const host = hostEl.querySelector('.aw-annot-archive-panel');
      if (!host) return;
      const myToken = ++archiveAnimToken;
      if (!archiveOpen) {
        if (isClickMotionActive() && !host.hidden) {
          host.removeAttribute('data-aw-unfold');
          host.removeAttribute('data-aw-fold');
          try { void host.offsetWidth; } catch {}
          host.setAttribute('data-aw-fold', '1');
          setTimeout(() => {
            if (disposed || archiveAnimToken !== myToken || archiveOpen) return;
            host.removeAttribute('data-aw-fold');
            host.hidden = true;
            host.innerHTML = '';
          }, 190);
        } else {
          host.removeAttribute('data-aw-unfold');
          host.removeAttribute('data-aw-fold');
          host.hidden = true;
          host.innerHTML = '';
        }
        return;
      }
      const wasHidden = host.hidden;
      host.removeAttribute('data-aw-fold');
      host.hidden = false;
      if (wasHidden && isClickMotionActive()) {
        host.removeAttribute('data-aw-unfold');
        try { void host.offsetWidth; } catch {}
        host.setAttribute('data-aw-unfold', '1');
      }
      if (archiveLoading) {
        host.innerHTML = '<div class="aw-annot-empty">正在读取本地批注存档...</div>';
        return;
      }
      if (!archiveRecords.length) {
        host.innerHTML = '<div class="aw-annot-empty">暂无其他文件的离线或历史批注存档。</div>';
        return;
      }
      host.innerHTML = archiveRecords
        .slice(0, 20)
        .map((r) => {
          const statusTag = r.fileExists
            ? '<span class="aw-annot-arch-badge" data-tone="ok">文件存在</span>'
            : '<span class="aw-annot-arch-badge" data-tone="missing">原文件已删除或移动</span>';
          const counts = `${r.pendingCount > 0 ? `待发 ${r.pendingCount} 条` : ''}${r.pendingCount > 0 && r.sentCount > 0 ? ' · ' : ''}${r.sentCount > 0 ? `已发 ${r.sentCount} 条` : ''}`;
          return `
            <div class="aw-annot-arch-row" data-rec-id="${esc(r.recordId)}">
              <div class="aw-annot-arch-info">
                <div class="aw-annot-arch-head">
                  <strong title="${esc(r.filePath)}">${esc(r.fileName)}</strong>
                  ${statusTag}
                </div>
                <div class="aw-annot-arch-meta">${esc(counts)}${r.previewNote ? ` · ${esc(r.previewNote)}` : ''}</div>
              </div>
              <div class="aw-annot-arch-actions">
                <button type="button" class="aw-annot-sent-mini-btn" data-aw-arch-relink="${esc(r.recordId)}" title="将该记录的批注合并绑定到当前打开的文件">绑定到当前</button>
                <button type="button" class="aw-annot-sent-mini-btn aw-annot-sent-danger" data-aw-arch-del="${esc(r.recordId)}" title="删除此存档记录">${MEDIA_ICONS.trash}</button>
              </div>
            </div>`;
        })
        .join('');
      host.querySelectorAll('[data-aw-arch-relink]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const rid = btn.getAttribute('data-aw-arch-relink');
          if (!rid || typeof opts.onRelinkAnnotations !== 'function') return;
          btn.disabled = true;
          try {
            const res = await opts.onRelinkAnnotations({ recordId: rid, targetPath: curData.path, mode: 'move' });
            if (!disposed && res?.ok && res.record) {
              flushPendingTextEdit({ silent: true });
              const beforeSnapshot = captureAnnotationHistoryState();
              hydrateRecordIntoMemory(res.record, { merge: false });
              pushAnnotationHistorySnapshot('导入历史批注', beforeSnapshot);
              if (isClickMotionActive()) {
                for (const a of getPendingAnnotations()) {
                  recentRestoredCardIds.add(a.id);
                  setTimeout(() => recentRestoredCardIds.delete(a.id), 480);
                }
              }
              annotRecoveryNotice = '已将历史批注绑定到当前文件';
              archiveOpen = false;
              renderArchiveDrawer();
              renderRecoveryBanner();
              renderAnnotationNotebook();
              syncAllAnnotationViews();
              opts.onNotify?.('已绑定历史批注到当前文件');
            }
          } catch {}
        });
      });
      host.querySelectorAll('[data-aw-arch-del]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const rid = btn.getAttribute('data-aw-arch-del');
          if (!rid || typeof opts.onDeleteAnnotations !== 'function') return;
          btn.disabled = true;
          try {
            await opts.onDeleteAnnotations(rid);
            if (!disposed) {
              archiveRecords = archiveRecords.filter((x) => x.recordId !== rid);
              renderArchiveDrawer();
            }
          } catch {}
        });
      });
    }

    function renderAnnotationNotebook() {
      const listHost = hostEl.querySelector('.aw-annot-list');
      const sentHost = hostEl.querySelector('.aw-annot-sent-section');
      const pending = getPendingAnnotations();
      const sent = getSentAnnotations();

      if (listHost) {
        if (!pending.length) {
          listHost.innerHTML = `<div class="aw-annot-empty">${
            isVideo
              ? '暂无待发批注：可直接在上方视频画面圈选，或点击「+ 新建批注」先写说明再画图。'
              : '暂无待发批注：点击「+ 新建批注」记入当前时间点或 A-B 选区。'
          }</div>`;
        } else {
          listHost.innerHTML = pending
            .map((ann) => {
              const isSel = ann.id === selectedAnnotationId;
              const durNow = getTotalDuration();
              const anchorPillsHtml = (ann.anchors || [])
                .map((anc) => {
                  const tVal = Number(anc.timeSec || 0);
                  const outOfRange = durNow > 0 && tVal > durNow + 0.15;
                  const tc = formatTimecode(tVal);
                  let label = tc;
                  if (isVideo) {
                    const cnt = Array.isArray(anc.shapes) ? anc.shapes.length : 0;
                    label = cnt > 0 ? `${tc} · #${anc.frameNo}帧 · ${cnt}处` : `${tc} · #${anc.frameNo}帧`;
                  } else if (anc.loopEndSec !== null && anc.loopEndSec !== undefined && anc.loopEndSec > tVal + 0.05) {
                    label = `${tc} - ${formatTimecode(anc.loopEndSec)}`;
                  }
                  if (outOfRange) label += ' · 超出当前时长';
                  return `
                    <span class="aw-annot-anchor-pill" ${outOfRange ? 'data-oob="1"' : ''}>
                      <button type="button" class="aw-annot-anchor-jump" data-aw-anc-jump="${esc(ann.id)}:${esc(anc.id)}" title="${outOfRange ? '原时间点已超出当前媒体时长，点击将跳至末尾' : '跳到此处查看'}">${esc(label)}</button>
                      <button type="button" class="aw-annot-anchor-del" data-aw-anc-del="${esc(ann.id)}:${esc(anc.id)}" title="移除此时间锚点">${MEDIA_ICONS.close}</button>
                    </span>`;
                })
                .join('');
              const cardFxAttr = recentRestoredCardIds.has(ann.id)
                ? ' data-aw-card-restore="1"'
                : recentEnteredCardIds.has(ann.id)
                ? ' data-aw-card-enter="1"'
                : '';
              return `
                <div class="aw-annot-card" data-ann-id="${esc(ann.id)}" data-selected="${isSel ? '1' : '0'}"${cardFxAttr} style="--aw-ann-color:${esc(ann.color)}">
                  <div class="aw-annot-card-head">
                    <button type="button" class="aw-annot-seq-badge" data-aw-ann-select="${esc(ann.id)}" title="选中后，新画的圈选将自动归入此批注">#${ann.seq}</button>
                    <div class="aw-annot-card-actions">
                      <button type="button" class="aw-media-ctrl-btn aw-annot-link-btn" data-aw-ann-link="${esc(ann.id)}" title="${isVideo ? '将当前视频帧关联到此批注' : '将当前时间点关联到此批注'}">${MEDIA_ICONS.plus}<span>${isVideo ? '关联当前帧' : '关联当前时间'}</span></button>
                      <button type="button" class="aw-media-ctrl-btn aw-annot-del-btn" data-aw-ann-del="${esc(ann.id)}" title="删除此条批注">${MEDIA_ICONS.trash}</button>
                    </div>
                  </div>
                  <textarea class="aw-annot-card-note" data-aw-ann-note="${esc(ann.id)}" rows="1" placeholder="输入说明（选填，回车换行，不画图也可直接发送）...">${esc(ann.note || '')}</textarea>
                  ${anchorPillsHtml ? `<div class="aw-annot-anchors-row">${anchorPillsHtml}</div>` : ''}
                </div>`;
            })
            .join('');

          const selectAnnotationInPlace = (aid) => {
            if (!aid) return;
            const changed = selectedAnnotationId !== aid;
            selectedAnnotationId = aid;
            explicitSelectedAnnotationId = aid;
            const hit = annotations.find((a) => a.id === aid);
            if (hit?.color) annotColor = hit.color;
            listHost.querySelectorAll('.aw-annot-card').forEach((c) => {
              c.setAttribute('data-selected', c.getAttribute('data-ann-id') === aid ? '1' : '0');
            });
            if (changed) syncAnnotControlsUi();
          };

          listHost.querySelectorAll('.aw-annot-card').forEach((card) => {
            const aid = card.getAttribute('data-ann-id');
            card.addEventListener('click', (e) => {
              if (annotPointerDownInEditable) {
                annotPointerDownInEditable = false;
                return;
              }
              if (e.target?.closest?.('button, input, textarea')) return;
              selectAnnotationInPlace(aid);
            });
          });
          listHost.querySelectorAll('[data-aw-ann-select]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              selectAnnotationInPlace(btn.getAttribute('data-aw-ann-select'));
            });
          });
          listHost.querySelectorAll('[data-aw-ann-note]').forEach((inp) => {
            inp.addEventListener('pointerdown', () => {
              annotPointerDownInEditable = true;
              const clearFlag = () => {
                setTimeout(() => { annotPointerDownInEditable = false; }, 0);
              };
              win?.addEventListener?.('pointerup', clearFlag, { once: true });
              win?.addEventListener?.('pointercancel', clearFlag, { once: true });
            });
            inp.addEventListener('mousedown', () => {
              annotPointerDownInEditable = true;
              const clearFlag = () => {
                setTimeout(() => { annotPointerDownInEditable = false; }, 0);
              };
              win?.addEventListener?.('mouseup', clearFlag, { once: true });
            });
            inp.addEventListener('compositionstart', () => {
              inp.__awComposing = true;
            });
            inp.addEventListener('compositionend', () => {
              inp.__awComposing = false;
              syncAnnotTextareaHeight(inp);
              const aid = inp.getAttribute('data-aw-ann-note');
              const hit = annotations.find((a) => a.id === aid);
              if (hit) {
                recordNoteTextChange(hit, inp.value, { composing: false });
              }
            });
            inp.addEventListener('focus', () => {
              const aid = inp.getAttribute('data-aw-ann-note');
              if (aid && selectedAnnotationId !== aid) {
                selectAnnotationInPlace(aid);
              }
            });
            inp.addEventListener('input', (e) => {
              const aid = inp.getAttribute('data-aw-ann-note');
              const hit = annotations.find((a) => a.id === aid);
              syncAnnotTextareaHeight(inp);
              if (hit) {
                recordNoteTextChange(hit, e.currentTarget.value, { composing: Boolean(inp.__awComposing) });
                if (fsInlineOpen && fsInlineRef?.annotationId === aid) {
                  const inlineInp = hostEl.querySelector('.aw-fs-inline-input');
                  if (inlineInp && inlineInp.value !== hit.note) {
                    inlineInp.value = hit.note;
                    syncAnnotTextareaHeight(inlineInp);
                  }
                }
                renderScrubAnnotDots();
                schedulePersistAnnotations({ immediate: false });
              }
            });
            inp.addEventListener('blur', () => {
              flushPendingTextEdit();
              schedulePersistAnnotations({ immediate: true });
            });
          });
          requestAnimationFrame(() => syncAllAnnotTextareaHeights());
          listHost.querySelectorAll('[data-aw-ann-link]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              flushPendingTextEdit({ silent: true });
              const aid = btn.getAttribute('data-aw-ann-link');
              const hit = annotations.find((a) => a.id === aid && a.status !== 'sent');
              if (!hit) return;
              const beforeSnapshot = captureAnnotationHistoryState();
              const prevCount = (hit.anchors || []).length;
              selectedAnnotationId = hit.id;
              ensureAnchorForTime(hit, getEffectiveTime());
              if ((hit.anchors || []).length !== prevCount) {
                pushAnnotationHistorySnapshot('关联时间锚点', beforeSnapshot);
              }
              renderAnnotationNotebook();
              syncAllAnnotationViews();
              schedulePersistAnnotations({ immediate: true });
            });
          });
          listHost.querySelectorAll('[data-aw-ann-del]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const aid = btn.getAttribute('data-aw-ann-del');
              const cardEl = btn.closest('.aw-annot-card');
              const performDelete = () => {
                flushPendingTextEdit({ silent: true });
                if (!annotations.some((a) => a.id === aid)) return;
                const beforeSnapshot = captureAnnotationHistoryState();
                annotations = annotations.filter((a) => a.id !== aid);
                if (selectedAnnotationId === aid) {
                  selectedAnnotationId = getPendingAnnotations()[0]?.id || '';
                }
                if (selectedShapeRef?.annotationId === aid) selectedShapeRef = null;
                if (fsInlineRef?.annotationId === aid) closeFsInlineNote({ immediate: true });
                pushAnnotationHistorySnapshot('删除批注', beforeSnapshot);
                renderAnnotationNotebook();
                syncAllAnnotationViews();
                schedulePersistAnnotations({ immediate: true });
              };
              if (cardEl && isClickMotionActive() && !cardEl.hasAttribute('data-aw-card-leave')) {
                cardEl.setAttribute('data-aw-card-leave', '1');
                btn.disabled = true;
                setTimeout(() => {
                  if (!disposed) performDelete();
                }, 160);
              } else {
                performDelete();
              }
            });
          });
          listHost.querySelectorAll('[data-aw-anc-jump]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const [aid, ancId] = String(btn.getAttribute('data-aw-anc-jump') || '').split(':');
              jumpToAnnotationAnchor(aid, ancId);
            });
          });
          listHost.querySelectorAll('[data-aw-anc-del]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              flushPendingTextEdit({ silent: true });
              const [aid, ancId] = String(btn.getAttribute('data-aw-anc-del') || '').split(':');
              const hit = annotations.find((a) => a.id === aid);
              if (!hit) return;
              if (!(hit.anchors || []).some((x) => x.id === ancId)) return;
              const beforeSnapshot = captureAnnotationHistoryState();
              hit.anchors = (hit.anchors || []).filter((x) => x.id !== ancId);
              if (selectedShapeRef?.anchorId === ancId) selectedShapeRef = null;
              pushAnnotationHistorySnapshot('移除时间锚点', beforeSnapshot);
              renderAnnotationNotebook();
              syncAllAnnotationViews();
              schedulePersistAnnotations({ immediate: true });
            });
          });
        }
      }

      if (sentHost) {
        if (!sent.length) {
          sentHost.hidden = true;
          sentHost.innerHTML = '';
        } else {
          sentHost.hidden = false;
          sentHost.innerHTML = `
            <div class="aw-annot-sent-head">
              <button type="button" class="aw-annot-sent-toggle" data-aw-sent-toggle="1" aria-expanded="${sentHistoryExpanded ? 'true' : 'false'}">
                ${sentHistoryExpanded ? MEDIA_ICONS.chevronDown : MEDIA_ICONS.chevronRight}
                <span>已发送 (${sent.length})</span>
              </button>
              <div class="aw-annot-sent-actions" ${sentHistoryExpanded ? '' : 'hidden'}>
                <button type="button" class="aw-annot-sent-mini-btn" data-aw-sent-restore-all="1">${MEDIA_ICONS.restore}<span>全部还原</span></button>
                <button type="button" class="aw-annot-sent-mini-btn aw-annot-sent-danger" data-aw-sent-clear="1">${MEDIA_ICONS.trash}<span>清空已发送</span></button>
              </div>
            </div>
            <div class="aw-annot-sent-list" ${sentHistoryExpanded ? '' : 'hidden'}>
              ${sent
                .map((ann) => {
                  const ancCount = (ann.anchors || []).length;
                  const shapeTotal = (ann.anchors || []).reduce((acc, x) => acc + (x.shapes?.length || 0), 0);
                  const meta = isVideo
                    ? `${ancCount} 帧${shapeTotal > 0 ? ` · ${shapeTotal} 处圈选` : ''}`
                    : `${ancCount} 处时间点`;
                  const notePreview = String(ann.note || '').trim() || '（无文字说明）';
                  return `
                    <div class="aw-annot-sent-card" data-sent-ann-id="${esc(ann.id)}">
                      <span class="aw-annot-seq-badge aw-annot-seq-muted" style="--aw-ann-color:${esc(ann.color)}">#${ann.seq}</span>
                      <div class="aw-annot-sent-info">
                        <span class="aw-annot-sent-note">${esc(notePreview)}</span>
                        <span class="aw-annot-sent-meta">${esc(meta)}</span>
                      </div>
                      <button type="button" class="aw-annot-sent-mini-btn" data-aw-sent-restore="${esc(ann.id)}" title="完整恢复文字、帧锚点与所有画面圈选到待发区">${MEDIA_ICONS.restore}<span>还原到待发</span></button>
                    </div>`;
                })
                .join('')}
            </div>
          `;
          sentHost.querySelector('[data-aw-sent-toggle]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const nextOpen = !sentHistoryExpanded;
            const listEl = sentHost.querySelector('.aw-annot-sent-list');
            const myToken = ++sentAnimToken;
            if (!nextOpen && listEl && !listEl.hidden && isClickMotionActive()) {
              sentHistoryExpanded = false;
              listEl.removeAttribute('data-aw-unfold');
              listEl.setAttribute('data-aw-fold', '1');
              setTimeout(() => {
                if (disposed || sentAnimToken !== myToken || sentHistoryExpanded) return;
                renderAnnotationNotebook();
              }, 180);
            } else {
              sentHistoryExpanded = nextOpen;
              renderAnnotationNotebook();
              if (nextOpen && isClickMotionActive()) {
                const freshList = sentHost.querySelector('.aw-annot-sent-list');
                if (freshList && !freshList.hidden) {
                  freshList.setAttribute('data-aw-unfold', '1');
                }
              }
            }
          });
          sentHost.querySelector('[data-aw-sent-restore-all]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            restoreAllSentAnnotations();
          });
          sentHost.querySelector('[data-aw-sent-clear]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            clearSentAnnotations();
          });
          sentHost.querySelectorAll('[data-aw-sent-restore]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              restoreSentAnnotation(btn.getAttribute('data-aw-sent-restore'));
            });
          });
        }
      }
    }

    function syncAllAnnotationViews() {
      syncAnnotControlsUi();
      renderScrubAnnotDots();
      waveDeck?.redraw?.();
      if (isVideo) drawAnnotOverlay();
    }

    function startAnnotFxLoop() {
      if (disposed || annotFxRafId) return;
      const step = () => {
        annotFxRafId = 0;
        if (disposed) return;
        const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
        for (const [sid, st] of lassoShimmerMap.entries()) {
          if (nowMs - st >= 460) lassoShimmerMap.delete(sid);
        }
        drawAnnotOverlay();
        if (lassoShimmerMap.size > 0) {
          annotFxRafId = (win?.requestAnimationFrame || setTimeout)(step, 16);
        }
      };
      annotFxRafId = (win?.requestAnimationFrame || setTimeout)(step, 16);
    }

    function drawAnnotOverlay() {
      if (!isVideo) return;
      const canvas = hostEl.querySelector('.aw-video-annot-canvas');
      if (!canvas) return;
      if (!annotMode && !annotations.length && !annotDraftShape) {
        if (!canvas.hidden) canvas.hidden = true;
        return;
      }
      const frame = hostEl.querySelector('.aw-video-frame');
      if (!frame || !mediaEl) return;
      const entries = getCurrentFrameShapeEntries();
      if (!annotMode && !entries.length) {
        if (!canvas.hidden) canvas.hidden = true;
        return;
      }
      canvas.hidden = false;
      const fr = frame.getBoundingClientRect();
      const cssW = Math.max(10, Math.floor(fr.width || frame.clientWidth || 320));
      const cssH = Math.max(10, Math.floor(fr.height || frame.clientHeight || 200));
      const dpr = Math.min(2, win?.devicePixelRatio || 1);
      const pxW = Math.floor(cssW * dpr);
      const pxH = Math.floor(cssH * dpr);
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW;
        canvas.height = pxH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);
      const contentRect = computeRenderedVideoContentRect(mediaEl, frame, curData?.videoMeta || curData);
      drawAnnotationShapesOnContext(ctx, entries, contentRect, {
        strokeScale: 1,
        activeDraft: annotDraftShape,
        selectedShapeId: selectedShapeRef?.shapeId || '',
        highlightShapeIds,
        shimmerMap: lassoShimmerMap,
        nowMs,
      });
      ctx.restore();
    }

    function setAnnotMode(nextOn) {
      if (!isVideo) {
        toggleAnnotDrawer(nextOn);
        return;
      }
      const wasOn = annotMode;
      annotMode = Boolean(nextOn);
      if (!isFullscreen && annotMode) {
        annotDrawerOpen = true;
      }
      annotDrawing = false;
      annotDraftShape = null;
      shapeDragging = null;
      setFsDrawingAvoid(false);
      if (annotMode && mediaEl && !mediaEl.paused) {
        try { mediaEl.pause(); } catch {}
      }
      if (annotMode && !wasOn) {
        triggerAnnotEnterBorderTrace(true);
        if (isFullscreen) {
          clearFsIdleTimer();
          setFsIdleState(false);
        }
      } else if (!annotMode && wasOn) {
        triggerAnnotEnterBorderTrace(false);
        if (isFullscreen) {
          closeFsInlineNote({ immediate: true });
          wakeFullscreenControls();
        }
      }
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      if (annotMode) requestAnimationFrame(() => drawAnnotOverlay());
    }

    function toggleAnnotDrawer(nextOpen) {
      if (isVideo && isFullscreen) {
        const want = typeof nextOpen === 'boolean' ? nextOpen : !fsAnnotPanelOpen;
        setFsAnnotPanelOpen(want);
        return;
      }
      const prevOpen = annotDrawerOpen;
      annotDrawerOpen = typeof nextOpen === 'boolean' ? nextOpen : !annotDrawerOpen;
      if (isVideo && !annotDrawerOpen && annotMode) {
        annotMode = false;
        annotDrawing = false;
        annotDraftShape = null;
      }
      if (prevOpen !== annotDrawerOpen) {
        applyNotebookVisibility(annotDrawerOpen);
      }
      renderAnnotationNotebook();
      syncAllAnnotationViews();
    }

    function showSpriteHoverPreview(hoverTimeSec, clientX, anchorRect) {
      if (!isVideo) return;
      if (!spriteData && !spriteRequested && (curData?.lazyEnrich || activeQuality === 'fast')) {
        void fetchSpriteAsync();
      }
      const pop = hostEl.querySelector('.aw-media-sprite-pop');
      const stage = hostEl.querySelector('.aw-media-stage');
      if (!pop || !stage) return;

      const stageRect = stage.getBoundingClientRect();
      const { frameNo } = formatSmpteFrame(hoverTimeSec, getFps());
      const timeLabel = `${formatTimecode(hoverTimeSec)} · #${frameNo} 帧`;
      const tile = computeSpriteTileRect(spriteData, hoverTimeSec);

      const thumbEl = pop.querySelector('.aw-media-sprite-thumb');
      const capEl = pop.querySelector('.aw-media-sprite-cap');
      if (tile && spriteData?.spriteDataUrl && thumbEl) {
        thumbEl.hidden = false;
        thumbEl.style.width = `${tile.tileW}px`;
        thumbEl.style.height = `${tile.tileH}px`;
        thumbEl.style.backgroundImage = `url("${spriteData.spriteDataUrl}")`;
        thumbEl.style.backgroundSize = `${tile.bgW}px ${tile.bgH}px`;
        thumbEl.style.backgroundPosition = `${tile.bgX}px ${tile.bgY}px`;
      } else if (thumbEl) {
        thumbEl.hidden = true;
      }
      if (capEl) capEl.textContent = timeLabel;

      pop.hidden = false;
      const popW = pop.offsetWidth || (tile ? tile.tileW + 8 : 112);
      const popH = pop.offsetHeight || (tile ? tile.tileH + 28 : 26);
      const relLeft = clientX - stageRect.left - popW / 2;
      const clampedLeft = Math.max(4, Math.min(Math.max(4, stageRect.width - popW - 4), relLeft));
      const topAbove = anchorRect.top - stageRect.top - popH - 12;
      const topBelow = anchorRect.bottom - stageRect.top + 10;
      const relTop = topAbove >= 6 ? topAbove : Math.min(Math.max(6, stageRect.height - popH - 6), topBelow);
      pop.style.left = `${Math.round(clampedLeft)}px`;
      pop.style.top = `${Math.round(Math.max(4, relTop))}px`;
    }

    function hideSpriteHoverPreview() {
      const pop = hostEl.querySelector('.aw-media-sprite-pop');
      if (pop) pop.hidden = true;
    }

    function startUiSyncLoop() {
      if (disposed || rafUiId) return;
      let lastUiSyncMs = 0;
      const step = () => {
        if (disposed || !mediaEl) {
          rafUiId = 0;
          return;
        }
        const cur = getEffectiveTime();
        if (loopA !== null && loopB !== null && loopB > loopA + 0.05 && !mediaEl.paused && cur >= loopB) {
          seekTo(loopA);
        }
        const nowMs = win?.performance?.now ? win.performance.now() : Date.now();
        // Throttle HUD/progress bar DOM sync to ~30Hz max so high-refresh (120-240Hz) displays never
        // thrash Blink layout/compositor while playing 60fps fullscreen video.
        if (nowMs - lastUiSyncMs >= 33 || mediaEl.paused || mediaEl.ended) {
          lastUiSyncMs = nowMs;
          if (isVideo && !mediaEl.paused && !mediaEl.ended && !scrubbingActive && scrubZoom > 1.001) {
            ensureTimeInScrubView(cur, { mode: 'page' });
          }
          syncTimeUi();
          syncScrubUi();
        }
        if (!mediaEl.paused && !mediaEl.ended) {
          rafUiId = (win?.requestAnimationFrame || setTimeout)(step, 33);
        } else {
          rafUiId = 0;
        }
      };
      rafUiId = (win?.requestAnimationFrame || setTimeout)(step, 33);
    }

    function buildNotebookHtml() {
      const archiveBtnHtml =
        typeof opts.onListAnnotations === 'function'
          ? `<button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="archive" data-active="${archiveOpen ? '1' : '0'}" title="查看其他文件或已删除/改名文件的本地批注存档">${MEDIA_ICONS.archive}<span>存档</span></button>`
          : '';
      if (isVideo) {
        return `
          <div class="aw-annot-notebook" data-aw-media-drag="1" hidden>
            <div class="aw-annot-toolbar">
              <div class="aw-media-seg" role="tablist" aria-label="圈选工具">
                <button type="button" class="aw-media-seg-btn" role="tab" data-aw-annot-tool="select" data-active="0" title="选择并拖动已有圈选，按 Delete 删除">${MEDIA_ICONS.pointer}<span>选择/移动</span></button>
                <button type="button" class="aw-media-seg-btn" role="tab" data-aw-annot-tool="rect" data-active="1" title="拖出圆角矩形框">${MEDIA_ICONS.rect}<span>圆角框</span></button>
                <button type="button" class="aw-media-seg-btn" role="tab" data-aw-annot-tool="ellipse" data-active="0" title="拖出椭圆圈选框">${MEDIA_ICONS.ellipse}<span>椭圆</span></button>
                <button type="button" class="aw-media-seg-btn" role="tab" data-aw-annot-tool="lasso_curve" data-active="0" title="一笔绕目标涂抹，松手自动平滑闭合为曲线">${MEDIA_ICONS.lasso}<span>涂抹曲线</span></button>
                <button type="button" class="aw-media-seg-btn" role="tab" data-aw-annot-tool="arrow" data-active="0" title="拖出指向目标的箭头">${MEDIA_ICONS.arrow}<span>箭头</span></button>
              </div>
              <div class="aw-annot-colors" role="radiogroup" aria-label="圈选颜色">
                ${ANNOT_COLORS.map((hex, i) => `<button type="button" class="aw-annot-color-btn" data-aw-annot-color="${hex}" data-active="${i === 0 ? '1' : '0'}" style="background:${hex}" title="圈选颜色 ${i + 1}" aria-label="圈选颜色 ${i + 1}"></button>`).join('')}
              </div>
              <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="undo" disabled title="暂无可撤销的批注操作 (Ctrl+Z)">${MEDIA_ICONS.undo}<span>撤销</span></button>
              <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="redo" disabled title="暂无可重做的批注操作 (Ctrl+Shift+Z / Ctrl+Y)">${MEDIA_ICONS.redo}<span>重做</span></button>
              <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="clear" disabled title="清空当前帧全部圈选">${MEDIA_ICONS.trash}<span>清空本帧</span></button>
              <div class="aw-annot-actions-right">
                ${archiveBtnHtml}
                <button type="button" class="aw-ghost-btn" data-aw-annot-act="new" title="新建一条待发批注并自动记入当前帧">${MEDIA_ICONS.plus}<span>新建批注</span></button>
                <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="close" title="收起批注本">${MEDIA_ICONS.close}</button>
              </div>
            </div>
            <div class="aw-annot-scroll-body">
              <div class="aw-annot-archive-panel" hidden></div>
              <div class="aw-annot-list"></div>
              <div class="aw-annot-sent-section" hidden></div>
            </div>
          </div>`;
      }
      return `
        <div class="aw-annot-notebook aw-annot-notebook-audio" data-aw-media-drag="1" hidden>
          <div class="aw-annot-toolbar">
            <span class="aw-annot-head-title">${MEDIA_ICONS.notebook}<span>音频批注本</span></span>
            <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="undo" disabled title="暂无可撤销的批注操作 (Ctrl+Z)">${MEDIA_ICONS.undo}<span>撤销</span></button>
            <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="redo" disabled title="暂无可重做的批注操作 (Ctrl+Shift+Z / Ctrl+Y)">${MEDIA_ICONS.redo}<span>重做</span></button>
            <div class="aw-annot-actions-right">
              ${archiveBtnHtml}
              <button type="button" class="aw-ghost-btn" data-aw-annot-act="new" title="新建一条批注并记入当前时间点或 A-B 选区">${MEDIA_ICONS.plus}<span>新建批注</span></button>
              <button type="button" class="aw-media-ctrl-btn" data-aw-annot-act="close" title="收起批注本">${MEDIA_ICONS.close}</button>
            </div>
          </div>
          <div class="aw-annot-scroll-body">
            <div class="aw-annot-archive-panel" hidden></div>
            <div class="aw-annot-list"></div>
            <div class="aw-annot-sent-section" hidden></div>
          </div>
        </div>`;
    }

    function renderReadyStudio(d) {
      curData = d;
      if (d.waveform && !waveform) {
        waveform = d.waveform;
        waveformPending = false;
      }
      liveOffsetSec = 0;
      scrubZoom = 1;
      scrubViewStart = 0;
      lastScrubZoomRailVisible = false;
      clearAllMediaWatchdogs();
      hadLoadedOnce = false;
      autoRecoveryAttempts = 0;
      manualReloadNeeded = false;
      recoveryInFlight = false;
      lastSeekTargetSec = null;
      recoveryAnchorSec = null;
      streamRecoverToken += 1;
      crossOriginDegraded = false;
      activeQuality = normalizeQuality(d.quality || activeQuality);
      gainEngine.resetElement();
      closeAllMediaPopovers({ immediate: true, includeAttachedScrub: true, includeDetachedScrub: true });
      try { annotResizeObs?.disconnect?.(); } catch {}
      annotResizeObs = null;
      waveDeck?.destroy?.();
      waveDeck = null;
      cutInspector?.destroy?.();
      cutInspector = null;
      detectedCuts = [];

      const baseSrc = d.streamUrl || d.relStreamUrl || '';
      const preloadMode = isLiveStream() ? 'metadata' : d.preloadMode || (activeQuality === 'fast' ? 'metadata' : 'auto');
      const curQMeta = MEDIA_QUALITY_TIERS[activeQuality] || MEDIA_QUALITY_TIERS.balanced;
      const canSwitchQuality = Boolean(typeof opts.onSwitchMediaQuality === 'function' || typeof opts.onPollVideoReady === 'function');
      const qualityBtnHtml = canSwitchQuality
        ? `<button type="button" class="aw-media-quality-btn" data-aw-media-act="quality" data-quality="${curQMeta.id}" data-active="0" title="当前预览画质：${esc(curQMeta.label)}（点击切换极速 / 均衡 / 原画）"><span class="aw-quality-txt">${esc(curQMeta.shortLabel)}</span></button>`
        : '';
      const chips = buildSpecChips(d);
      const hasStereo = Boolean(
        (waveform?.peaksR && waveform.peaksR.length) || Number(d?.audioMeta?.channels || 0) >= 2
      );

      if (isAudio) {
        hostEl.innerHTML = `
          <div class="aw-media-stage aw-audio-stage" tabindex="0">
            <div class="aw-audio-deck-head">
              <div class="aw-media-spec-chips" aria-label="音频规格">
                ${chips.map((c) => `<span>${esc(c)}</span>`).join('<span class="aw-media-spec-dot">·</span>')}
              </div>
              <div class="aw-audio-head-right">
                <button type="button" class="aw-media-zoom-chip" data-aw-wave-zoom-reset="1" hidden title="恢复波形完整视图">1.0×</button>
                <div class="aw-media-seg" role="tablist" aria-label="波形视图模式">
                  <button type="button" class="aw-media-seg-btn" role="tab" data-aw-wave-mode="mirror" data-active="${viewMode === 'mirror' ? '1' : '0'}" title="镜像包络波形">${MEDIA_ICONS.waveform}<span>镜像波</span></button>
                  <button type="button" class="aw-media-seg-btn" role="tab" data-aw-wave-mode="dual" data-active="${viewMode === 'dual' ? '1' : '0'}" ${hasStereo ? '' : 'disabled'} title="左右声道分离波形">${MEDIA_ICONS.channels}<span>双声道</span></button>
                  <button type="button" class="aw-media-seg-btn" role="tab" data-aw-wave-mode="spectrum" data-active="${viewMode === 'spectrum' ? '1' : '0'}" title="播放时实时对数频谱">${MEDIA_ICONS.spectrum}<span>频谱</span></button>
                </div>
              </div>
            </div>

            <div class="aw-audio-wave-host"></div>

            <div class="aw-media-transport">
              <div class="aw-media-tr-left">
                <button type="button" class="aw-media-play-btn" data-aw-media-act="play" data-playing="0" title="播放 (Space)">${MEDIA_ICONS.play}</button>
                <button type="button" class="aw-media-time-btn" data-aw-media-act="time-toggle" title="当前时间 / 总时长">00:00.00 / ${esc(formatTimecode(d.audioMeta?.duration || 0))}</button>
              </div>
              <div class="aw-media-tr-right">
                <button type="button" class="aw-media-ctrl-btn" data-aw-media-act="vol" data-active="0" title="音量与 200% 无损增益">${MEDIA_ICONS.volume}</button>
                <button type="button" class="aw-media-ctrl-btn" data-aw-doc-act="vspeed" data-active="${playbackRate !== 1 ? '1' : '0'}" title="切换播放倍速"><span class="aw-vspeed-txt">${formatRateLabel(playbackRate)}</span></button>
                ${qualityBtnHtml}
                <button type="button" class="aw-media-ctrl-btn" data-aw-doc-act="vloop" data-active="${loopEnabled ? '1' : '0'}" title="循环播放（有 A-B 选区时循环选区）">${MEDIA_ICONS.loop}</button>
                <button type="button" class="aw-media-ctrl-btn" data-aw-media-act="marker" data-active="0" title="在当前时间点或 A-B 选区新建一条待发批注">${MEDIA_ICONS.marker}<span class="aw-media-btn-lbl">记入批注</span></button>
                <div class="aw-media-send-split">
                  <button type="button" class="aw-media-ai-btn" data-aw-media-act="quote-ai" data-has-annot="0" title="将当前时间点或待发批注填入主对话栏">${MEDIA_ICONS.sendAi}<span>发给 AI</span></button>
                  <button type="button" class="aw-media-ai-caret" data-aw-media-act="send-menu" data-active="0" title="更多发送选项">${MEDIA_ICONS.chevronDown}</button>
                </div>
              </div>
            </div>

            <div class="aw-media-buffer-pill" hidden role="status" aria-live="polite"></div>

            <div class="aw-annot-recovery-banner" hidden></div>

            ${buildNotebookHtml()}

            <div class="aw-media-seek-hud" hidden aria-live="polite"></div>

            <div class="aw-media-gesture-hint">
              <span>滚轮缩放波形</span><span>·</span><span>左键拖选 A-B 循环（双击清除）</span><span>·</span><span>支持自定义快进退与修饰键步进</span>
            </div>

            <audio class="aw-audio-el" preload="${preloadMode}" crossorigin="anonymous"></audio>
          </div>
        `;
        mediaEl = hostEl.querySelector('audio.aw-audio-el');
      } else {
        // ZERO floating buttons inside .aw-video-frame in normal mode; fullscreen uses 4-edge dockable toolbar + decoupled panel + inline note!
        hostEl.innerHTML = `
          <div class="aw-media-stage aw-video-stage" data-wave-open="${videoWaveOpen ? '1' : '0'}" data-aw-fs-edge="${fsEdge}" data-aw-fs-mode="${fsControlMode}" data-aw-fs-collapsed="${fsToolbarCollapsed ? '1' : '0'}" data-aw-fs-panel="closed" tabindex="0">
            <div class="aw-video-fs-topbar" hidden>
              <span class="aw-video-fs-title">${esc(d.title || getRelDisplayPath())}</span>
              <div class="aw-video-fs-topbar-actions">
                <button type="button" class="aw-video-fs-exit" data-aw-vid-act="exit-fullscreen" title="退出全屏 (Esc)">${MEDIA_ICONS.exitFullscreen}<span>退出全屏</span></button>
              </div>
            </div>

            <div class="aw-video-frame" data-backdrop="${videoBackdrop}" data-zoomed="0" data-annot="0" data-aw-wheel-passthrough="1">
              <video class="aw-video-el" playsinline preload="${preloadMode}" crossorigin="anonymous" ${d.posterDataUrl ? `poster="${d.posterDataUrl}"` : ''}></video>
              <canvas class="aw-video-annot-canvas" data-aw-wheel-passthrough="1" data-aw-media-drag="1" data-interactive="0" hidden></canvas>
              <div class="aw-video-hud-flash" aria-hidden="true"></div>
              <div class="aw-media-seek-hud" hidden aria-live="polite"></div>
              <div class="aw-media-buffer-pill" hidden role="status" aria-live="polite"></div>
              <div class="aw-video-reticle-fx" aria-hidden="true">
                <span class="aw-ret-c aw-ret-tl"></span><span class="aw-ret-c aw-ret-tr"></span>
                <span class="aw-ret-c aw-ret-bl"></span><span class="aw-ret-c aw-ret-br"></span>
              </div>
            </div>

            <div class="aw-fs-dock-guide" aria-hidden="true" hidden></div>

            <div class="aw-fs-wave-float" data-edge="${fsEdge}" data-aw-media-drag="1" hidden></div>

            <div class="aw-fs-draw-palette" data-orientation="horizontal" data-drawing-avoid="0" data-aw-media-drag="1" hidden>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-tool="select" data-active="0" title="选择/移动已有图形">${MEDIA_ICONS.pointer}</button>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-tool="rect" data-active="1" title="圆角矩形框">${MEDIA_ICONS.rect}</button>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-tool="ellipse" data-active="0" title="椭圆">${MEDIA_ICONS.ellipse}</button>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-tool="arrow" data-active="0" title="箭头">${MEDIA_ICONS.arrow}</button>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-tool="lasso_curve" data-active="0" title="自由画笔（自动平滑闭合）">${MEDIA_ICONS.lasso}</button>
              <span class="aw-fs-pal-sep" aria-hidden="true"></span>
              <div class="aw-fs-pal-colors" role="radiogroup" aria-label="画笔颜色">
                ${ANNOT_COLORS.map((hex, i) => `<button type="button" class="aw-annot-color-btn" data-aw-annot-color="${hex}" data-active="${i === 0 ? '1' : '0'}" style="background:${hex}" title="颜色 ${i + 1}" aria-label="颜色 ${i + 1}"></button>`).join('')}
              </div>
              <span class="aw-fs-pal-sep" aria-hidden="true"></span>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-act="undo" disabled title="暂无可撤销的批注操作 (Ctrl+Z)">${MEDIA_ICONS.undo}</button>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-act="redo" disabled title="暂无可重做的批注操作 (Ctrl+Shift+Z / Ctrl+Y)">${MEDIA_ICONS.redo}</button>
              <button type="button" class="aw-fs-pal-btn" data-aw-annot-act="clear" disabled title="清空当前帧全部圈选">${MEDIA_ICONS.trash}</button>
            </div>

            <div class="aw-fs-toolbar" data-edge="${fsEdge}" data-orientation="${fsEdge === 'left' || fsEdge === 'right' ? 'vertical' : 'horizontal'}" data-collapsed="${fsToolbarCollapsed ? '1' : '0'}" data-dragging="0" data-idle="0" data-drawing-avoid="0" data-has-pending="0" data-aw-media-drag="1" hidden>
              <button type="button" class="aw-fs-edge-tab" data-aw-fs-drag="1" aria-label="展开全屏工具条" title="点击展开全屏工具条 · 按住可拖动到四边停靠">
                <span class="aw-fs-edge-tab-bar" aria-hidden="true"></span>
                <span class="aw-fs-edge-tab-dot" aria-hidden="true"></span>
              </button>
              <div class="aw-fs-toolbar-inner">
                <button type="button" class="aw-fs-grip" data-aw-fs-drag="1" title="按住拖动到四边停靠" aria-label="拖动全屏工具条">${MEDIA_ICONS.grip}</button>
                <button type="button" class="aw-media-play-btn aw-fs-play-btn" data-aw-fs-act="play" data-playing="0" title="播放 (Space)">${MEDIA_ICONS.play}</button>
                <button type="button" class="aw-fs-tb-btn aw-fs-step-btn" data-aw-fs-act="step-back" title="上一帧 (,)">${MEDIA_ICONS.stepBack}</button>
                <button type="button" class="aw-fs-tb-btn aw-fs-step-btn" data-aw-fs-act="step-fwd" title="下一帧 (.)">${MEDIA_ICONS.stepFwd}</button>
                <button type="button" class="aw-media-time-btn aw-fs-time-btn" data-aw-fs-act="time-toggle" title="点击切换时间码 / 帧号显示">00:00.00 / ${esc(formatTimecode(d.videoMeta?.duration || d.durationSec || 0))}</button>
                <button type="button" class="aw-fs-tb-btn aw-fs-vert-scrub-btn" data-aw-fs-act="vert-scrub" data-active="0" title="展开时间码与进度条">${MEDIA_ICONS.quoteTime}</button>
                <div class="aw-fs-scrub-wrap">
                  <div class="aw-media-scrub aw-fs-scrub" data-aw-wheel-passthrough="1" data-aw-media-drag="1" role="slider" aria-label="全屏视频进度条">
                    <div class="aw-media-scrub-track">
                      <div class="aw-media-scrub-buf"></div>
                      <div class="aw-media-scrub-ab" hidden></div>
                      <div class="aw-media-scrub-fill"></div>
                      <div class="aw-scrub-annot-dots"></div>
                      <div class="aw-media-scrub-thumb"></div>
                    </div>
                  </div>
                  <button type="button" class="aw-fs-horiz-zoom-pill" data-aw-scrub-zoom="reset" data-zoomed="0" hidden title="当前时间轴缩放倍率，点击恢复完整视图">1×</button>
                </div>
                <button type="button" class="aw-fs-tb-btn" data-aw-fs-act="annot" data-active="0" title="开启或关闭画面圈选">${MEDIA_ICONS.annotate}<span class="aw-fs-btn-lbl">圈选</span></button>
                <button type="button" class="aw-fs-tb-btn" data-aw-fs-act="panel" data-active="0" title="展开或收起独立批注面板">${MEDIA_ICONS.notebook}<span class="aw-fs-btn-lbl">批注面板</span><span class="aw-fs-panel-badge" hidden>0</span></button>
                <button type="button" class="aw-fs-tb-btn" data-aw-fs-act="tools" data-active="0" title="工具（循环 / 倍速 / 音量 / 波形 / 缩放 / 棋盘格 / 截帧）">${MEDIA_ICONS.tools}<span class="aw-fs-btn-lbl">工具</span></button>
                <div class="aw-fs-send-split">
                  <button type="button" class="aw-fs-ai-btn" data-aw-fs-act="send-ai" data-has-annot="0" disabled title="暂无待发批注">${MEDIA_ICONS.sendAi}<span class="aw-fs-btn-lbl">发给 AI</span></button>
                  <button type="button" class="aw-fs-ai-caret" data-aw-fs-act="send-menu" data-active="0" title="更多发送选项">${MEDIA_ICONS.chevronDown}</button>
                </div>
                <button type="button" class="aw-fs-tb-btn" data-aw-fs-act="pin" data-active="${fsStripPinned ? '1' : '0'}" title="固定全屏工具条">${MEDIA_ICONS.pin}</button>
                <button type="button" class="aw-fs-tb-btn" data-aw-fs-act="collapse" title="收起为贴边细条">${MEDIA_ICONS.collapseEdge}</button>
                <button type="button" class="aw-fs-tb-btn" data-aw-fs-act="exit" title="退出全屏 (Esc)">${MEDIA_ICONS.exitFullscreen}</button>
              </div>
            </div>

            <div class="aw-fs-annot-panel" data-drawing-avoid="0" data-resized="${fsAnnotPanelSize ? '1' : '0'}" data-free-corner="sw" data-aw-media-drag="1" hidden>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-n" data-aw-fs-panel-resize="n" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-s" data-aw-fs-panel-resize="s" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-w" data-aw-fs-panel-resize="w" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-e" data-aw-fs-panel-resize="e" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-nw" data-aw-fs-panel-resize="nw" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-ne" data-aw-fs-panel-resize="ne" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-sw" data-aw-fs-panel-resize="sw" title="拖动调整批注面板大小" aria-hidden="true"></div>
              <div class="aw-fs-panel-resizer aw-fs-panel-resizer-se" data-aw-fs-panel-resize="se" title="拖动调整批注面板大小" aria-hidden="true"></div>
              <div class="aw-fs-annot-panel-inner">
                <div class="aw-fs-annot-panel-head" data-aw-fs-panel-drag="1" title="按住拖动移动面板，双击恢复默认尺寸">
                  <div class="aw-fs-panel-title-wrap">
                    <span class="aw-fs-panel-grip" aria-hidden="true">${MEDIA_ICONS.grip}</span>
                    <strong>批注面板</strong>
                    <span class="aw-fs-panel-head-count" hidden>0 条待发</span>
                  </div>
                  <button type="button" class="aw-fs-tb-btn aw-fs-panel-close" data-aw-fs-act="close-panel" title="收起批注面板 (Esc)" aria-label="收起批注面板">${MEDIA_ICONS.close}</button>
                </div>
                <div class="aw-fs-annot-panel-body"></div>
              </div>
            </div>

            <div class="aw-fs-inline-note" data-aw-media-drag="1" hidden>
              <div class="aw-fs-inline-card">
                <div class="aw-fs-inline-head" data-aw-fs-inline-drag="1" title="按住此处拖动输入框位置">
                  <span class="aw-fs-inline-grip" aria-hidden="true">${MEDIA_ICONS.grip}</span>
                  <span class="aw-fs-inline-dot" aria-hidden="true"></span>
                  <span class="aw-fs-inline-meta">#1 · 00:00.00</span>
                  <button type="button" class="aw-fs-inline-close" data-aw-fs-inline-act="close" title="收起输入框 (Esc)" aria-label="关闭">${MEDIA_ICONS.close}</button>
                </div>
                <div class="aw-fs-inline-body">
                  <textarea class="aw-fs-inline-input" rows="1" placeholder="输入批注说明（回车保存，Shift+回车换行）" autocomplete="off"></textarea>
                  <button type="button" class="aw-fs-inline-save" data-aw-fs-inline-act="save">保存</button>
                </div>
              </div>
            </div>

            <div class="aw-media-sprite-pop" hidden>
              <div class="aw-media-sprite-thumb" hidden></div>
              <div class="aw-media-sprite-cap">00:00.00</div>
            </div>

            <div class="aw-video-controls-dock">
              <div class="aw-media-scrub" data-aw-wheel-passthrough="1" data-aw-media-drag="1" role="slider" aria-label="视频进度条">
                <div class="aw-media-scrub-track">
                  <div class="aw-media-scrub-buf"></div>
                  <div class="aw-media-scrub-ab" hidden></div>
                  <div class="aw-media-scrub-fill"></div>
                  <div class="aw-scrub-annot-dots"></div>
                  <div class="aw-media-scrub-thumb"></div>
                </div>
              </div>
              ${buildScrubZoomRailHtml()}

              <div class="aw-cut-inspector-slot"></div>
              <div class="aw-video-wave-drawer" ${videoWaveOpen ? '' : 'hidden'}></div>

              <div class="aw-media-transport">
                <div class="aw-media-tr-left">
                  <button type="button" class="aw-media-play-btn" data-aw-media-act="play" data-playing="0" title="播放 (Space)">${MEDIA_ICONS.play}</button>
                  <div class="aw-media-step-group" role="group" aria-label="逐帧步进">
                    <button type="button" class="aw-media-step-btn" data-aw-vid-act="step-back" title="上一帧 (,)">${MEDIA_ICONS.stepBack}</button>
                    <button type="button" class="aw-media-step-btn" data-aw-vid-act="step-fwd" title="下一帧 (.)">${MEDIA_ICONS.stepFwd}</button>
                  </div>
                  <button type="button" class="aw-media-time-btn" data-aw-media-act="time-toggle" title="点击切换时间码 / 帧号显示">00:00.00 / ${esc(formatTimecode(d.videoMeta?.duration || d.durationSec || 0))}</button>
                </div>
                <div class="aw-media-tr-right">
                  <button type="button" class="aw-media-zoom-reset-btn" data-aw-vid-zoom-reset="1" hidden title="点击、双击画面或按 0 恢复 1:1 原大小">${MEDIA_ICONS.zoomReset}<span>1:1 复原</span></button>
                  <button type="button" class="aw-media-ctrl-btn" data-aw-media-act="vol" data-active="0" title="音量与 200% 无损增益">${MEDIA_ICONS.volume}</button>
                  <button type="button" class="aw-media-ctrl-btn" data-aw-doc-act="vspeed" data-active="${playbackRate !== 1 ? '1' : '0'}" title="切换播放倍速"><span class="aw-vspeed-txt">${formatRateLabel(playbackRate)}</span></button>
                  ${qualityBtnHtml}
                  <button type="button" class="aw-media-ctrl-btn" data-aw-doc-act="vloop" data-active="${loopEnabled ? '1' : '0'}" title="循环播放（有 A-B 选区时循环选区）">${MEDIA_ICONS.loop}</button>
                  <button type="button" class="aw-media-ctrl-btn" data-aw-vid-act="annotate-toggle" data-active="0" title="开启画面圈选与批注本">${MEDIA_ICONS.annotate}<span class="aw-media-btn-lbl">圈选批注</span></button>
                  ${typeof opts.onDetectCuts === 'function' ? `<button type="button" class="aw-media-ctrl-btn" data-aw-vid-act="cut-inspector" data-active="0" title="按需切点检测与 ±3 帧接缝微检 ([ / ] 快跳)"><svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg><span class="aw-media-btn-lbl">切点</span></button>` : ''}
                  <button type="button" class="aw-media-ctrl-btn" data-aw-vid-act="tools-menu" data-active="0" title="画面工具（同步波形 / 棋盘格 / 1:1 复原 / 复制与保存帧）">${MEDIA_ICONS.tools}<span class="aw-media-btn-lbl">工具</span>${MEDIA_ICONS.chevronDown}</button>
                  <button type="button" class="aw-media-ctrl-btn" data-aw-vid-act="fullscreen" data-active="0" title="进入全屏">${MEDIA_ICONS.fullscreen}<span class="aw-media-btn-lbl">全屏</span></button>
                  <div class="aw-media-send-split">
                    <button type="button" class="aw-media-ai-btn" data-aw-vid-act="capture-ai" data-has-annot="0" title="截取当前高清帧并填入主对话栏">${MEDIA_ICONS.sendAi}<span>发给 AI</span></button>
                    <button type="button" class="aw-media-ai-caret" data-aw-media-act="send-menu" data-active="0" title="更多发送选项">${MEDIA_ICONS.chevronDown}</button>
                  </div>
                </div>
              </div>

              <div class="aw-annot-recovery-banner" hidden></div>

              ${buildNotebookHtml()}

              <div class="aw-video-meta-strip">
                ${chips.map((c) => `<span>${esc(c)}</span>`).join('<span class="aw-video-meta-dot">·</span>')}
                ${d.strategyReason ? `<span class="aw-video-meta-dot">·</span><span>${esc(d.strategyReason)}</span>` : ''}
              </div>
            </div>
          </div>
        `;
        mediaEl = hostEl.querySelector('video.aw-video-el');
      }

      // Mount Waveform Canvas
      const waveHost = isAudio ? hostEl.querySelector('.aw-audio-wave-host') : hostEl.querySelector('.aw-video-wave-drawer');
      if (waveHost) {
        waveDeck = createWaveformDeck({
          containerEl: waveHost,
          doc,
          win,
          compact: isVideo,
          getState: () => ({
            duration: getTotalDuration(),
            currentTime: getEffectiveTime(),
            playing: Boolean(mediaEl && !mediaEl.paused && !mediaEl.ended),
            waveform,
            waveformPending,
            waveformEmpty,
            waveformUnavailableMsg,
            viewMode,
            loopA,
            loopB,
            annotationPins: getAllPendingPins(),
          }),
          getSpectrumBins: (arr) => gainEngine.getFrequencyData(arr),
          onSeek: (sec) => seekTo(sec),
          onSetLoop: (a, b) => setLoopRange(a, b),
          onHover: isVideo ? (t, cx, rect) => showSpriteHoverPreview(t, cx, rect) : null,
          onLeave: isVideo ? () => hideSpriteHoverPreview() : null,
          onZoomChange: (z) => {
            const zBtn = hostEl.querySelector('[data-aw-wave-zoom-reset]');
            if (zBtn) {
              zBtn.hidden = z <= 1.05;
              zBtn.textContent = `${z.toFixed(1)}× · 复位`;
            }
          },
        });
      }

      // Wire <audio> / <video> events
      if (mediaEl) {
        mediaEl.playbackRate = playbackRate;
        mediaEl.loop = loopEnabled;
        if (baseSrc) mediaEl.src = baseSrc;
        lastPresentedMediaTime = null; rvfcHandle = 0;
        if (isVideo && typeof mediaEl.requestVideoFrameCallback === 'function') {
          const onRvfc = (_now, meta) => { if (disposed || !mediaEl) return; if (Number.isFinite(meta?.mediaTime)) lastPresentedMediaTime = meta.mediaTime; rvfcHandle = mediaEl.requestVideoFrameCallback(onRvfc); };
          rvfcHandle = mediaEl.requestVideoFrameCallback(onRvfc);
        }

        mediaEl.addEventListener('play', () => {
          if (disposed || !mediaEl) return;
          syncPlayBtnUi();
          startUiSyncLoop();
          startPlayStallWatchdog();
          waveDeck?.startAnim?.();
          if (isFullscreen) wakeFullscreenControls();
        });
        mediaEl.addEventListener('pause', () => {
          if (disposed || !mediaEl) return;
          stopPlayStallWatchdog();
          syncPlayBtnUi();
          syncTimeUi();
          waveDeck?.redraw?.();
          if (isVideo) drawAnnotOverlay();
          if (isFullscreen) wakeFullscreenControls();
        });
        mediaEl.addEventListener('ended', () => {
          if (disposed || !mediaEl) return;
          stopPlayStallWatchdog();
          clearSeekWatchdog();
          hideBufferPill();
          if (loopA !== null && loopB !== null && loopB > loopA + 0.05) {
            seekTo(loopA);
            try {
              const p = mediaEl.play();
              if (p && typeof p.catch === 'function') p.catch(() => {});
            } catch {}
            return;
          }
          syncPlayBtnUi();
          waveDeck?.redraw?.();
        });
        const onMediaSeekOrTime = () => {
          if (disposed || !mediaEl) return;
          const cur = getEffectiveTime();
          if (loopA !== null && loopB !== null && loopB > loopA + 0.05 && !mediaEl.paused && cur >= loopB) {
            seekTo(loopA);
            return;
          }
          if (!mediaEl.paused && !mediaEl.ended && Math.abs(cur - lastPlayProgressSec) >= 0.015) {
            lastPlayProgressSec = cur;
            lastPlayProgressAt = Date.now();
            if (!mediaEl.seeking) {
              clearSeekWatchdog();
              hideBufferPill();
              autoRecoveryAttempts = 0;
              manualReloadNeeded = false;
            }
          }
          syncTimeUi();
          syncScrubUi();
          waveDeck?.redraw?.();
          if (isVideo) drawAnnotOverlay();
        };
        mediaEl.addEventListener('timeupdate', onMediaSeekOrTime);
        mediaEl.addEventListener('seeking', () => {
          if (disposed || !mediaEl) return;
          if (!scrubbingActive && hasRecoverableHttpStream()) {
            scheduleBufferPill(isAudio ? '正在缓冲音频…' : '正在定位画面…');
            armSeekWatchdog(lastSeekTargetSec !== null ? lastSeekTargetSec : getEffectiveTime());
          }
          onMediaSeekOrTime();
        });
        mediaEl.addEventListener('seeked', () => {
          if (disposed || !mediaEl) return;
          clearSeekWatchdog();
          hideBufferPill();
          autoRecoveryAttempts = 0;
          manualReloadNeeded = false;
          lastSeekTargetSec = null;
          recoveryAnchorSec = null;
          lastPlayProgressSec = getEffectiveTime();
          lastPlayProgressAt = Date.now();
          lastPlayBufferedEnd = getBufferedEndAround(lastPlayProgressSec);
          onMediaSeekOrTime();
        });
        const onMediaWaitingOrStalled = () => {
          if (disposed || !mediaEl || scrubbingActive) return;
          if (hasRecoverableHttpStream() && (mediaEl.seeking || mediaEl.readyState < 3)) {
            scheduleBufferPill(isAudio ? '正在缓冲音频…' : '正在缓冲画面…');
            if (mediaEl.seeking) {
              armSeekWatchdog(lastSeekTargetSec !== null ? lastSeekTargetSec : getEffectiveTime());
            } else if (!mediaEl.paused && !mediaEl.ended) {
              startPlayStallWatchdog();
            }
          }
        };
        mediaEl.addEventListener('waiting', onMediaWaitingOrStalled);
        mediaEl.addEventListener('stalled', onMediaWaitingOrStalled);
        const onMediaReadyStateOk = () => {
          if (disposed || !mediaEl) return;
          if (!mediaEl.seeking) {
            clearSeekWatchdog();
            hideBufferPill();
            autoRecoveryAttempts = 0;
            manualReloadNeeded = false;
          }
        };
        mediaEl.addEventListener('loadeddata', onMediaReadyStateOk);
        mediaEl.addEventListener('canplay', onMediaReadyStateOk);
        mediaEl.addEventListener('playing', () => {
          if (disposed || !mediaEl) return;
          lastPlayProgressSec = getEffectiveTime();
          lastPlayProgressAt = Date.now();
          onMediaReadyStateOk();
        });
        mediaEl.addEventListener('progress', () => {
          if (!disposed && mediaEl) syncScrubUi();
        });
        mediaEl.addEventListener('loadedmetadata', () => {
          if (disposed || !mediaEl) return;
          hadLoadedOnce = true;
          if (pendingQualityResume) {
            const resumeJob = pendingQualityResume;
            pendingQualityResume = null;
            const dur = getTotalDuration();
            const clamped = dur > 0 ? Math.max(0, Math.min(dur, resumeJob.sec)) : Math.max(0, resumeJob.sec);
            try { mediaEl.currentTime = clamped; } catch {}
            if (resumeJob.play) {
              try {
                const p = mediaEl.play();
                if (p && typeof p.catch === 'function') p.catch(() => {});
              } catch {}
            }
          }
          syncTimeUi();
          syncScrubZoomUi();
          syncScrubUi();
          renderScrubAnnotDots();
          cutInspector?.syncTicks?.();
          waveDeck?.redraw?.();
          if (isVideo && mediaEl.videoWidth === 0 && mediaEl.videoHeight === 0 && d.videoMeta?.width > 0) {
            const hint = d.ffmpegAvailable
              ? '内置解码器未能解出视频画面，请点击下方使用系统播放器打开。'
              : '视频音轨可识别但画面编码不受浏览器原生支持（例如 HEVC / ProRes）；安装本机 ffmpeg 后可自动转码播放。';
            void tryBlobFallbackOrError(hint);
          }
        });
        mediaEl.addEventListener('error', () => {
          if (disposed || !mediaEl) return;
          if (recoveryInFlight) return;
          if (hadLoadedOnce && hasRecoverableHttpStream() && autoRecoveryAttempts < 2) {
            void recoverStalledMediaStream('media_error');
            return;
          }
          // Before giving up on initial load, if `crossorigin="anonymous"` was active, retry once without
          // CORS mode (handles Electron cross-origin media rejection while preserving playback).
          if (!hadLoadedOnce && !crossOriginDegraded && hasRecoverableHttpStream() && mediaEl.hasAttribute('crossorigin')) {
            crossOriginDegraded = true;
            const curSrc = String(curData?.streamUrl || curData?.relStreamUrl || mediaEl.currentSrc || mediaEl.src || '');
            if (curSrc) {
              try {
                mediaEl.removeAttribute('crossorigin');
                mediaEl.crossOrigin = null;
                mediaEl.src = appendStreamCacheBuster(curSrc, ++streamReloadSeq);
                mediaEl.load();
                return;
              } catch {}
            }
          }
          // Even before initial playback loads, if sidecar rotated its mediaToken or restarted,
          // check once via onPollVideoReady whether a fresh streamUrl is available before giving up.
          if (!hadLoadedOnce && hasRecoverableHttpStream() && autoRecoveryAttempts < 1 && typeof opts.onPollVideoReady === 'function' && curData?.path) {
            const curSrcBefore = String(mediaEl.currentSrc || mediaEl.src || curData?.streamUrl || curData?.relStreamUrl || '');
            autoRecoveryAttempts += 1;
            recoveryInFlight = true;
            void (async () => {
              try {
                const fresh = await opts.onPollVideoReady(curData.path, { quality: activeQuality });
                if (disposed || !mediaEl) return;
                const freshUrl = String(fresh?.streamUrl || fresh?.relStreamUrl || '');
                if (fresh?.ok && fresh.ready !== false && freshUrl && freshUrl !== curSrcBefore) {
                  curData = { ...curData, ...fresh };
                  recoveryInFlight = false;
                  mediaEl.src = freshUrl;
                  mediaEl.load();
                  return;
                }
              } catch {}
              recoveryInFlight = false;
              if (disposed || !mediaEl) return;
              clearAllMediaWatchdogs();
              const code = mediaEl?.error?.code;
              const errMsg = mediaEl?.error?.message || '';
              const diagRes = await probeStreamDiagnostics(curSrcBefore, {
                reason: 'initial_media_error',
                errCode: code,
                errMsg,
              });
              if (disposed) return;
              const isTransportDiag =
                diagRes?.diag?.httpProbe &&
                !/^(skipped|head_200|head_206)$/.test(diagRes.diag.httpProbe);
              const hint = isTransportDiag
                ? `${diagRes.pillText}（${diagRes.diag.httpProbe}）`
                : !d.ffmpegAvailable
                ? '本机未检测到 ffmpeg，无法自动转码该编码格式；可安装 ffmpeg 或使用系统播放器打开。'
                : code === 4
                ? `当前${isAudio ? '音频' : '视频'}编码或容器不受内置解码器支持，请使用系统播放器打开。`
                : `${isAudio ? '音频' : '视频'}流加载失败，请重试或使用系统播放器打开。`;
              void tryBlobFallbackOrError(hint);
            })();
            return;
          }
          clearAllMediaWatchdogs();
          const code = mediaEl?.error?.code;
          const errMsg = mediaEl?.error?.message || '';
          const failSrc = String(mediaEl.currentSrc || mediaEl.src || curData?.streamUrl || curData?.relStreamUrl || '');
          void (async () => {
            const diagRes = await probeStreamDiagnostics(failSrc, {
              reason: 'terminal_media_error',
              errCode: code,
              errMsg,
            });
            if (disposed) return;
            const isTransportDiag =
              diagRes?.diag?.httpProbe &&
              !/^(skipped|head_200|head_206)$/.test(diagRes.diag.httpProbe);
            const hint = isTransportDiag
              ? `${diagRes.pillText}（${diagRes.diag.httpProbe}）`
              : !d.ffmpegAvailable
              ? '本机未检测到 ffmpeg，无法自动转码该编码格式；可安装 ffmpeg 或使用系统播放器打开。'
              : code === 4
              ? `当前${isAudio ? '音频' : '视频'}编码或容器不受内置解码器支持，请使用系统播放器打开。`
              : `${isAudio ? '音频' : '视频'}流加载失败，请重试或使用系统播放器打开。`;
            void tryBlobFallbackOrError(hint);
          })();
        });
      }

      // Helper for setting playback rate with vertical odometer digit roll
      function applySpeedIndex(nextIdx, btnEl) {
        const clamped = ((nextIdx % SPEED_STEPS.length) + SPEED_STEPS.length) % SPEED_STEPS.length;
        const prevRate = playbackRate;
        speedIdx = clamped;
        playbackRate = SPEED_STEPS[speedIdx];
        if (mediaEl) mediaEl.playbackRate = playbackRate;
        const targetBtn = btnEl || hostEl.querySelector('[data-aw-doc-act="vspeed"]');
        if (targetBtn) {
          animateSpeedRoll(targetBtn, prevRate, playbackRate);
          targetBtn.setAttribute('data-active', playbackRate !== 1 ? '1' : '0');
        }
      }

      // Wire Transport Actions (each control has its own signature motion; ONLY Play keeps the radiant halo)
      hostEl.querySelector('[data-aw-media-act="play"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const willPlay = Boolean(mediaEl && mediaEl.paused);
        triggerPlayHalo(e.currentTarget, willPlay);
        togglePlay();
      });
      hostEl.querySelector('[data-aw-media-act="time-toggle"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isVideo) {
          timecodeMode = timecodeMode === 'clock' ? 'smpte' : 'clock';
          triggerShortFx(e.currentTarget, 'data-aw-time-flip', '1', 260);
          syncTimeUi();
        }
      });
      hostEl.querySelector('[data-aw-media-act="vol"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openVolumePopover(e.currentTarget);
      });
      hostEl.querySelector('[data-aw-doc-act="vspeed"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        applySpeedIndex(speedIdx + 1, e.currentTarget);
      });
      hostEl.querySelector('[data-aw-doc-act="vloop"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        loopEnabled = !loopEnabled;
        if (mediaEl) mediaEl.loop = loopEnabled;
        const hasAb = loopA !== null && loopB !== null && loopB > loopA + 0.05;
        e.currentTarget.setAttribute('data-active', loopEnabled || hasAb ? '1' : '0');
        triggerLoopSpin(e.currentTarget, loopEnabled);
      });
      hostEl.querySelector('[data-aw-media-act="send-menu"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openSendMenuPopover(e.currentTarget);
      });

      // Shared Notebook toolbar bindings (both Audio & Video)
      const notebookEl = hostEl.querySelector('.aw-annot-notebook');
      if (notebookEl) {
        notebookEl.querySelector('[data-aw-annot-act="archive"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          archiveOpen = !archiveOpen;
          e.currentTarget.setAttribute('data-active', archiveOpen ? '1' : '0');
          if (archiveOpen) {
            const scrollBody = notebookEl.querySelector('.aw-annot-scroll-body');
            if (scrollBody) scrollBody.scrollTop = 0;
            void loadArchiveRecords();
          } else {
            renderArchiveDrawer();
          }
        });
        notebookEl.querySelector('[data-aw-annot-act="new"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          createNewAnnotation({ attachCurrentTime: true, focusInput: true });
        });
        notebookEl.querySelector('[data-aw-annot-act="close"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleAnnotDrawer(false);
        });
        if (isAudio) {
          notebookEl.querySelector('[data-aw-annot-act="undo"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(e.currentTarget, 'data-aw-undo-fx', '1', 280);
            undoAnnotationAction();
          });
          notebookEl.querySelector('[data-aw-annot-act="redo"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(e.currentTarget, 'data-aw-redo-fx', '1', 280);
            redoAnnotationAction();
          });
        }
      }

      // Audio-specific controls
      if (isAudio) {
        hostEl.querySelector('[data-aw-media-act="marker"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerPenFx(e.currentTarget, true);
          createNewAnnotation({ attachCurrentTime: true, focusInput: true });
        });
        hostEl.querySelector('[data-aw-media-act="quote-ai"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const btn = e.currentTarget;
          if (getPendingAnnotations().length > 0) {
            void sendPendingAnnotationsToAi({ triggerBtn: btn });
          } else {
            void sendTimecodeQuoteToAi({ triggerBtn: btn });
          }
        });
        for (const mBtn of hostEl.querySelectorAll('[data-aw-wave-mode]')) {
          mBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (mBtn.disabled) return;
            const prevMode = viewMode;
            viewMode = mBtn.getAttribute('data-aw-wave-mode') || 'mirror';
            for (const b2 of hostEl.querySelectorAll('[data-aw-wave-mode]')) {
              b2.setAttribute('data-active', b2.getAttribute('data-aw-wave-mode') === viewMode ? '1' : '0');
            }
            if (viewMode === 'spectrum' && mediaEl) {
              gainEngine.ensureSpectrumReady(mediaEl);
              if (!mediaEl.paused) waveDeck?.startAnim?.();
            }
            if (isClickMotionActive() && prevMode !== viewMode) {
              waveDeck?.triggerModeMorph?.(prevMode, viewMode);
            } else {
              waveDeck?.redraw?.();
            }
          });
        }
        hostEl.querySelector('[data-aw-wave-zoom-reset]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerShortFx(hostEl.querySelector('.aw-audio-wave-host'), 'data-aw-zoom-rebound', '1', 300);
          waveDeck?.resetZoom?.();
        });
      }

      // Video-specific controls, fullscreen 4-edge dockable toolbar, decoupled panel, inline note, zoom/pan & annotation drawing
      if (isVideo) {
        const stageEl = hostEl.querySelector('.aw-video-stage');
        const toolbarEl = hostEl.querySelector('.aw-fs-toolbar');
        const paletteEl = hostEl.querySelector('.aw-fs-draw-palette');
        const panelEl = hostEl.querySelector('.aw-fs-annot-panel');
        const inlineEl = hostEl.querySelector('.aw-fs-inline-note');
        const guideEl = hostEl.querySelector('.aw-fs-dock-guide');

        if (stageEl) {
          const onFsActivity = (ev) => {
            if (!isFullscreen) return;
            if (fsEdge !== 'top') {
              const rect = stageEl.getBoundingClientRect();
              const relY = ev && Number.isFinite(ev.clientY) ? ev.clientY - rect.top : 999;
              const nextTopReveal = relY <= 58 || Boolean(ev?.target?.closest?.('.aw-video-fs-topbar'));
              if (nextTopReveal !== fsTopbarRevealed) {
                fsTopbarRevealed = nextTopReveal;
                syncFsToolbarUi();
              }
            }
            wakeFullscreenControls();
          };
          stageEl.addEventListener('pointermove', onFsActivity);
          stageEl.addEventListener('pointerdown', onFsActivity);
        }

        // Helper for shared annotation tool/color/undo/clear bindings (normal notebook & fullscreen palette)
        const bindAnnotControlContainer = (rootEl) => {
          if (!rootEl) return;
          rootEl.querySelectorAll('[data-aw-annot-tool]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              annotTool = btn.getAttribute('data-aw-annot-tool') || 'rect';
              if (!annotMode) annotMode = true;
              triggerShortFx(btn, 'data-aw-tool-fx', '1', 260);
              syncAnnotControlsUi();
            });
          });
          rootEl.querySelectorAll('[data-aw-annot-color]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              const hex = btn.getAttribute('data-aw-annot-color') || ANNOT_COLORS[0];
              annotColor = hex;
              triggerShortFx(btn, 'data-aw-swatch-fx', '1', 280);
              const selCtx = findSelectedShapeContext();
              if (selCtx && annotTool === 'select') {
                if (selCtx.shape.color !== hex) {
                  flushPendingTextEdit({ silent: true });
                  const beforeSnapshot = captureAnnotationHistoryState();
                  selCtx.shape.color = hex;
                  pushAnnotationHistorySnapshot('修改圈选颜色', beforeSnapshot);
                }
                drawAnnotOverlay();
                schedulePersistAnnotations({ immediate: true });
              }
              syncAnnotControlsUi();
            });
          });
          rootEl.querySelector('[data-aw-annot-act="undo"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(e.currentTarget, 'data-aw-undo-fx', '1', 280);
            undoAnnotationAction();
          });
          rootEl.querySelector('[data-aw-annot-act="redo"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(e.currentTarget, 'data-aw-redo-fx', '1', 280);
            redoAnnotationAction();
          });
          rootEl.querySelector('[data-aw-annot-act="clear"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(e.currentTarget, 'data-aw-clear-fx', '1', 280);
            clearShapesOnCurrentFrame();
          });
        };

        // Fullscreen Toolbar: hover stability (zero geometry change), 4-edge smooth drag & snap, actions
        if (toolbarEl) {
          toolbarEl.addEventListener('pointerdown', (e) => e.stopPropagation());
          toolbarEl.addEventListener('click', (e) => e.stopPropagation());
          toolbarEl.addEventListener('pointerenter', () => {
            fsPointerOverToolbarOrPanel = true;
            clearFsIdleTimer();
            setFsIdleState(false);
          });
          toolbarEl.addEventListener('pointerleave', () => {
            fsPointerOverToolbarOrPanel = false;
            if (isFullscreen) wakeFullscreenControls();
          });

          toolbarEl.querySelector('[data-aw-fs-act="play"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerPlayHalo(e.currentTarget, Boolean(mediaEl && mediaEl.paused));
            togglePlay();
          });
          toolbarEl.querySelector('[data-aw-fs-act="step-back"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerDirectionalNudge(e.currentTarget, -1);
            stepVideoFrame(-1);
          });
          toolbarEl.querySelector('[data-aw-fs-act="step-fwd"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerDirectionalNudge(e.currentTarget, 1);
            stepVideoFrame(1);
          });
          toolbarEl.querySelector('[data-aw-fs-act="time-toggle"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            timecodeMode = timecodeMode === 'clock' ? 'smpte' : 'clock';
            triggerShortFx(e.currentTarget, 'data-aw-time-flip', '1', 260);
            syncTimeUi();
          });
          toolbarEl.querySelector('[data-aw-fs-act="vert-scrub"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openFsVertScrubPopover(e.currentTarget);
          });
          toolbarEl.querySelector('[data-aw-fs-act="annot"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeAllMediaPopovers();
            const entering = !annotMode;
            triggerPenFx(e.currentTarget, entering);
            setAnnotMode(entering);
          });
          toolbarEl.querySelector('[data-aw-fs-act="panel"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            closeAllMediaPopovers();
            setFsAnnotPanelOpen(!fsAnnotPanelOpen);
          });
          toolbarEl.querySelector('[data-aw-fs-act="tools"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openToolsPopover(e.currentTarget);
          });
          toolbarEl.querySelector('[data-aw-fs-act="send-ai"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (getPendingAnnotations().length > 0) {
              void sendPendingAnnotationsToAi({ triggerBtn: e.currentTarget });
            }
          });
          toolbarEl.querySelector('[data-aw-fs-act="send-menu"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openSendMenuPopover(e.currentTarget);
          });
          toolbarEl.querySelector('[data-aw-fs-act="pin"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            triggerShortFx(e.currentTarget, 'data-aw-pin-fx', fsStripPinned ? 'off' : 'on', 260);
            toggleFsStripPin();
          });
          toolbarEl.querySelector('[data-aw-fs-act="collapse"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            setFsToolbarCollapsed(true, { persist: true });
          });
          toolbarEl.querySelector('[data-aw-fs-act="exit"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            exitFullscreen();
          });

          // Smooth 4-edge drag & magnetic snap (never changes orientation mid-drag)
          let tbDragging = false;
          let tbMoved = false;
          let tbStartX = 0;
          let tbStartY = 0;
          let tbPreviewEdge = fsEdge;
          let tbPreviewOffset = fsOffset;
          let suppressTabClick = false;

          const updateDockGuidePreview = (edge, ratio) => {
            if (!guideEl || !stageEl) return;
            const sr = stageEl.getBoundingClientRect();
            const sw = Math.max(240, sr.width || stageEl.clientWidth || 1000);
            const sh = Math.max(180, sr.height || stageEl.clientHeight || 700);
            const isHoriz = edge === 'bottom' || edge === 'top';
            guideEl.hidden = false;
            guideEl.setAttribute('data-edge', edge);
            if (isHoriz) {
              const gW = Math.min(240, Math.max(96, sw * 0.28));
              const gx = Math.max(12, Math.min(sw - gW - 12, sw * ratio - gW / 2));
              guideEl.style.left = `${Math.round(gx)}px`;
              guideEl.style.top = edge === 'top' ? '6px' : `${Math.round(sh - 12)}px`;
              guideEl.style.width = `${Math.round(gW)}px`;
              guideEl.style.height = '6px';
            } else {
              const gH = Math.min(220, Math.max(96, sh * 0.3));
              const gy = Math.max(12, Math.min(sh - gH - 12, sh * ratio - gH / 2));
              guideEl.style.left = edge === 'left' ? '6px' : `${Math.round(sw - 12)}px`;
              guideEl.style.top = `${Math.round(gy)}px`;
              guideEl.style.width = '6px';
              guideEl.style.height = `${Math.round(gH)}px`;
            }
          };

          toolbarEl.querySelectorAll('[data-aw-fs-drag="1"]').forEach((handle) => {
            const isEdgeTab = handle.classList.contains('aw-fs-edge-tab');
            handle.addEventListener('pointerdown', (e) => {
              if (e.button !== 0 || !isFullscreen) return;
              e.stopPropagation();
              e.preventDefault();
              tbDragging = true;
              tbMoved = false;
              tbStartX = e.clientX;
              tbStartY = e.clientY;
              tbPreviewEdge = fsEdge;
              tbPreviewOffset = fsOffset;
              try { handle.setPointerCapture(e.pointerId); } catch {}
            });
            handle.addEventListener('pointermove', (e) => {
              if (!tbDragging) return;
              const dx = e.clientX - tbStartX;
              const dy = e.clientY - tbStartY;
              if (!tbMoved && Math.hypot(dx, dy) >= 6) {
                tbMoved = true;
                fsToolbarDragging = true;
                toolbarEl.setAttribute('data-dragging', '1');
                clearFsIdleTimer();
                setFsIdleState(false);
                closeAllMediaPopovers({ immediate: true, includeAttachedScrub: true });
              }
              if (!tbMoved) return;
              toolbarEl.style.transform = `translate3d(${Math.round(dx)}px, ${Math.round(dy)}px, 0)`;

              const sr = stageEl?.getBoundingClientRect?.() || {
                left: 0,
                top: 0,
                right: win.innerWidth || 1200,
                bottom: win.innerHeight || 800,
                width: win.innerWidth || 1200,
                height: win.innerHeight || 800,
              };
              const dists = [
                { edge: 'bottom', d: Math.max(0, sr.bottom - e.clientY) },
                { edge: 'top', d: Math.max(0, e.clientY - sr.top) },
                { edge: 'left', d: Math.max(0, e.clientX - sr.left) },
                { edge: 'right', d: Math.max(0, sr.right - e.clientX) },
              ];
              dists.sort((a, b) => a.d - b.d);
              tbPreviewEdge = dists[0].edge;
              if (tbPreviewEdge === 'bottom' || tbPreviewEdge === 'top') {
                const rawR = sr.width > 20 ? (e.clientX - sr.left) / sr.width : 0.5;
                tbPreviewOffset = Math.max(0.08, Math.min(0.92, rawR));
              } else {
                const rawR = sr.height > 20 ? (e.clientY - sr.top) / sr.height : 0.5;
                tbPreviewOffset = Math.max(0.08, Math.min(0.92, rawR));
              }
              updateDockGuidePreview(tbPreviewEdge, tbPreviewOffset);
            });
            const endToolbarDrag = (e) => {
              if (!tbDragging) return;
              tbDragging = false;
              const wasMoved = tbMoved;
              tbMoved = false;
              fsToolbarDragging = false;
              toolbarEl.setAttribute('data-dragging', '0');
              toolbarEl.style.transform = '';
              if (guideEl) guideEl.hidden = true;
              try { handle.releasePointerCapture(e.pointerId); } catch {}
              if (wasMoved) {
                suppressTabClick = true;
                setTimeout(() => { suppressTabClick = false; }, 160);
                setFsToolbarEdge(tbPreviewEdge, tbPreviewOffset, { persist: true, animateSnap: true });
              } else if (isEdgeTab && e.type === 'pointerup') {
                suppressTabClick = true;
                setTimeout(() => { suppressTabClick = false; }, 160);
                setFsToolbarCollapsed(false, { persist: true });
              }
            };
            handle.addEventListener('pointerup', endToolbarDrag);
            handle.addEventListener('pointercancel', endToolbarDrag);
            if (isEdgeTab) {
              handle.addEventListener('click', (e) => {
                e.stopPropagation();
                if (suppressTabClick) {
                  suppressTabClick = false;
                  return;
                }
                setFsToolbarCollapsed(false, { persist: true });
              });
            }
          });
        }

        // Fullscreen Draw Palette bindings
        if (paletteEl) {
          paletteEl.addEventListener('pointerdown', (e) => e.stopPropagation());
          paletteEl.addEventListener('click', (e) => e.stopPropagation());
          paletteEl.addEventListener('pointerenter', () => {
            fsPointerOverToolbarOrPanel = true;
            clearFsIdleTimer();
            setFsIdleState(false);
          });
          paletteEl.addEventListener('pointerleave', () => {
            fsPointerOverToolbarOrPanel = false;
            if (isFullscreen) wakeFullscreenControls();
          });
          bindAnnotControlContainer(paletteEl);
        }

        // Fullscreen Independent Draggable Annotation Panel
        if (panelEl) {
          panelEl.addEventListener('pointerdown', (e) => e.stopPropagation());
          panelEl.addEventListener('click', (e) => e.stopPropagation());
          panelEl.addEventListener('pointerenter', () => {
            fsPointerOverToolbarOrPanel = true;
            clearFsIdleTimer();
            setFsIdleState(false);
          });
          panelEl.addEventListener('pointerleave', () => {
            fsPointerOverToolbarOrPanel = false;
            if (isFullscreen) wakeFullscreenControls();
          });
          panelEl.querySelector('[data-aw-fs-act="close-panel"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            setFsAnnotPanelOpen(false);
          });

          const panelDragHead = panelEl.querySelector('[data-aw-fs-panel-drag="1"]');
          if (panelDragHead) {
            let pDragging = false;
            let pMoved = false;
            let pStartX = 0;
            let pStartY = 0;
            let pOrigX = 0;
            let pOrigY = 0;
            panelDragHead.addEventListener('pointerdown', (e) => {
              if (e.button !== 0 || e.target?.closest?.('button')) return;
              e.stopPropagation();
              e.preventDefault();
              const sr = stageEl?.getBoundingClientRect?.();
              const pr = panelEl.getBoundingClientRect();
              pDragging = true;
              pMoved = false;
              pStartX = e.clientX;
              pStartY = e.clientY;
              pOrigX = fsAnnotPanelPos ? fsAnnotPanelPos.x : (sr ? pr.left - sr.left : 16);
              pOrigY = fsAnnotPanelPos ? fsAnnotPanelPos.y : (sr ? pr.top - sr.top : 56);
              try { panelDragHead.setPointerCapture(e.pointerId); } catch {}
            });
            panelDragHead.addEventListener('pointermove', (e) => {
              if (!pDragging) return;
              const dx = e.clientX - pStartX;
              const dy = e.clientY - pStartY;
              if (!pMoved && Math.hypot(dx, dy) >= 4) {
                pMoved = true;
                setFsDrawingAvoid(true, { includePanel: false });
              }
              if (!pMoved) return;
              const sr = stageEl?.getBoundingClientRect?.();
              const sw = Math.max(240, sr?.width || stageEl?.clientWidth || 1000);
              const sh = Math.max(180, sr?.height || stageEl?.clientHeight || 700);
              const pw = panelEl.offsetWidth || 352;
              const ph = panelEl.offsetHeight || 300;
              const nx = Math.max(8, Math.min(Math.max(8, sw - pw - 8), pOrigX + dx));
              const ny = Math.max(8, Math.min(Math.max(8, sh - ph - 8), pOrigY + dy));
              fsAnnotPanelPos = { x: Math.round(nx), y: Math.round(ny) };
              updateFsAnnotPanelFreeCorner(panelEl, nx, pw, sw);
              panelEl.style.transform = `translate3d(${Math.round(nx)}px, ${Math.round(ny)}px, 0)`;
            });
            const endPanelDrag = (e) => {
              if (!pDragging) return;
              const didMove = pMoved;
              pDragging = false;
              pMoved = false;
              setFsDrawingAvoid(false);
              try { panelDragHead.releasePointerCapture(e.pointerId); } catch {}
              if (didMove) {
                captureFsAnnotPanelRatioFromCurrentDom();
                saveFsPanelSizePref();
              }
            };
            panelDragHead.addEventListener('pointerup', endPanelDrag);
            panelDragHead.addEventListener('pointercancel', endPanelDrag);
            panelDragHead.addEventListener('dblclick', (e) => {
              if (e.target?.closest?.('button')) return;
              e.stopPropagation();
              if (!fsAnnotPanelSize) return;
              fsAnnotPanelSize = null;
              saveFsPanelSizePref();
              positionFsAnnotPanel({ clampOnly: true, animateReset: true });
            });
          }

          // 8-direction free edge & corner resize for Fullscreen Annotation Panel
          panelEl.querySelectorAll('[data-aw-fs-panel-resize]').forEach((resizer) => {
            const dir = String(resizer.getAttribute('data-aw-fs-panel-resize') || '');
            let rActive = false;
            let rStartX = 0;
            let rStartY = 0;
            let rOrigX = 0;
            let rOrigY = 0;
            let rOrigW = 0;
            let rOrigH = 0;
            let rRaf = 0;
            resizer.addEventListener('pointerdown', (e) => {
              if (e.button !== 0 || !isFullscreen) return;
              e.stopPropagation();
              e.preventDefault();
              const sr = stageEl?.getBoundingClientRect?.();
              const pr = panelEl.getBoundingClientRect();
              rActive = true;
              fsAnnotPanelResizing = true;
              rStartX = e.clientX;
              rStartY = e.clientY;
              rOrigX = fsAnnotPanelPos ? fsAnnotPanelPos.x : (sr ? Math.round(pr.left - sr.left) : 16);
              rOrigY = fsAnnotPanelPos ? fsAnnotPanelPos.y : (sr ? Math.round(pr.top - sr.top) : 56);
              rOrigW = Math.round(pr.width || panelEl.offsetWidth || 368);
              rOrigH = Math.round(pr.height || panelEl.offsetHeight || 260);
              panelEl.setAttribute('data-resizing', dir);
              panelEl.setAttribute('data-resized', '1');
              clearFsIdleTimer();
              setFsIdleState(false);
              try { resizer.setPointerCapture(e.pointerId); } catch {}
            });
            resizer.addEventListener('pointermove', (e) => {
              if (!rActive) return;
              const sr = stageEl?.getBoundingClientRect?.();
              const sw = Math.max(240, sr?.width || stageEl?.clientWidth || 1000);
              const sh = Math.max(180, sr?.height || stageEl?.clientHeight || 700);
              const margin = 8;
              const minW = Math.min(300, Math.max(220, sw - margin * 2));
              const maxW = Math.max(minW, Math.min(760, sw - margin * 2));
              const minH = Math.min(190, Math.max(140, sh - margin * 2));
              const maxH = Math.max(minH, Math.min(sh - margin * 2, Math.round(sh * 0.86)));
              const dx = e.clientX - rStartX;
              const dy = e.clientY - rStartY;

              let nextX = rOrigX;
              let nextY = rOrigY;
              let nextW = rOrigW;
              let nextH = rOrigH;

              if (dir.includes('w')) {
                const anchorRight = rOrigX + rOrigW;
                const availW = Math.min(maxW, anchorRight - margin);
                nextW = Math.max(minW, Math.min(availW, rOrigW - dx));
                nextX = anchorRight - nextW;
              } else if (dir.includes('e')) {
                const availW = Math.min(maxW, sw - margin - rOrigX);
                nextW = Math.max(minW, Math.min(availW, rOrigW + dx));
              }

              if (dir.includes('n')) {
                const anchorBottom = rOrigY + rOrigH;
                const availH = Math.min(maxH, anchorBottom - margin);
                nextH = Math.max(minH, Math.min(availH, rOrigH - dy));
                nextY = anchorBottom - nextH;
              } else if (dir.includes('s')) {
                const availH = Math.min(maxH, sh - margin - rOrigY);
                nextH = Math.max(minH, Math.min(availH, rOrigH + dy));
              }

              nextX = Math.max(margin, Math.min(Math.max(margin, sw - nextW - margin), nextX));
              nextY = Math.max(margin, Math.min(Math.max(margin, sh - nextH - margin), nextY));
              fsAnnotPanelPos = { x: Math.round(nextX), y: Math.round(nextY) };
              fsAnnotPanelSize = { w: Math.round(nextW), h: Math.round(nextH) };
              panelEl.style.width = `${Math.round(nextW)}px`;
              panelEl.style.height = `${Math.round(nextH)}px`;
              panelEl.style.maxHeight = `${maxH}px`;
              panelEl.style.transform = `translate3d(${Math.round(nextX)}px, ${Math.round(nextY)}px, 0)`;
              updateFsAnnotPanelFreeCorner(panelEl, nextX, nextW, sw);
              if (!rRaf) {
                rRaf = (win?.requestAnimationFrame || setTimeout)(() => {
                  rRaf = 0;
                  syncAllAnnotTextareaHeights();
                }, 16);
              }
            });
            const endPanelResize = (e) => {
              if (!rActive) return;
              rActive = false;
              fsAnnotPanelResizing = false;
              panelEl.removeAttribute('data-resizing');
              try { resizer.releasePointerCapture(e.pointerId); } catch {}
              captureFsAnnotPanelRatioFromCurrentDom();
              saveFsPanelSizePref();
              syncAllAnnotTextareaHeights();
            };
            resizer.addEventListener('pointerup', endPanelResize);
            resizer.addEventListener('pointercancel', endPanelResize);
          });
        }

        // Fullscreen Per-Stroke Draggable Inline Note Input
        if (inlineEl) {
          inlineEl.addEventListener('pointerdown', (e) => e.stopPropagation());
          inlineEl.addEventListener('click', (e) => e.stopPropagation());
          inlineEl.addEventListener('pointerenter', () => {
            fsPointerOverToolbarOrPanel = true;
            clearFsIdleTimer();
            setFsIdleState(false);
          });
          inlineEl.addEventListener('pointerleave', () => {
            fsPointerOverToolbarOrPanel = false;
            if (isFullscreen) wakeFullscreenControls();
          });

          const inlineInput = inlineEl.querySelector('.aw-fs-inline-input');
          if (inlineInput) {
            inlineInput.addEventListener('compositionstart', () => {
              inlineInput.__awComposing = true;
            });
            inlineInput.addEventListener('compositionend', () => {
              inlineInput.__awComposing = false;
              syncAnnotTextareaHeight(inlineInput);
              positionFsInlineNote({ useCustomIfSet: true });
              if (fsInlineRef) {
                const ann = annotations.find((a) => a.id === fsInlineRef.annotationId && a.status !== 'sent');
                if (ann) recordNoteTextChange(ann, inlineInput.value, { composing: false });
              }
            });
            inlineInput.addEventListener('input', () => {
              syncAnnotTextareaHeight(inlineInput);
              positionFsInlineNote({ useCustomIfSet: true });
              if (!fsInlineRef) return;
              const ann = annotations.find((a) => a.id === fsInlineRef.annotationId && a.status !== 'sent');
              if (!ann) return;
              recordNoteTextChange(ann, inlineInput.value, { composing: Boolean(inlineInput.__awComposing) });
              const cardInput = hostEl.querySelector(`.aw-annot-card[data-ann-id="${ann.id}"] .aw-annot-card-note`);
              if (cardInput && cardInput.value !== ann.note) {
                cardInput.value = ann.note;
                syncAnnotTextareaHeight(cardInput);
              }
              renderScrubAnnotDots();
              schedulePersistAnnotations({ immediate: false });
            });
            inlineInput.addEventListener('blur', () => {
              flushPendingTextEdit();
              schedulePersistAnnotations({ immediate: true });
            });
            inlineInput.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                flushPendingTextEdit();
                schedulePersistAnnotations({ immediate: true });
                closeFsInlineNote({ returnFocus: true });
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                flushPendingTextEdit();
                schedulePersistAnnotations({ immediate: true });
                closeFsInlineNote({ returnFocus: true });
              }
            });
          }

          inlineEl.querySelector('[data-aw-fs-inline-act="save"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            flushPendingTextEdit();
            schedulePersistAnnotations({ immediate: true });
            closeFsInlineNote({ returnFocus: true });
          });
          inlineEl.querySelector('[data-aw-fs-inline-act="close"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            flushPendingTextEdit();
            schedulePersistAnnotations({ immediate: true });
            closeFsInlineNote({ returnFocus: true });
          });

          const inlineDragHead = inlineEl.querySelector('[data-aw-fs-inline-drag="1"]');
          if (inlineDragHead) {
            let inDragging = false;
            let inMoved = false;
            let inStartX = 0;
            let inStartY = 0;
            let inOrigX = 0;
            let inOrigY = 0;
            inlineDragHead.addEventListener('pointerdown', (e) => {
              if (e.button !== 0 || e.target?.closest?.('button')) return;
              e.stopPropagation();
              e.preventDefault();
              inDragging = true;
              inMoved = false;
              inStartX = e.clientX;
              inStartY = e.clientY;
              inOrigX = fsInlinePos.x || 0;
              inOrigY = fsInlinePos.y || 0;
              try { inlineDragHead.setPointerCapture(e.pointerId); } catch {}
            });
            inlineDragHead.addEventListener('pointermove', (e) => {
              if (!inDragging) return;
              const dx = e.clientX - inStartX;
              const dy = e.clientY - inStartY;
              if (!inMoved && Math.hypot(dx, dy) >= 4) {
                inMoved = true;
                setFsDrawingAvoid(true, { includePanel: true });
              }
              if (!inMoved) return;
              const sr = stageEl?.getBoundingClientRect?.();
              const sw = Math.max(240, sr?.width || stageEl?.clientWidth || 1000);
              const sh = Math.max(180, sr?.height || stageEl?.clientHeight || 700);
              const cw = inlineEl.offsetWidth || 304;
              const ch = inlineEl.offsetHeight || 82;
              const nx = Math.max(8, Math.min(Math.max(8, sw - cw - 8), inOrigX + dx));
              const ny = Math.max(8, Math.min(Math.max(8, sh - ch - 8), inOrigY + dy));
              fsInlineCustomPos = { x: nx, y: ny };
              fsInlinePos = { x: nx, y: ny };
              inlineEl.style.transform = `translate3d(${Math.round(nx)}px, ${Math.round(ny)}px, 0)`;
            });
            const endInlineDrag = (e) => {
              if (!inDragging) return;
              inDragging = false;
              inMoved = false;
              setFsDrawingAvoid(false);
              try { inlineDragHead.releasePointerCapture(e.pointerId); } catch {}
            };
            inlineDragHead.addEventListener('pointerup', endInlineDrag);
            inlineDragHead.addEventListener('pointercancel', endInlineDrag);
          }
        }

        hostEl.querySelector('[data-aw-vid-act="step-back"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerDirectionalNudge(e.currentTarget, -1);
          stepVideoFrame(-1);
        });
        hostEl.querySelector('[data-aw-vid-act="step-fwd"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerDirectionalNudge(e.currentTarget, 1);
          stepVideoFrame(1);
        });
        hostEl.querySelector('[data-aw-vid-act="annotate-toggle"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          closeAllMediaPopovers();
          const entering = !annotMode;
          triggerPenFx(e.currentTarget, entering);
          if (annotMode) {
            setAnnotMode(false);
            if (!isFullscreen) toggleAnnotDrawer(false);
          } else {
            setAnnotMode(true);
          }
        });
        hostEl.querySelector('[data-aw-vid-act="tools-menu"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openToolsPopover(e.currentTarget);
        });
        hostEl.querySelector('[data-aw-vid-act="fullscreen"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          triggerFullscreenFx(e.currentTarget, !isFullscreen);
          toggleFullscreen();
        });
        hostEl.querySelector('[data-aw-vid-act="exit-fullscreen"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          exitFullscreen();
        });
        hostEl.querySelector('[data-aw-vid-zoom-reset]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          resetVideoZoom();
        });
        hostEl.querySelector('[data-aw-vid-act="capture-ai"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const btn = e.currentTarget;
          if (getPendingAnnotations().length > 0) {
            void sendPendingAnnotationsToAi({ triggerBtn: btn });
          } else {
            void performFrameCapture({ mode: 'send_ai', triggerBtn: btn });
          }
        });

        // Video annotation toolbar bindings inside notebook
        bindAnnotControlContainer(notebookEl);

        // Video annotation canvas: drawing, badge/shape selection, drag-to-move, right-click menu, fullscreen inline note
        const annotCanvas = hostEl.querySelector('.aw-video-annot-canvas');
        const frameEl = hostEl.querySelector('.aw-video-frame');
        if (annotCanvas && frameEl) {
          const clientToCoords = (clientX, clientY, { requireInside = false } = {}) => {
            const fr = frameEl.getBoundingClientRect();
            const contentRect = computeRenderedVideoContentRect(mediaEl, frameEl, curData?.videoMeta || curData);
            if (!contentRect.width || !contentRect.height) return null;
            const pxX = clientX - fr.left;
            const pxY = clientY - fr.top;
            const rx = (pxX - contentRect.left) / contentRect.width;
            const ry = (pxY - contentRect.top) / contentRect.height;
            if (requireInside && (rx < -0.04 || rx > 1.04 || ry < -0.04 || ry > 1.04)) return null;
            return {
              norm: { x: clamp01(rx), y: clamp01(ry) },
              px: { x: pxX, y: pxY },
              contentRect,
            };
          };

          annotCanvas.addEventListener('contextmenu', (e) => {
            if (!annotMode) return;
            const coords = clientToCoords(e.clientX, e.clientY, { requireInside: false });
            if (!coords) return;
            const entries = getCurrentFrameShapeEntries();
            const hit = hitTestAnnotationShape(coords.norm, coords.px, entries, coords.contentRect, { allowBodyHit: true });
            if (!hit) return;
            e.preventDefault();
            e.stopPropagation();
            selectedAnnotationId = hit.annotation.id;
            selectedShapeRef = { annotationId: hit.annotation.id, anchorId: hit.anchor.id, shapeId: hit.shape.id };
            renderAnnotationNotebook();
            syncAnnotControlsUi();
            drawAnnotOverlay();
            openShapeContextMenu(selectedShapeRef, e.clientX, e.clientY);
          });

          annotCanvas.addEventListener('pointerdown', (e) => {
            if (!annotMode || e.button !== 0) return;
            closeShapeContextMenu();
            // Non-blocking: draft in inline note is already live-synced; silently dismiss before starting next stroke
            if (isFullscreen && fsInlineOpen) {
              schedulePersistAnnotations({ immediate: true });
              closeFsInlineNote({ immediate: true });
            }
            const coords = clientToCoords(e.clientX, e.clientY, { requireInside: true });
            if (!coords) return;
            e.stopPropagation();
            e.preventDefault();

            const entries = getCurrentFrameShapeEntries();
            const hit = hitTestAnnotationShape(coords.norm, coords.px, entries, coords.contentRect, {
              allowBodyHit: annotTool === 'select',
            });

            if (hit) {
              flushPendingTextEdit({ silent: true });
              const beforeDragSnapshot = captureAnnotationHistoryState();
              selectedAnnotationId = hit.annotation.id;
              selectedShapeRef = { annotationId: hit.annotation.id, anchorId: hit.anchor.id, shapeId: hit.shape.id };
              shapeDragging = {
                annotationId: hit.annotation.id,
                anchorId: hit.anchor.id,
                shapeId: hit.shape.id,
                startNorm: coords.norm,
                startClientX: e.clientX,
                startClientY: e.clientY,
                moved: false,
                origShape: cloneShapeData(hit.shape),
                beforeSnapshot: beforeDragSnapshot,
              };
              if (isFullscreen) setFsDrawingAvoid(true);
              try { annotCanvas.setPointerCapture(e.pointerId); } catch {}
              renderAnnotationNotebook();
              syncAnnotControlsUi();
              drawAnnotOverlay();
              return;
            }

            if (annotTool === 'select') {
              selectedShapeRef = null;
              drawAnnotOverlay();
              return;
            }

            // Start drawing new shape
            selectedShapeRef = null;
            annotDrawing = true;
            if (isFullscreen) setFsDrawingAvoid(true);
            try { annotCanvas.setPointerCapture(e.pointerId); } catch {}
            const activeAnn = annotations.find((a) => a.id === selectedAnnotationId && a.status !== 'sent');
            const drawColor = annotColor || activeAnn?.color || ANNOT_COLORS[0];
            if (annotTool === 'lasso_curve') {
              annotDraftShape = { type: 'lasso_curve', color: drawColor, points: [coords.norm] };
            } else {
              annotDraftShape = {
                type: annotTool,
                color: drawColor,
                x1: coords.norm.x,
                y1: coords.norm.y,
                x2: coords.norm.x,
                y2: coords.norm.y,
              };
            }
            drawAnnotOverlay();
          });

          annotCanvas.addEventListener('pointermove', (e) => {
            if (shapeDragging) {
              const coords = clientToCoords(e.clientX, e.clientY, { requireInside: false });
              if (!coords) return;
              e.stopPropagation();
              if (!shapeDragging.moved && Math.hypot(e.clientX - shapeDragging.startClientX, e.clientY - shapeDragging.startClientY) >= 4) {
                shapeDragging.moved = true;
              }
              const dx = coords.norm.x - shapeDragging.startNorm.x;
              const dy = coords.norm.y - shapeDragging.startNorm.y;
              const ann = annotations.find((a) => a.id === shapeDragging.annotationId && a.status !== 'sent');
              const anc = ann?.anchors?.find((x) => x.id === shapeDragging.anchorId);
              const idx = anc?.shapes?.findIndex((s) => s.id === shapeDragging.shapeId) ?? -1;
              if (anc && idx >= 0) {
                anc.shapes[idx] = translateAnnotationShape(shapeDragging.origShape, dx, dy);
                drawAnnotOverlay();
              }
              return;
            }
            if (!annotDrawing || !annotDraftShape) return;
            const coords = clientToCoords(e.clientX, e.clientY, { requireInside: false });
            if (!coords) return;
            e.stopPropagation();
            if (annotDraftShape.type === 'lasso_curve') {
              const last = annotDraftShape.points[annotDraftShape.points.length - 1];
              if (!last || Math.hypot(coords.norm.x - last.x, coords.norm.y - last.y) >= 0.004) {
                annotDraftShape.points.push(coords.norm);
              }
            } else {
              annotDraftShape.x2 = coords.norm.x;
              annotDraftShape.y2 = coords.norm.y;
            }
            drawAnnotOverlay();
          });

          const finishCanvasPointer = (e) => {
            if (shapeDragging) {
              const dragInfo = shapeDragging;
              shapeDragging = null;
              setFsDrawingAvoid(false);
              try { annotCanvas.releasePointerCapture(e.pointerId); } catch {}
              if (dragInfo.moved && dragInfo.beforeSnapshot) {
                pushAnnotationHistorySnapshot('移动圈选', dragInfo.beforeSnapshot);
              }
              drawAnnotOverlay();
              schedulePersistAnnotations({ immediate: true });
              if (isFullscreen && !dragInfo.moved && e.type === 'pointerup') {
                openFsInlineNote({
                  annotationId: dragInfo.annotationId,
                  anchorId: dragInfo.anchorId,
                  shapeId: dragInfo.shapeId,
                  focusInput: true,
                });
              }
              return;
            }
            if (!annotDrawing || !annotDraftShape) return;
            annotDrawing = false;
            setFsDrawingAvoid(false);
            try { annotCanvas.releasePointerCapture(e.pointerId); } catch {}
            const draft = annotDraftShape;
            annotDraftShape = null;

            let created = null;
            if (draft.type === 'lasso_curve') {
              const b = getShapeNormalizedBounds(draft);
              if (draft.points.length >= 3 && Math.hypot(b.x2 - b.x1, b.y2 - b.y1) >= 0.015) {
                const simplified = simplifyPolylineRdp(draft.points, 0.0065);
                const segments = catmullRomToClosedCubicSegments(simplified, 0.5);
                created = addShapeToActiveAnnotation({
                  type: 'lasso_curve',
                  color: draft.color,
                  points: simplified,
                  segments,
                });
              }
            } else if (Math.hypot(draft.x2 - draft.x1, draft.y2 - draft.y1) >= 0.012) {
              created = addShapeToActiveAnnotation(draft);
            }
            if (created) {
              if (isFullscreen && e.type === 'pointerup') {
                openFsInlineNote({
                  annotationId: created.annotation.id,
                  anchorId: created.anchor.id,
                  shapeId: created.shape.id,
                  focusInput: true,
                });
              }
              return;
            }
            syncAnnotControlsUi();
            drawAnnotOverlay();
          };
          annotCanvas.addEventListener('pointerup', finishCanvasPointer);
          annotCanvas.addEventListener('pointercancel', finishCanvasPointer);

          if (win?.ResizeObserver) {
            annotResizeObs = new win.ResizeObserver(() => {
              applyVideoZoomTransform();
              waveDeck?.redraw?.();
              if (isFullscreen) {
                positionFsToolbar();
                positionFsDrawPalette();
                if (fsVertScrubOpen) positionFsVertScrubPopover();
                positionFsAnnotPanel({ clampOnly: true });
                if (fsInlineOpen) positionFsInlineNote({ useCustomIfSet: true });
              }
            });
            annotResizeObs.observe(frameEl);
            if (stageEl && stageEl !== frameEl) annotResizeObs.observe(stageEl);
          }
        }

        // Video frame click-to-play, focal-point wheel zoom & drag pan, dblclick 1:1 reset
        if (frameEl) {
          let panDragging = false;
          let panMoved = false;
          let panStartX = 0;
          let panStartY = 0;
          let origPanX = 0;
          let origPanY = 0;

          frameEl.addEventListener('pointerdown', (e) => {
            if (annotMode) return;
            if (e.button !== 0) return;
            if (videoZoom > 1.01) {
              e.stopPropagation();
              panDragging = true;
              panMoved = false;
              panStartX = e.clientX;
              panStartY = e.clientY;
              origPanX = videoPanX;
              origPanY = videoPanY;
              try { frameEl.setPointerCapture(e.pointerId); } catch {}
            }
          });
          frameEl.addEventListener('pointermove', (e) => {
            if (!panDragging) return;
            const dx = e.clientX - panStartX;
            const dy = e.clientY - panStartY;
            if (Math.hypot(dx, dy) > 4) panMoved = true;
            videoPanX = origPanX + dx;
            videoPanY = origPanY + dy;
            applyVideoZoomTransform();
          });
          const endPan = (e) => {
            if (!panDragging) return;
            panDragging = false;
            try { frameEl.releasePointerCapture(e.pointerId); } catch {}
          };
          frameEl.addEventListener('pointerup', endPan);
          frameEl.addEventListener('pointercancel', endPan);

          frameEl.addEventListener('click', () => {
            if (annotMode) return;
            if (panMoved) {
              panMoved = false;
              return;
            }
            togglePlay();
          });
          frameEl.addEventListener('dblclick', (e) => {
            if (annotMode) return;
            if (videoZoom > 1.01 || Math.abs(videoPanX) > 0.5 || Math.abs(videoPanY) > 0.5) {
              e.stopPropagation();
              resetVideoZoom();
            }
          });
          frameEl.addEventListener(
            'wheel',
            (e) => {
              if (annotDrawing || shapeDragging) return;
              if (!videoWheelZoomEnabled && !e.ctrlKey) return;
              e.preventDefault();
              e.stopPropagation();
              const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
              zoomVideoAtClientPoint(videoZoom * factor, e.clientX, e.clientY);
            },
            { passive: false }
          );
        }

        // Bind both normal dock scrub rail, fullscreen compact scrub rail, and PR-style zoom rails
        hostEl.querySelectorAll('.aw-media-scrub').forEach((scrubEl) => bindScrubElement(scrubEl));
        hostEl.querySelectorAll('.aw-scrub-zoom-rail').forEach((railEl) => bindScrubZoomRail(railEl));
        bindScrubZoomButtons(hostEl);

        const CutInspMod = win?.AnchorWheelCutInspector || globalThis?.AnchorWheelCutInspector || null;
        if (CutInspMod?.attachCutInspector && typeof opts.onDetectCuts === 'function') {
          cutInspector = CutInspMod.attachCutInspector({
            doc,
            win,
            hostEl,
            videoPath: curData.path || '',
            panelHostEl: hostEl.querySelector('.aw-cut-inspector-slot'),
            triggerBtnEl: hostEl.querySelector('[data-aw-vid-act="cut-inspector"]'),
            getScrubTrackEls: () => Array.from(hostEl.querySelectorAll('.aw-media-scrub-track')),
            getDuration: getTotalDuration,
            getCurrentTime: getEffectiveTime,
            getFps,
            getScrubViewWindow,
            seekTo: (sec) => { seekTo(sec); ensureTimeInScrubView(sec, { mode: 'center' }); },
            pause: () => { try { mediaEl?.pause?.(); } catch {} },
            getFfmpegAvailable: () => Boolean(curData?.ffmpegAvailable),
            onGetFfmpegStatus: opts.onGetFfmpegStatus,
            onFfmpegReady: () => { if (curData) curData.ffmpegAvailable = true; },
            onTriggerDownloadFfmpeg: opts.onDownloadFfmpeg,
            onDetectCuts: opts.onDetectCuts,
            onCancelCuts: opts.onCancelCuts,
            onFetchCutStrip: opts.onFetchCutStrip,
            onRecordCutAnnotation: ({ timeSec, frameNo, note }) => {
              const ann = createNewAnnotation({ note: note || '', attachCurrentTime: false, focusInput: false });
              const anc = ensureAnchorForTime(ann, Number(timeSec || 0));
              if (Number.isFinite(Number(frameNo))) anc.frameNo = Math.max(0, Math.round(Number(frameNo)));
              renderAnnotationNotebook();
              syncAllAnnotationViews();
              schedulePersistAnnotations({ immediate: true });
              if (!isFullscreen) toggleAnnotDrawer(true);
            },
            onSendCutStripToAi: opts.onSendToAi,
            onCutsChanged: (cuts) => { detectedCuts = Array.isArray(cuts) ? cuts : []; },
            onNotify: opts.onNotify,
            getDisplayPath: (p) => (typeof opts.getDisplayPath === 'function' ? opts.getDisplayPath(p) : p),
          });
        }
      }

      syncVolumeButtonUi();
      syncPlayBtnUi();
      syncTimeUi();
      syncScrubZoomUi();
      syncScrubUi();
      renderRecoveryBanner();
      renderAnnotationNotebook();
      syncAllAnnotationViews();
      syncFsToolbarUi();

      hostEl.querySelector('[data-aw-media-act="quality"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openQualityPopover(e.currentTarget);
      });

      // Background async enrichments (let <video> finish initial buffering before background sprite extraction)
      const canClientAudioWave =
        isAudio &&
        !waveform &&
        BROWSER_WEBAUDIO_EXTS.has(String(d?.ext || '').toLowerCase()) &&
        Number(d?.sizeBytes || 0) <= BROWSER_WEBAUDIO_MAX_BYTES &&
        Boolean(win?.AudioContext || win?.webkitAudioContext);
      if (isAudio && !waveform && (waveformPending || canClientAudioWave)) {
        void fetchWaveformAsync();
      } else if (isVideo) {
        let enrichStarted = false;
        const startVideoEnrich = () => {
          if (disposed || enrichStarted) return;
          enrichStarted = true;
          const deferMs = activeQuality === 'high' ? 800 : 1200;
          const deferTimer = setTimeout(() => {
            if (disposed) return;
            // In 'fast' tier, sprite extraction is strictly lazy on first scrub-bar hover
            if (!curData?.lazyEnrich && activeQuality !== 'fast') {
              void fetchSpriteAsync();
            }
            if (videoWaveOpen && hasAudioTrack && !waveform) {
              void fetchWaveformAsync();
            }
          }, deferMs);
          if (typeof deferTimer?.unref === 'function') deferTimer.unref();
        };
        if (!mediaEl || mediaEl.readyState >= 3) {
          startVideoEnrich();
        } else {
          const enrichFallback = setTimeout(startVideoEnrich, 2600);
          if (typeof enrichFallback?.unref === 'function') enrichFallback.unref();
          mediaEl.addEventListener(
            'canplay',
            () => {
              clearTimeout(enrichFallback);
              startVideoEnrich();
            },
            { once: true }
          );
        }
      }
    }

    function changeSpeedByDelta(deltaOrReset) {
      const prevRate = playbackRate;
      if (deltaOrReset === 0) {
        speedIdx = Math.max(0, SPEED_STEPS.indexOf(1));
      } else {
        speedIdx = Math.max(0, Math.min(SPEED_STEPS.length - 1, speedIdx + (deltaOrReset > 0 ? 1 : -1)));
      }
      playbackRate = SPEED_STEPS[speedIdx];
      if (mediaEl) mediaEl.playbackRate = playbackRate;
      const btn = hostEl.querySelector('[data-aw-doc-act="vspeed"]');
      if (btn) {
        animateSpeedRoll(btn, prevRate, playbackRate);
        btn.setAttribute('data-active', playbackRate !== 1 ? '1' : '0');
      }
      showSeekHudPill(`倍速 ${formatRateLabel(playbackRate)}`);
    }

    function performConfiguredSeek(dir, tier) {
      const stepMap = {
        base: mediaSeekStepBase,
        shift: mediaSeekStepShift,
        ctrl: mediaSeekStepCtrl,
        alt: mediaSeekStepAlt,
      };
      const rawStep = Number(stepMap[tier] || 0);
      if (!Number.isFinite(rawStep) || rawStep <= 0) return false;
      const sign = dir < 0 ? -1 : 1;
      let deltaSec = rawStep;
      let label = '';
      if (mediaSeekUnit === 'frames') {
        const fps = isVideo ? getFps() : 30;
        deltaSec = rawStep / fps + (rawStep === 1 ? 0.0004 : 0);
        const stepTxt = Number.isInteger(rawStep) ? String(rawStep) : rawStep.toFixed(1);
        label = sign < 0 ? `« -${stepTxt} 帧` : `+${stepTxt} 帧 »`;
      } else {
        const stepTxt = Number.isInteger(rawStep) ? String(rawStep) : rawStep.toFixed(1);
        label = sign < 0 ? `« -${stepTxt} 秒` : `+${stepTxt} 秒 »`;
      }
      seekTo(getEffectiveTime() + sign * deltaSec);
      showSeekHudPill(label);
      return true;
    }

    async function pollOnce() {
      if (disposed || typeof opts.onPollVideoReady !== 'function') return;
      try {
        const next = await opts.onPollVideoReady(curData.path, { quality: activeQuality });
        if (disposed) return;
        if (!next || !next.ok) {
          renderFallbackCard(next?.error || '媒体准备失败');
          return;
        }
        if (next.failedError) {
          renderFallbackCard(`转码准备失败：${next.failedError}`);
          return;
        }
        if (next.ready) {
          renderReadyStudio(next);
          return;
        }
        renderPreparingView(next);
        pollTimer = setTimeout(() => void pollOnce(), 550);
      } catch (err) {
        if (!disposed) renderFallbackCard(String(err?.message || err));
      }
    }

    // Close popovers on outside click
    const onDocClick = (e) => {
      if (qualityPopEl && !qualityPopEl.contains(e.target) && !e.target?.closest?.('[data-aw-media-act="quality"]')) {
        closeQualityPopover();
      }
      if (volPopOpen && !(volPopEl && volPopEl.contains(e.target)) && !e.target?.closest?.('[data-aw-media-act="vol"]')) {
        closeVolumePopover();
      }
      if (
        toolsPopEl &&
        !toolsPopEl.contains(e.target) &&
        !e.target?.closest?.('[data-aw-vid-act="tools-menu"], [data-aw-fs-act="tools"]')
      ) {
        closeToolsPopover();
      }
      if (
        sendMenuPopEl &&
        !sendMenuPopEl.contains(e.target) &&
        !e.target?.closest?.('[data-aw-media-act="send-menu"], [data-aw-fs-act="send-menu"]')
      ) {
        closeSendMenuPopover();
      }
      if (shapeCtxPopEl && !shapeCtxPopEl.contains(e.target)) {
        closeShapeContextMenu();
      }
    };
    doc.addEventListener('click', onDocClick, true);

    // Scoped safe keyboard handler (capture phase so Alt/Ctrl + seek keys stay scoped inside viewer)
    const onKeyDown = (ev) => {
      if (disposed || ev.defaultPrevented || !hostEl.isConnected) return;
      const isEditable = (el) => {
        if (!el || el.nodeType !== 1) return false;
        const tag = String(el.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (el.isContentEditable) return true;
        return Boolean(
          el.closest?.('[contenteditable="true"], [role="textbox"], [data-testid="agent-input-box"], .monaco-editor, .cm-editor, .ProseMirror, .aw-settings-modal, .aw-finder-modal')
        );
      };

      // Layered Escape priority stack:
      // 1) Any open transient popover / context menu -> 2) Inline note input -> 3) Blur active note textarea -> 4) Fullscreen annotation panel -> 5) Exit fullscreen
      if (ev.key === 'Escape') {
        if (volPopOpen || toolsPopEl || sendMenuPopEl || shapeCtxPopEl) {
          ev.preventDefault();
          ev.stopPropagation();
          closeAllMediaPopovers();
          return;
        }
        if (isFullscreen && fsInlineOpen) {
          ev.preventDefault();
          ev.stopPropagation();
          schedulePersistAnnotations({ immediate: true });
          closeFsInlineNote({ returnFocus: true });
          return;
        }
        if (ev.target?.classList?.contains?.('aw-annot-card-note')) {
          ev.preventDefault();
          ev.stopPropagation();
          schedulePersistAnnotations({ immediate: true });
          try { ev.target.blur(); } catch {}
          return;
        }
        if (isFullscreen && fsAnnotPanelOpen && !isEditable(ev.target)) {
          ev.preventDefault();
          ev.stopPropagation();
          setFsAnnotPanelOpen(false);
          return;
        }
        if (isFullscreen && !isEditable(ev.target)) {
          ev.preventDefault();
          ev.stopPropagation();
          exitFullscreen();
          return;
        }
      }

      // Unified Annotation Undo / Redo (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y)
      const modPrimary = (ev.ctrlKey || ev.metaKey) && !ev.altKey;
      if (modPrimary && !ev.isComposing) {
        const keyLow = String(ev.key || '').toLowerCase();
        const isUndoKey = keyLow === 'z' && !ev.shiftKey;
        const isRedoKey = (keyLow === 'z' && ev.shiftKey) || (keyLow === 'y' && !ev.shiftKey);
        if (isUndoKey || isRedoKey) {
          const targetEl = ev.target;
          const activeElNow = doc.activeElement;
          const inOwnAnnotInput =
            Boolean(targetEl?.closest?.('.aw-annot-card-note, .aw-fs-inline-input') && hostEl.contains(targetEl)) ||
            Boolean(activeElNow?.closest?.('.aw-annot-card-note, .aw-fs-inline-input') && hostEl.contains(activeElNow));
          const stageActiveNow =
            isFullscreen ||
            hostEl.contains(targetEl) ||
            (activeElNow && hostEl.contains(activeElNow)) ||
            (doc.body?.classList?.contains('aw-shell') && (!activeElNow || activeElNow === doc.body));
          const annotSurfaceOpen = Boolean(annotMode || annotDrawerOpen || (isFullscreen && fsAnnotPanelOpen));
          if (inOwnAnnotInput || (!isEditable(targetEl) && !isEditable(activeElNow) && stageActiveNow && annotSurfaceOpen)) {
            if (isUndoKey && canUndoAnnotation()) {
              ev.preventDefault();
              ev.stopPropagation();
              undoAnnotationAction({ fromKeyboard: true });
              return;
            }
            if (isRedoKey && canRedoAnnotation()) {
              ev.preventDefault();
              ev.stopPropagation();
              redoAnnotationAction({ fromKeyboard: true });
              return;
            }
          }
        }
      }

      if (isEditable(ev.target) || isEditable(doc.activeElement)) return;

      // Never hijack user's custom navigator hotkey (e.g. Tab)
      const tabHotkey = typeof opts.getTabHotkey === 'function' ? opts.getTabHotkey() : 'Tab';
      if (Shared?.matchesHotkeyEvent && tabHotkey && Shared.matchesHotkeyEvent(ev, tabHotkey)) return;
      if (ev.key === 'Tab') return;

      const stageEl = hostEl.querySelector('.aw-media-stage');
      if (!stageEl) return;
      const activeEl = doc.activeElement;
      const insideViewer =
        isFullscreen ||
        hostEl.contains(ev.target) ||
        (activeEl && hostEl.contains(activeEl)) ||
        (doc.body?.classList?.contains('aw-shell') && (!activeEl || activeEl === doc.body));
      if (!insideViewer) return;

      // Delete / Backspace deletes selected canvas shape (outside editable inputs)
      if (isVideo && selectedShapeRef && (ev.key === 'Delete' || ev.key === 'Backspace')) {
        ev.preventDefault();
        ev.stopPropagation();
        deleteShapeByRef(selectedShapeRef);
        return;
      }

      if (isFullscreen) wakeFullscreenControls();

      // Configurable Media Shortcuts
      if (!mediaShortcutsEnabled) return;

      if (mediaPlayPauseHotkey) {
        const matchedPlay = Shared?.matchesMediaHotkeyEvent
          ? Shared.matchesMediaHotkeyEvent(ev, mediaPlayPauseHotkey)
          : mediaPlayPauseHotkey === 'Space' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && (ev.code === 'Space' || ev.key === ' ');
        if (matchedPlay) {
          ev.preventDefault();
          ev.stopPropagation();
          const playBtn = isFullscreen
            ? hostEl.querySelector('.aw-fs-toolbar [data-aw-fs-act="play"]') || hostEl.querySelector('[data-aw-media-act="play"]')
            : hostEl.querySelector('[data-aw-media-act="play"]');
          triggerPlayHalo(playBtn, Boolean(mediaEl && mediaEl.paused));
          togglePlay();
          return;
        }
      }

      if (!mediaAuxShortcutsEnabled) return;

      if (isVideo && cutInspector?.handleKeyDown?.(ev)) return;

      // Configurable Seek Back / Forward with Shift / Ctrl / Alt step modifiers
      if (mediaSeekBackHotkey && Shared?.matchesMediaSeekKeyEvent) {
        const backTier = Shared.matchesMediaSeekKeyEvent(ev, mediaSeekBackHotkey);
        if (backTier && performConfiguredSeek(-1, backTier)) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
      } else if (!Shared?.matchesMediaSeekKeyEvent && !ev.metaKey && ev.key === 'ArrowLeft') {
        const tier = ev.altKey ? 'alt' : ev.ctrlKey ? 'ctrl' : ev.shiftKey ? 'shift' : 'base';
        if (performConfiguredSeek(-1, tier)) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
      }

      if (mediaSeekFwdHotkey && Shared?.matchesMediaSeekKeyEvent) {
        const fwdTier = Shared.matchesMediaSeekKeyEvent(ev, mediaSeekFwdHotkey);
        if (fwdTier && performConfiguredSeek(1, fwdTier)) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
      } else if (!Shared?.matchesMediaSeekKeyEvent && !ev.metaKey && ev.key === 'ArrowRight') {
        const tier = ev.altKey ? 'alt' : ev.ctrlKey ? 'ctrl' : ev.shiftKey ? 'shift' : 'base';
        if (performConfiguredSeek(1, tier)) {
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
      }

      // Dedicated customizable frame-step keys (default , / . — supports e.g. PotPlayer D / F)
      if (isVideo && mediaFrameBackHotkey && Shared?.matchesMediaHotkeyEvent?.(ev, mediaFrameBackHotkey, { allowBareArrows: true })) {
        ev.preventDefault();
        ev.stopPropagation();
        const stepBtn = isFullscreen
          ? hostEl.querySelector('.aw-fs-toolbar [data-aw-fs-act="step-back"]')
          : hostEl.querySelector('[data-aw-vid-act="step-back"]');
        triggerDirectionalNudge(stepBtn, -1);
        stepVideoFrame(-1);
        return;
      }
      if (isVideo && mediaFrameFwdHotkey && Shared?.matchesMediaHotkeyEvent?.(ev, mediaFrameFwdHotkey, { allowBareArrows: true })) {
        ev.preventDefault();
        ev.stopPropagation();
        const stepBtn = isFullscreen
          ? hostEl.querySelector('.aw-fs-toolbar [data-aw-fs-act="step-fwd"]')
          : hostEl.querySelector('[data-aw-vid-act="step-fwd"]');
        triggerDirectionalNudge(stepBtn, 1);
        stepVideoFrame(1);
        return;
      }

      // Optional fullscreen toggle key
      if (isVideo && mediaFullscreenHotkey && Shared?.matchesMediaHotkeyEvent?.(ev, mediaFullscreenHotkey, { allowBareArrows: true })) {
        ev.preventDefault();
        ev.stopPropagation();
        triggerFullscreenFx(hostEl.querySelector('[data-aw-vid-act="fullscreen"]'), !isFullscreen);
        toggleFullscreen();
        return;
      }

      // Optional speed +/-/reset keys (PotPlayer-style)
      if (mediaSpeedDownHotkey && Shared?.matchesMediaHotkeyEvent?.(ev, mediaSpeedDownHotkey, { allowBareArrows: true })) {
        ev.preventDefault();
        ev.stopPropagation();
        changeSpeedByDelta(-1);
        return;
      }
      if (mediaSpeedUpHotkey && Shared?.matchesMediaHotkeyEvent?.(ev, mediaSpeedUpHotkey, { allowBareArrows: true })) {
        ev.preventDefault();
        ev.stopPropagation();
        changeSpeedByDelta(1);
        return;
      }
      if (mediaSpeedResetHotkey && Shared?.matchesMediaHotkeyEvent?.(ev, mediaSpeedResetHotkey, { allowBareArrows: true })) {
        ev.preventDefault();
        ev.stopPropagation();
        changeSpeedByDelta(0);
        return;
      }

      if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && isVideo && ev.key === '0' && videoZoom > 1.01) {
        ev.preventDefault();
        resetVideoZoom();
      }
    };
    doc.addEventListener('keydown', onKeyDown, true);

    const onPageHideFlush = () => {
      if (annotDirty || annotPersistTimer) {
        persistAnnotationsNow({ useBeacon: true });
      }
    };
    const onWindowBlurResetFs = () => {
      if (fsDrawingAvoid) setFsDrawingAvoid(false);
    };
    win?.addEventListener?.('pagehide', onPageHideFlush);
    win?.addEventListener?.('blur', onWindowBlurResetFs);

    // Boot initial view state
    if (curData?.failedError) {
      renderFallbackCard(`转码准备失败：${curData.failedError}`);
    } else if (curData?.preparing && !curData?.ready) {
      renderPreparingView(curData);
      pollTimer = setTimeout(() => void pollOnce(), 500);
    } else {
      renderReadyStudio(curData);
    }
    void hydrateAnnotationsFromStore();

    return {
      setRate(nextRate) {
        const prevRate = playbackRate;
        playbackRate = Number(nextRate) || 1;
        const foundIdx = SPEED_STEPS.indexOf(playbackRate);
        if (foundIdx >= 0) speedIdx = foundIdx;
        if (mediaEl) mediaEl.playbackRate = playbackRate;
        const btn = hostEl.querySelector('[data-aw-doc-act="vspeed"]');
        if (btn) {
          animateSpeedRoll(btn, prevRate, playbackRate);
          btn.setAttribute('data-active', playbackRate !== 1 ? '1' : '0');
        }
      },
      setLoop(nextLoop) {
        loopEnabled = Boolean(nextLoop);
        if (mediaEl) mediaEl.loop = loopEnabled;
      },
      setLoopRange,
      openVolumePopover: () => {
        const btn = hostEl.querySelector('[data-aw-media-act="vol"]');
        if (btn) openVolumePopover(btn);
      },
      setGain: (g) => {
        gainEngine.setGain(g, mediaEl);
        syncVolumeButtonUi();
      },
      setWaveMode: (m) => {
        const btn = hostEl.querySelector(`[data-aw-wave-mode="${m}"]`);
        btn?.click?.();
      },
      setVideoWheelZoomEnabled: (enabled) => {
        videoWheelZoomEnabled = enabled !== false;
      },
      setMediaShortcutConfig: (cfg = {}) => {
        if (typeof cfg.mediaShortcutsEnabled === 'boolean') mediaShortcutsEnabled = cfg.mediaShortcutsEnabled;
        if (typeof cfg.mediaPlayPauseHotkey === 'string') mediaPlayPauseHotkey = cfg.mediaPlayPauseHotkey;
        if (typeof cfg.mediaAuxShortcutsEnabled === 'boolean') mediaAuxShortcutsEnabled = cfg.mediaAuxShortcutsEnabled;
        if (typeof cfg.mediaSeekBackHotkey === 'string') mediaSeekBackHotkey = cfg.mediaSeekBackHotkey;
        if (typeof cfg.mediaSeekFwdHotkey === 'string') mediaSeekFwdHotkey = cfg.mediaSeekFwdHotkey;
        if (cfg.mediaSeekUnit === 'frames' || cfg.mediaSeekUnit === 'seconds') mediaSeekUnit = cfg.mediaSeekUnit;
        if (cfg.mediaSeekStepBase !== undefined) mediaSeekStepBase = Math.max(0, Number(cfg.mediaSeekStepBase) || 0);
        if (cfg.mediaSeekStepShift !== undefined) mediaSeekStepShift = Math.max(0, Number(cfg.mediaSeekStepShift) || 0);
        if (cfg.mediaSeekStepCtrl !== undefined) mediaSeekStepCtrl = Math.max(0, Number(cfg.mediaSeekStepCtrl) || 0);
        if (cfg.mediaSeekStepAlt !== undefined) mediaSeekStepAlt = Math.max(0, Number(cfg.mediaSeekStepAlt) || 0);
        if (typeof cfg.mediaFrameBackHotkey === 'string') mediaFrameBackHotkey = cfg.mediaFrameBackHotkey;
        if (typeof cfg.mediaFrameFwdHotkey === 'string') mediaFrameFwdHotkey = cfg.mediaFrameFwdHotkey;
        if (typeof cfg.mediaFullscreenHotkey === 'string') mediaFullscreenHotkey = cfg.mediaFullscreenHotkey;
        if (typeof cfg.mediaSpeedDownHotkey === 'string') mediaSpeedDownHotkey = cfg.mediaSpeedDownHotkey;
        if (typeof cfg.mediaSpeedUpHotkey === 'string') mediaSpeedUpHotkey = cfg.mediaSpeedUpHotkey;
        if (typeof cfg.mediaSpeedResetHotkey === 'string') mediaSpeedResetHotkey = cfg.mediaSpeedResetHotkey;
        syncPlayBtnUi();
      },
      setFullscreenConfig: (cfg = {}) => {
        if (VALID_FS_EDGES.has(cfg.videoFullscreenStripSide)) {
          fsEdge = cfg.videoFullscreenStripSide;
          fsControlMode = fsEdge === 'left' || fsEdge === 'right' ? 'side_strip' : 'bottom_bar';
        } else if (cfg.videoFullscreenControlMode === 'side_strip') {
          if (fsEdge !== 'left' && fsEdge !== 'right') fsEdge = 'right';
          fsControlMode = 'side_strip';
        } else if (cfg.videoFullscreenControlMode === 'bottom_bar') {
          fsEdge = 'bottom';
          fsControlMode = 'bottom_bar';
        }
        if (cfg.videoFullscreenStripOffset !== undefined && Number.isFinite(Number(cfg.videoFullscreenStripOffset))) {
          fsOffset = Math.max(0.08, Math.min(0.92, Number(cfg.videoFullscreenStripOffset)));
        }
        if (typeof cfg.videoFullscreenToolbarCollapsed === 'boolean') {
          fsToolbarCollapsedPref = cfg.videoFullscreenToolbarCollapsed;
          if (!isFullscreen) fsToolbarCollapsed = fsToolbarCollapsedPref;
        }
        if (typeof cfg.videoFullscreenStripPinned === 'boolean') {
          fsStripPinned = cfg.videoFullscreenStripPinned;
        }
        if (cfg.videoFullscreenStripOpacity !== undefined && Number.isFinite(Number(cfg.videoFullscreenStripOpacity))) {
          const rawOp = Number(cfg.videoFullscreenStripOpacity);
          fsToolbarOpacity = Math.max(0.35, Math.min(1, rawOp > 1.5 ? rawOp / 100 : rawOp));
        }
        if (cfg.videoFullscreenScrubState !== undefined) {
          if (cfg.videoFullscreenScrubState === null) {
            fsVertScrubMode = 'attached';
            fsVertScrubPos = null;
            fsVertScrubPosRatio = null;
            fsVertScrubWidth = null;
          } else if (typeof cfg.videoFullscreenScrubState === 'object') {
            hydrateFsScrubState(cfg.videoFullscreenScrubState);
          }
        }
        if (cfg.videoFullscreenAnnotPanelLayout !== undefined) {
          if (cfg.videoFullscreenAnnotPanelLayout === null) {
            fsAnnotPanelPos = null;
            fsAnnotPanelPosRatio = null;
            fsAnnotPanelSize = null;
          } else if (typeof cfg.videoFullscreenAnnotPanelLayout === 'object') {
            hydrateFsAnnotPanelLayout(cfg.videoFullscreenAnnotPanelLayout);
          }
        }
        syncFsToolbarUi();
        if (isFullscreen) {
          positionFsToolbar();
          positionFsDrawPalette();
          if (fsVertScrubOpen) positionFsVertScrubPopover();
          if (fsAnnotPanelOpen) positionFsAnnotPanel({ clampOnly: true });
          if (fsInlineOpen) positionFsInlineNote({ useCustomIfSet: true });
        }
      },
      setFsToolbarEdge,
      setFsToolbarCollapsed,
      setFsAnnotPanelOpen,
      openFsInlineNote,
      closeFsInlineNote,
      setFsControlMode: (mode, extraOpts) => {
        const nextEdge = mode === 'side_strip' ? (fsEdge === 'left' || fsEdge === 'right' ? fsEdge : 'right') : 'bottom';
        setFsToolbarEdge(nextEdge, fsOffset, extraOpts);
      },
      toggleFsStripPin,
      hydrateAnnotationsFromStore,
      flushAnnotations: () => persistAnnotationsNow(),
      resetVideoZoom,
      toggleBackdrop: () => toggleVideoBackdrop(),
      toggleWaveDrawer: () => toggleVideoWaveDrawer(),
      enterFullscreen,
      exitFullscreen,
      toggleFullscreen,
      setFullscreenIdleForTest: (idle) => {
        if (isFullscreen) setFsIdleState(Boolean(idle));
      },
      setAnnotMode,
      toggleAnnotDrawer,
      createNewAnnotation,
      addAnnotShape: (shape, extraOpts) => addShapeToActiveAnnotation(shape, extraOpts),
      selectAnnotation: (annId) => {
        const hit = annotations.find((a) => a.id === annId && a.status !== 'sent');
        if (!hit) return false;
        selectedAnnotationId = hit.id;
        annotColor = hit.color || annotColor;
        renderAnnotationNotebook();
        syncAllAnnotationViews();
        return true;
      },
      selectShape: (ref) => {
        selectedShapeRef = ref || null;
        drawAnnotOverlay();
      },
      openShapeContextMenu,
      reassignShapeToAnnotation,
      deleteShapeByRef,
      undoAnnotation: undoAnnotationAction,
      redoAnnotation: redoAnnotationAction,
      restoreSentAnnotation,
      restoreAllSentAnnotations,
      clearSentAnnotations,
      setSentHistoryExpanded: (expanded) => {
        sentHistoryExpanded = Boolean(expanded);
        renderAnnotationNotebook();
      },
      sendPendingAnnotationsToAi,
      getQuality: () => activeQuality,
      getCutInspector: () => cutInspector,
      switchQuality: (q) => switchMediaQuality(q),
      reloadStream: (optsArg = {}) => recoverStalledMediaStream('api_reload', { resetAttempts: true, ...optsArg }),
      getAnnotationsSnapshot: () => JSON.parse(JSON.stringify(annotations)),
      getDebugState: () => ({
        format: curData.format,
        ready: curData.ready,
        quality: activeQuality,
        recoveryAnchorSec,
        zoom: waveDeck?.getZoom?.() || 1,
        videoWaveOpen,
        videoBackdrop,
        videoZoom,
        videoPanX,
        videoPanY,
        videoWheelZoomEnabled,
        mediaShortcutsEnabled,
        mediaPlayPauseHotkey,
        mediaAuxShortcutsEnabled,
        mediaSeekBackHotkey,
        mediaSeekFwdHotkey,
        mediaSeekUnit,
        mediaSeekStepBase,
        mediaSeekStepShift,
        mediaSeekStepCtrl,
        mediaSeekStepAlt,
        mediaFrameBackHotkey,
        mediaFrameFwdHotkey,
        mediaFullscreenHotkey,
        isFullscreen,
        fullscreenMode,
        fsControlMode,
        fsEdge,
        fsOffset,
        fsToolbarCollapsed,
        fsToolbarCollapsedPref,
        fsStripPinned,
        fsToolbarOpacity,
        fsDrawingAvoid,
        fsAnnotPanelOpen,
        fsAnnotPanelPos: fsAnnotPanelPos ? { ...fsAnnotPanelPos } : null,
        fsAnnotPanelSize: fsAnnotPanelSize ? { ...fsAnnotPanelSize } : null,
        fsVertScrubOpen,
        fsVertScrubMode,
        fsVertScrubPos: fsVertScrubPos ? { ...fsVertScrubPos } : null,
        fsVertScrubPosRatio: fsVertScrubPosRatio ? { ...fsVertScrubPosRatio } : null,
        fsVertScrubWidth,
        fsAnnotPanelPosRatio: fsAnnotPanelPosRatio ? { ...fsAnnotPanelPosRatio } : null,
        scrubZoom,
        scrubViewStart,
        fsInlineOpen,
        fsInlinePos: { ...fsInlinePos },
        fsIdleHidden,
        annotMode,
        annotDrawerOpen,
        annotTool,
        selectedAnnotationId,
        selectedShapeRef,
        annotUndoCount: annotUndoStack.length + (hasPendingTextDiff() ? 1 : 0),
        annotRedoCount: annotRedoStack.length,
        canUndoAnnotation: canUndoAnnotation(),
        canRedoAnnotation: canRedoAnnotation(),
        pendingAnnotationsCount: getPendingAnnotations().length,
        sentAnnotationsCount: getSentAnnotations().length,
        currentFrameShapesCount: getCurrentFrameShapeEntries().length,
        duplicateCandidatesCount: duplicateCandidates.length,
        annotRecoveryNotice,
        loopA,
        loopB,
        hasWaveform: Boolean(waveform?.peaks?.length),
        waveformSource: waveform?.source || '',
        hasSprite: Boolean(spriteData?.ok),
        cutCount: detectedCuts.length,
        cutPanelOpen: Boolean(cutInspector?.getDebugState?.()?.panelOpen),
        gain: gainEngine.getGain(),
        totalRecoveryCount,
        seekingUiActive,
        manualReloadNeeded,
      }),
      destroy() {
        if (pendingTextEdit?.timer) {
          clearTimeout(pendingTextEdit.timer);
          pendingTextEdit.timer = null;
        }
        pendingTextEdit = null;
        if (annotDirty || annotPersistTimer) {
          persistAnnotationsNow();
        }
        disposed = true;
        streamRecoverToken += 1;
        clearPoll();
        clearAllMediaWatchdogs();
        clearFsIdleTimer();
        clearTimeout(highlightTimer);
        clearTimeout(seekHudTimer);
        if (rafUiId && win?.cancelAnimationFrame) {
          try { win.cancelAnimationFrame(rafUiId); } catch {}
        }
        rafUiId = 0;
        if (annotFxRafId && win?.cancelAnimationFrame) {
          try { win.cancelAnimationFrame(annotFxRafId); } catch {}
        }
        annotFxRafId = 0;
        closeAllMediaPopovers({ immediate: true, includeAttachedScrub: true, includeDetachedScrub: true });
        closeFsInlineNote({ immediate: true });
        if (annotNoteMirrorEl) {
          try { annotNoteMirrorEl.remove(); } catch {}
          annotNoteMirrorEl = null;
        }
        try { annotResizeObs?.disconnect?.(); } catch {}
        annotResizeObs = null;
        doc.removeEventListener('fullscreenchange', onFullscreenChange);
        doc.removeEventListener('click', onDocClick, true);
        doc.removeEventListener('keydown', onKeyDown, true);
        win?.removeEventListener?.('pagehide', onPageHideFlush);
        win?.removeEventListener?.('blur', onWindowBlurResetFs);
        waveDeck?.destroy?.();
        waveDeck = null;
        cutInspector?.destroy?.();
        cutInspector = null;
        gainEngine.destroy();
        if (mediaEl) {
          try {
            if (rvfcHandle && typeof mediaEl.cancelVideoFrameCallback === 'function') mediaEl.cancelVideoFrameCallback(rvfcHandle);
            mediaEl.pause();
            mediaEl.removeAttribute('src');
            mediaEl.load();
          } catch {}
          mediaEl = null;
        }
      },
    };
  }

  return {
    MEDIA_ICONS,
    ANNOT_COLORS,
    formatTimecode,
    formatSmpteFrame,
    buildAudioQuoteText,
    buildVideoQuoteText,
    buildVideoFrameQuoteText,
    buildStructuredMediaAiPrompt,
    buildMultiFrameAnnotationPrompt,
    computeAnnotationShapeBadges,
    computeSpriteTileRect,
    simplifyPolylineRdp,
    catmullRomToClosedCubicSegments,
    computeRenderedVideoContentRect,
    getShapeNormalizedBounds,
    translateAnnotationShape,
    hitTestAnnotationShape,
    computeRegionNineGridLabel,
    extractWaveformFromAudioBuffer,
    mountMediaStudio,
  };
});
