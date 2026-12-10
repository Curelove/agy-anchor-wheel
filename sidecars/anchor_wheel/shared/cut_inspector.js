// Shared Video Cut Inspector Widget for AnchorWheel Video Player
// Zero-intrusion attachment: mounts cut-detection bar, scrub-track cut ticks,
// and on-demand ±3 frame seam strip without modifying host video layout when collapsed.
// Zero external dependencies · Pure ES/DOM · UMD (Node CommonJS + Global)
(function (root, factory) {
  const shared = (() => {
    if (typeof module !== 'undefined' && module.exports && typeof require === 'function') {
      try {
        return require('./nav_shared.js');
      } catch {}
    }
    return root?.AnchorWheelNavShared || null;
  })();
  const api = factory(shared);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelCutInspector = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const SENSITIVITIES = Object.freeze([
    Object.freeze({ id: 'loose', label: '宽松', tip: '仅检出大幅画面切换，减少误报' }),
    Object.freeze({ id: 'standard', label: '标准', tip: '适合大多数常规剪辑与动画镜头' }),
    Object.freeze({ id: 'sensitive', label: '敏感', tip: '捕捉更细微的镜头切换或闪帧' }),
  ]);
  const VALID_SENS = new Set(SENSITIVITIES.map((s) => s.id));
  const DEFAULT_RADIUS = 3;
  const JUMP_EPS_SEC = 0.06;

  const ICONS = Object.freeze({
    scissors: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>',
    scan: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><line x1="7" y1="12" x2="17" y2="12"/></svg>',
    spinner: '<svg class="aw-icon aw-cut-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.22-8.56"/></svg>',
    prev: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>',
    next: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>',
    film: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="7" y1="4" x2="7" y2="20"/><line x1="17" y1="4" x2="17" y2="20"/><line x1="2" y1="9" x2="7" y2="9"/><line x1="2" y1="15" x2="7" y2="15"/><line x1="17" y1="9" x2="22" y2="9"/><line x1="17" y1="15" x2="22" y2="15"/></svg>',
    download: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    retry: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    alert: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    note: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><line x1="9" y1="8" x2="16" y2="8"/><line x1="9" y1="12" x2="14" y2="12"/></svg>',
    sendAi: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><polyline points="11 8 15 12 11 16"/><line x1="9" y1="12" x2="15" y2="12"/></svg>',
    close: '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
  });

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
    if (!el) return el;
    if (Shared?.markNode) Shared.markNode(el);
    else if (typeof el.setAttribute === 'function') el.setAttribute('data-aw-owned', '1');
    return el;
  }

  function pad2(n) {
    return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(2, '0');
  }

  function formatTimecode(sec) {
    const safe = Number.isFinite(Number(sec)) && Number(sec) > 0 ? Number(sec) : 0;
    const h = Math.floor(safe / 3600);
    const m = Math.floor((safe % 3600) / 60);
    const s = Math.floor(safe % 60);
    const cs = Math.floor((safe - Math.floor(safe)) * 100);
    const base = h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
    return `${base}.${pad2(cs)}`;
  }

  function calcFrameNo(sec, fps) {
    const f = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Number(fps) : 30;
    const t = Number.isFinite(Number(sec)) && Number(sec) > 0 ? Number(sec) : 0;
    return Math.max(0, Math.round(t * f));
  }

  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (el.isContentEditable) return true;
    const role = el.getAttribute?.('role');
    if (role === 'textbox' || role === 'combobox') return true;
    return false;
  }

  function sensLabelOf(id) {
    const found = SENSITIVITIES.find((s) => s.id === id);
    return found ? found.label : '标准';
  }

  function normalizeCutsList(rawCuts, fpsHint = 30) {
    if (!Array.isArray(rawCuts)) return [];
    const out = [];
    for (let i = 0; i < rawCuts.length; i++) {
      const c = rawCuts[i];
      if (c === null || c === undefined) continue;
      const timeSec =
        typeof c === 'number'
          ? c
          : Number(c.timeSec ?? c.time ?? c.sec ?? c.pts_time ?? NaN);
      if (!Number.isFinite(timeSec) || timeSec < 0) continue;
      const scoreRaw = typeof c === 'object' ? Number(c.score ?? c.strength ?? c.confidence ?? NaN) : NaN;
      const frameRaw = typeof c === 'object' ? Number(c.frameNo ?? c.frame ?? NaN) : NaN;
      out.push({
        timeSec,
        score: Number.isFinite(scoreRaw) ? scoreRaw : null,
        frameNo: Number.isFinite(frameRaw) ? Math.max(0, Math.round(frameRaw)) : calcFrameNo(timeSec, fpsHint),
      });
    }
    out.sort((a, b) => a.timeSec - b.timeSec);
    // Deduplicate near-identical timestamps (< 25ms)
    const deduped = [];
    for (const item of out) {
      if (!deduped.length || item.timeSec - deduped[deduped.length - 1].timeSec >= 0.025) {
        deduped.push(item);
      }
    }
    return deduped;
  }

  function normalizeStripFrames(rawFrames, centerTimeSec, radius, fpsHint) {
    if (!Array.isArray(rawFrames)) return [];
    const fps = Number.isFinite(Number(fpsHint)) && Number(fpsHint) > 0 ? Number(fpsHint) : 30;
    const out = rawFrames
      .map((f, idx) => {
        if (!f || typeof f !== 'object') return null;
        const offset = Number.isFinite(Number(f.offset)) ? Math.round(Number(f.offset)) : idx - radius;
        const timeSec = Number.isFinite(Number(f.timeSec ?? f.time ?? f.sec))
          ? Math.max(0, Number(f.timeSec ?? f.time ?? f.sec))
          : Math.max(0, centerTimeSec + offset / fps);
        const frameNo = Number.isFinite(Number(f.frameNo ?? f.frame))
          ? Math.max(0, Math.round(Number(f.frameNo ?? f.frame)))
          : calcFrameNo(timeSec, fps);
        const src = String(f.dataUrl || f.imageUrl || f.url || '').trim();
        return {
          offset,
          timeSec,
          frameNo,
          src,
          error: Boolean(f.error),
        };
      })
      .filter(Boolean);
    out.sort((a, b) => a.offset - b.offset);
    return out;
  }

  function buildCutStripAiPrompt({ displayPath, videoPath, centerTimeSec, frameNo, compositePath, frames = [] }) {
    const tc = formatTimecode(centerTimeSec);
    const refPath = displayPath || videoPath || '';
    const lines = [];
    if (compositePath) {
      lines.push(
        '请先使用 read_file 读取下方切点接缝拼图（包含切点前后 -3 到 +3 共 7 帧，中央 0 帧为接缝位置）：'
      );
      lines.push('');
    }
    if (refPath) {
      lines.push(`- 原视频文件：\`${refPath}\``);
    }
    lines.push(`- 接缝位置：${tc}（第 ${frameNo} 帧）`);
    if (compositePath) {
      lines.push(`- 接缝前后 ±3 帧拼图：\`${compositePath}\``);
    }
    if (frames.length > 0) {
      const rangeStart = formatTimecode(frames[0].timeSec);
      const rangeEnd = formatTimecode(frames[frames.length - 1].timeSec);
      lines.push(`- 抽帧范围：${rangeStart} ~ ${rangeEnd}（共 ${frames.length} 帧）`);
    }
    lines.push('');
    lines.push('请帮忙检查这个切点前后是否存在闪帧、残影、跳帧或过渡突兀的问题，并给出修改建议。');
    return lines.join('\n');
  }

  function attachCutInspector(opts = {}) {
    const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    const win = opts.win || doc?.defaultView || (typeof window !== 'undefined' ? window : null);
    const panelHostEl = opts.panelHostEl || null;
    const triggerBtnEl = opts.triggerBtnEl || null;

    const state = {
      destroyed: false,
      panelOpen: false,
      status: 'idle', // idle | scanning | confirm_long | missing_ffmpeg | error | empty | ready
      sensitivity: 'standard',
      cuts: [],
      activeCutIndex: -1,
      lastRange: null, // null (full) | { startSec, endSec }
      longVideoDurationSec: 0,
      errorMessage: '',
      scanStartedAt: 0,
      scanElapsedSec: 0,
      downloadingFfmpeg: false,
      downloadPercent: 0,

      stripOpen: false,
      stripStatus: 'idle', // idle | loading | missing_ffmpeg | error | ready
      stripCenterTimeSec: 0,
      stripCenterFrameNo: 0,
      stripFrames: [],
      stripActiveOffset: 0,
      stripCompositePath: '',
      stripErrorMessage: '',
      stripSendingAi: false,
      stripRecordingNote: false,
      isNarrow: false,
    };

    let detectReqSeq = 0;
    let stripReqSeq = 0;
    let scanTimerId = null;
    let dlPollTimerId = null;
    let resizeObserver = null;

    const notify = (msg) => {
      if (!msg) return;
      if (typeof opts.onNotify === 'function') {
        try {
          opts.onNotify(msg);
        } catch {}
      }
    };

    const getDuration = () => {
      const d = Number(opts.getDuration?.() ?? 0);
      return Number.isFinite(d) && d > 0 ? d : 0;
    };

    const getCurrentTime = () => {
      const t = Number(opts.getCurrentTime?.() ?? 0);
      return Number.isFinite(t) && t >= 0 ? t : 0;
    };

    const getFps = () => {
      const f = Number(opts.getFps?.() ?? 30);
      return Number.isFinite(f) && f > 0 ? f : 30;
    };

    const getDisplayPath = (p) => {
      if (!p) return '';
      if (typeof opts.getDisplayPath === 'function') {
        try {
          const d = opts.getDisplayPath(p);
          if (d) return String(d);
        } catch {}
      }
      return String(p);
    };

    // Mount panel container (hidden by default -> zero layout footprint)
    let panelEl = null;
    if (panelHostEl && doc) {
      panelEl = mark(doc.createElement('div'));
      panelEl.className = 'aw-cut-panel';
      panelEl.setAttribute('data-aw-owned', '1');
      panelEl.hidden = true;
      panelHostEl.appendChild(panelEl);

      if (win && typeof win.ResizeObserver === 'function') {
        resizeObserver = new win.ResizeObserver((entries) => {
          if (state.destroyed || !panelEl) return;
          const w = Math.round(entries[0]?.contentRect?.width || 0);
          if (w <= 0) return;
          const nextNarrow = w < 520;
          if (nextNarrow !== state.isNarrow) {
            state.isNarrow = nextNarrow;
            panelEl.setAttribute('data-cut-narrow', nextNarrow ? '1' : '0');
          }
          if (state.stripOpen && state.stripStatus === 'ready') {
            centerStripZeroCard();
          }
        });
        resizeObserver.observe(panelEl);
      }
    }

    // Bind external trigger button click if provided
    const onTriggerClick = () => {
      if (state.destroyed) return;
      togglePanel();
    };
    if (triggerBtnEl) {
      triggerBtnEl.addEventListener('click', onTriggerClick);
    }

    function syncTriggerBtnUi() {
      if (!triggerBtnEl) return;
      triggerBtnEl.setAttribute('aria-pressed', state.panelOpen ? 'true' : 'false');
      triggerBtnEl.setAttribute('data-active', state.panelOpen ? '1' : '0');
      triggerBtnEl.setAttribute('data-loading', state.status === 'scanning' ? '1' : '0');
      if (state.cuts.length > 0) {
        triggerBtnEl.setAttribute('data-cut-count', String(state.cuts.length));
      } else {
        triggerBtnEl.removeAttribute('data-cut-count');
      }
      // Update optional count badge without clobbering existing SVG or label
      let badge = triggerBtnEl.querySelector('.aw-cut-trigger-badge');
      if (state.cuts.length > 0) {
        if (!badge && doc) {
          badge = mark(doc.createElement('span'));
          badge.className = 'aw-cut-trigger-badge';
          triggerBtnEl.appendChild(badge);
        }
        if (badge) {
          badge.textContent = String(state.cuts.length);
          badge.hidden = false;
        }
      } else if (badge) {
        badge.hidden = true;
      }
    }

    function stopScanTimer() {
      if (scanTimerId !== null) {
        clearInterval(scanTimerId);
        scanTimerId = null;
      }
    }

    function startScanTimer() {
      stopScanTimer();
      state.scanStartedAt = Date.now();
      state.scanElapsedSec = 0;
      scanTimerId = setInterval(() => {
        if (state.destroyed || state.status !== 'scanning') {
          stopScanTimer();
          return;
        }
        state.scanElapsedSec = Math.max(0, (Date.now() - state.scanStartedAt) / 1000);
        const timerEl = panelEl?.querySelector('[data-cut-elapsed="1"]');
        if (timerEl) timerEl.textContent = `${state.scanElapsedSec.toFixed(1)}s`;
      }, 200);
    }

    function findNearestCutIndex(timeSec) {
      if (!state.cuts.length) return -1;
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < state.cuts.length; i++) {
        const d = Math.abs(state.cuts[i].timeSec - timeSec);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestDist <= 0.12 ? bestIdx : -1;
    }

    // ── Scrub Track Cut Ticks Overlay ──
    function getTrackElements() {
      if (typeof opts.getScrubTrackEls !== 'function') return [];
      try {
        const list = opts.getScrubTrackEls();
        return Array.isArray(list) ? list.filter(Boolean) : [];
      } catch {
        return [];
      }
    }

    function syncTicks() {
      if (state.destroyed || !doc) return;
      const tracks = getTrackElements();
      const dur = getDuration();
      const view =
        (typeof opts.getScrubViewWindow === 'function' ? opts.getScrubViewWindow() : null) || {
          startNorm: 0,
          endNorm: 1,
          spanNorm: 1,
        };
      const startNorm = Math.max(0, Math.min(1, Number(view.startNorm) || 0));
      const spanNorm = Math.max(1e-6, Number(view.spanNorm) || Math.max(1e-6, (Number(view.endNorm) || 1) - startNorm));
      const endNorm = Math.min(1, startNorm + spanNorm);
      const curTime = getCurrentTime();
      const nearestIdx = findNearestCutIndex(curTime);
      if (nearestIdx !== -1) state.activeCutIndex = nearestIdx;

      for (const trackEl of tracks) {
        let layer = trackEl.querySelector('.aw-scrub-cut-ticks');
        if (!state.cuts.length || dur <= 0) {
          if (layer) layer.innerHTML = '';
          continue;
        }
        if (!layer) {
          layer = mark(doc.createElement('div'));
          layer.className = 'aw-scrub-cut-ticks';
          layer.setAttribute('data-aw-owned', '1');
          trackEl.appendChild(layer);
        }

        const frag = doc.createDocumentFragment();
        for (let i = 0; i < state.cuts.length; i++) {
          const cut = state.cuts[i];
          const norm = cut.timeSec / dur;
          if (norm < startNorm - 0.002 || norm > endNorm + 0.002) continue;
          const pct = Math.max(0, Math.min(100, ((norm - startNorm) / spanNorm) * 100));

          const btn = mark(doc.createElement('button'));
          btn.type = 'button';
          btn.className = 'aw-scrub-cut-tick';
          btn.style.left = `${pct.toFixed(3)}%`;
          btn.setAttribute('data-cut-idx', String(i));
          const isActive = i === state.activeCutIndex;
          btn.setAttribute('data-active', isActive ? '1' : '0');
          const scoreText =
            cut.score !== null
              ? ` · 突变度 ${cut.score >= 1 ? cut.score.toFixed(1) : cut.score.toFixed(2)}`
              : '';
          btn.title = `切点 #${i + 1} · ${formatTimecode(cut.timeSec)}${scoreText}（点击跳转）`;
          btn.setAttribute('aria-label', `跳到切点 ${i + 1} ${formatTimecode(cut.timeSec)}`);

          btn.addEventListener('pointerdown', (ev) => {
            ev.stopPropagation();
          });
          btn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            jumpToCutIndex(i);
          });
          frag.appendChild(btn);
        }

        layer.innerHTML = '';
        layer.appendChild(frag);
      }

      // Sync active cut readout in bar if open and ready
      if (state.panelOpen && state.status === 'ready') {
        const badgeEl = panelEl?.querySelector('[data-cut-counter="1"]');
        if (badgeEl) badgeEl.textContent = buildReadyCounterText();
      }
    }

    function removeAllTickLayers() {
      const tracks = getTrackElements();
      for (const trackEl of tracks) {
        trackEl.querySelectorAll('.aw-scrub-cut-ticks').forEach((n) => n.remove());
      }
    }

    function buildReadyCounterText() {
      const total = state.cuts.length;
      if (!total) return '0 个切点';
      if (state.activeCutIndex >= 0 && state.activeCutIndex < total) {
        const c = state.cuts[state.activeCutIndex];
        return `切点 ${state.activeCutIndex + 1} / ${total} · ${formatTimecode(c.timeSec)}`;
      }
      return `已检出 ${total} 个切点`;
    }

    // ── Core Actions ──
    function togglePanel(forceOpen) {
      if (state.destroyed) return state.panelOpen;
      const next = typeof forceOpen === 'boolean' ? forceOpen : !state.panelOpen;
      if (state.panelOpen === next) {
        syncTriggerBtnUi();
        return state.panelOpen;
      }
      state.panelOpen = next;
      if (panelEl) panelEl.hidden = !next;
      if (next) {
        renderPanel();
      }
      syncTriggerBtnUi();
      return state.panelOpen;
    }

    function computeCurrentWindowRange(halfSpanSec = 60) {
      const cur = getCurrentTime();
      const dur = getDuration();
      const startSec = Math.max(0, Math.floor(cur - halfSpanSec));
      const endSec = dur > 0 ? Math.min(dur, Math.ceil(cur + halfSpanSec)) : Math.ceil(cur + halfSpanSec);
      return { rangeStartSec: startSec, rangeEndSec: Math.max(startSec + 1, endSec) };
    }

    async function triggerDetect(detectOpts = {}) {
      if (state.destroyed) return { ok: false, error: '组件已销毁' };
      const nextSens = VALID_SENS.has(detectOpts.sensitivity) ? detectOpts.sensitivity : state.sensitivity;
      state.sensitivity = nextSens;

      if (!state.panelOpen) {
        state.panelOpen = true;
        if (panelEl) panelEl.hidden = false;
      }

      const rangeStartSec =
        detectOpts.rangeStartSec !== undefined && detectOpts.rangeStartSec !== null
          ? Number(detectOpts.rangeStartSec)
          : undefined;
      const rangeEndSec =
        detectOpts.rangeEndSec !== undefined && detectOpts.rangeEndSec !== null
          ? Number(detectOpts.rangeEndSec)
          : undefined;
      const force = Boolean(detectOpts.force);

      // If host explicitly reports FFmpeg unavailable and this isn't an explicit retry call
      if (
        !detectOpts._skipLocalFfmpegPrecheck &&
        typeof opts.getFfmpegAvailable === 'function' &&
        opts.getFfmpegAvailable() === false
      ) {
        state.status = 'missing_ffmpeg';
        state.errorMessage = '当前未检测到内置或系统 FFmpeg，无法执行切点检测。';
        renderPanel();
        syncTriggerBtnUi();
        return { ok: false, missingFfmpeg: true };
      }

      if (typeof opts.onDetectCuts !== 'function') {
        state.status = 'error';
        state.errorMessage = '未连接切点检测服务。';
        renderPanel();
        syncTriggerBtnUi();
        return { ok: false, error: state.errorMessage };
      }

      if (state.status === 'scanning' && typeof opts.onCancelCuts === 'function') {
        try {
          opts.onCancelCuts(opts.videoPath);
        } catch {}
      }

      const seq = ++detectReqSeq;
      state.status = 'scanning';
      state.errorMessage = '';
      state.lastRange =
        Number.isFinite(rangeStartSec) && Number.isFinite(rangeEndSec)
          ? { startSec: rangeStartSec, endSec: rangeEndSec }
          : null;
      startScanTimer();
      renderPanel();
      syncTriggerBtnUi();

      try {
        const res = await opts.onDetectCuts({
          path: opts.videoPath,
          sensitivity: nextSens,
          rangeStartSec,
          rangeEndSec,
          force,
        });
        if (state.destroyed || seq !== detectReqSeq) return { ok: false, cancelled: true };
        stopScanTimer();

        if (!res || res.cancelled) {
          state.status = state.cuts.length > 0 ? 'ready' : 'idle';
          renderPanel();
          syncTriggerBtnUi();
          return { ok: false, cancelled: true };
        }
        if (res.missingFfmpeg) {
          state.status = 'missing_ffmpeg';
          state.errorMessage = String(res.error || res.message || '缺少 FFmpeg，无法检测切点。');
          renderPanel();
          syncTriggerBtnUi();
          return res;
        }
        if (res.confirmLongVideo) {
          state.status = 'confirm_long';
          state.longVideoDurationSec = Number(res.durationSec || getDuration() || 0);
          state.errorMessage = String(res.message || '');
          renderPanel();
          syncTriggerBtnUi();
          return res;
        }
        if (res.ok === false) {
          state.status = 'error';
          state.errorMessage = String(res.error || res.message || '切点检测失败，请重试。');
          renderPanel();
          syncTriggerBtnUi();
          return res;
        }

        const cuts = normalizeCutsList(res.cuts || [], getFps());
        state.cuts = cuts;
        state.activeCutIndex = findNearestCutIndex(getCurrentTime());
        if (cuts.length === 0) {
          state.status = 'empty';
        } else {
          state.status = 'ready';
        }
        if (typeof opts.onCutsChanged === 'function') {
          try {
            opts.onCutsChanged(cuts.slice());
          } catch {}
        }
        syncTicks();
        renderPanel();
        syncTriggerBtnUi();
        return { ok: true, cuts: cuts.slice() };
      } catch (err) {
        if (state.destroyed || seq !== detectReqSeq) return { ok: false, cancelled: true };
        stopScanTimer();
        state.status = 'error';
        state.errorMessage = err?.message || String(err || '切点检测异常中断');
        renderPanel();
        syncTriggerBtnUi();
        return { ok: false, error: state.errorMessage };
      }
    }

    function cancelDetect() {
      detectReqSeq++;
      stopScanTimer();
      if (typeof opts.onCancelCuts === 'function') {
        try {
          opts.onCancelCuts(opts.videoPath);
        } catch {}
      }
      state.status = state.cuts.length > 0 ? 'ready' : 'idle';
      renderPanel();
      syncTriggerBtnUi();
      notify('已取消切点扫描');
    }

    function stopDlPollTimer() {
      if (dlPollTimerId) {
        clearTimeout(dlPollTimerId);
        dlPollTimerId = null;
      }
    }

    async function handleDownloadFfmpeg(retryTarget = 'detect') {
      if (state.downloadingFfmpeg || typeof opts.onTriggerDownloadFfmpeg !== 'function') return;
      state.downloadingFfmpeg = true;
      state.downloadPercent = 0;
      renderPanel();

      const finishReadyAndRetry = () => {
        stopDlPollTimer();
        state.downloadingFfmpeg = false;
        state.downloadPercent = 100;
        try { opts.onFfmpegReady?.(); } catch {}
        notify('FFmpeg 已就绪，正在重试…');
        if (retryTarget === 'strip') {
          loadStripAt(state.stripCenterTimeSec || getCurrentTime(), { _skipLocalFfmpegPrecheck: true });
        } else {
          triggerDetect({ _skipLocalFfmpegPrecheck: true });
        }
      };

      const pollFfmpegDownloadStatus = async (attempts = 0) => {
        if (state.destroyed || !state.downloadingFfmpeg) return;
        if (typeof opts.onGetFfmpegStatus !== 'function') {
          state.downloadingFfmpeg = false;
          renderPanel();
          notify('已启动内置 FFmpeg 下载，完成后请点击重试');
          return;
        }
        try {
          const st = await opts.onGetFfmpegStatus(false);
          if (state.destroyed || !state.downloadingFfmpeg) return;
          if (st?.available) {
            finishReadyAndRetry();
            return;
          }
          if (st?.downloading) {
            state.downloadPercent = Math.max(0, Math.min(99, Math.round(Number(st.percent || 0))));
            renderPanel();
            if (attempts < 300) {
              dlPollTimerId = setTimeout(() => void pollFfmpegDownloadStatus(attempts + 1), 600);
              return;
            }
          }
          state.downloadingFfmpeg = false;
          renderPanel();
          notify(st?.error ? `下载 FFmpeg 失败：${st.error}` : 'FFmpeg 下载未完成，请稍后重试');
        } catch (err) {
          if (state.destroyed) return;
          state.downloadingFfmpeg = false;
          renderPanel();
          notify(`检查 FFmpeg 状态失败：${err?.message || String(err)}`);
        }
      };

      try {
        const res = await opts.onTriggerDownloadFfmpeg();
        if (state.destroyed) return;
        if (res && res.ok === false) {
          state.downloadingFfmpeg = false;
          notify(`下载 FFmpeg 失败：${res.error || '请稍后重试'}`);
          renderPanel();
          return;
        }
        const statusObj = res?.status || res;
        if (statusObj?.available) {
          finishReadyAndRetry();
          return;
        }
        if (statusObj?.downloading || res?.started) {
          state.downloadPercent = Math.max(0, Math.min(99, Math.round(Number(statusObj?.percent || 0))));
          renderPanel();
          dlPollTimerId = setTimeout(() => void pollFfmpegDownloadStatus(0), 600);
          return;
        }
        finishReadyAndRetry();
      } catch (err) {
        if (state.destroyed) return;
        stopDlPollTimer();
        state.downloadingFfmpeg = false;
        notify(`下载 FFmpeg 出错：${err?.message || String(err)}`);
        renderPanel();
      }
    }

    function jumpToCutIndex(index) {
      if (!state.cuts.length) return false;
      const idx = Math.max(0, Math.min(state.cuts.length - 1, Math.floor(Number(index) || 0)));
      const target = state.cuts[idx];
      if (!target) return false;
      state.activeCutIndex = idx;
      if (typeof opts.seekTo === 'function') {
        opts.seekTo(target.timeSec);
      }
      syncTicks();
      renderPanel();
      if (state.stripOpen) {
        loadStripAt(target.timeSec);
      }
      return true;
    }

    function jumpRelative(delta) {
      const step = Number(delta) || 0;
      if (!step) return false;
      if (!state.cuts.length) {
        if (state.panelOpen) notify('尚未扫描切点，请先点击「开始扫描切点」');
        return false;
      }
      const now = getCurrentTime();
      if (step > 0) {
        const nextIdx = state.cuts.findIndex((c) => c.timeSec > now + JUMP_EPS_SEC);
        if (nextIdx === -1) {
          notify('已是最后一个切点');
          return false;
        }
        return jumpToCutIndex(nextIdx);
      }
      let prevIdx = -1;
      for (let i = state.cuts.length - 1; i >= 0; i--) {
        if (state.cuts[i].timeSec < now - JUMP_EPS_SEC) {
          prevIdx = i;
          break;
        }
      }
      if (prevIdx === -1) {
        notify('已是第一个切点');
        return false;
      }
      return jumpToCutIndex(prevIdx);
    }

    async function loadStripAt(timeSec, loadOpts = {}) {
      if (state.destroyed) return { ok: false, error: '组件已销毁' };
      const centerSec = Math.max(
        0,
        Number.isFinite(Number(timeSec)) ? Number(timeSec) : getCurrentTime()
      );
      const fps = getFps();
      const radius = Number.isInteger(loadOpts.radius) ? loadOpts.radius : DEFAULT_RADIUS;

      if (!state.panelOpen) {
        state.panelOpen = true;
        if (panelEl) panelEl.hidden = false;
        syncTriggerBtnUi();
      }

      state.stripOpen = true;
      state.stripCenterTimeSec = centerSec;
      state.stripCenterFrameNo = calcFrameNo(centerSec, fps);
      state.stripActiveOffset = 0;
      state.stripCompositePath = '';
      state.stripErrorMessage = '';

      if (
        !loadOpts._skipLocalFfmpegPrecheck &&
        typeof opts.getFfmpegAvailable === 'function' &&
        opts.getFfmpegAvailable() === false
      ) {
        state.stripStatus = 'missing_ffmpeg';
        state.stripErrorMessage = '缺少 FFmpeg，无法抽取前后接缝帧。';
        renderPanel();
        return { ok: false, missingFfmpeg: true };
      }

      if (typeof opts.onFetchCutStrip !== 'function') {
        state.stripStatus = 'error';
        state.stripErrorMessage = '未连接抽帧服务。';
        renderPanel();
        return { ok: false, error: state.stripErrorMessage };
      }

      const seq = ++stripReqSeq;
      state.stripStatus = 'loading';
      renderPanel();

      try {
        const res = await opts.onFetchCutStrip({
          path: opts.videoPath,
          centerTimeSec: centerSec,
          radius,
          fpsHint: fps,
          saveComposite: Boolean(loadOpts.saveComposite),
        });
        if (state.destroyed || seq !== stripReqSeq) return { ok: false, stale: true };

        if (!res || res.ok === false) {
          if (res?.missingFfmpeg) {
            state.stripStatus = 'missing_ffmpeg';
            state.stripErrorMessage = String(res.error || res.message || '缺少 FFmpeg，无法抽取前后帧。');
          } else {
            state.stripStatus = 'error';
            state.stripErrorMessage = String(res?.error || res?.message || '抽取接缝前后帧失败，请重试。');
          }
          renderPanel();
          return res || { ok: false, error: state.stripErrorMessage };
        }

        const frames = normalizeStripFrames(res.frames || [], centerSec, radius, res.fps || fps);
        if (!frames.length) {
          state.stripStatus = 'error';
          state.stripErrorMessage = '未返回有效帧画面，请重试。';
          renderPanel();
          return { ok: false, error: state.stripErrorMessage };
        }

        state.stripFrames = frames;
        const centerCard = frames.find((f) => f.offset === 0) || frames[Math.floor(frames.length / 2)];
        state.stripCenterTimeSec = centerCard.timeSec;
        state.stripCenterFrameNo = centerCard.frameNo;
        state.stripCompositePath = String(res.compositePath || res.capturePath || '').trim();
        state.stripStatus = 'ready';
        renderPanel();
        centerStripZeroCard();
        try {
          panelEl?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        } catch {}
        return { ok: true, frames, compositePath: state.stripCompositePath };
      } catch (err) {
        if (state.destroyed || seq !== stripReqSeq) return { ok: false, stale: true };
        state.stripStatus = 'error';
        state.stripErrorMessage = err?.message || String(err || '抽帧异常');
        renderPanel();
        return { ok: false, error: state.stripErrorMessage };
      }
    }

    function centerStripZeroCard() {
      if (!panelEl) return;
      const track = panelEl.querySelector('.aw-cut-strip-track');
      const zeroCard = panelEl.querySelector('.aw-cut-frame-card[data-offset="0"]');
      if (!track || !zeroCard) return;
      const scrollWork = () => {
        if (state.destroyed) return;
        const targetLeft = zeroCard.offsetLeft - (track.clientWidth - zeroCard.clientWidth) / 2;
        track.scrollLeft = Math.max(0, Math.round(targetLeft));
      };
      if (win && typeof win.requestAnimationFrame === 'function') {
        win.requestAnimationFrame(scrollWork);
      } else {
        scrollWork();
      }
    }

    async function ensureCompositePath() {
      if (state.stripCompositePath) return state.stripCompositePath;
      if (typeof opts.onFetchCutStrip !== 'function') return '';
      const res = await opts.onFetchCutStrip({
        path: opts.videoPath,
        centerTimeSec: state.stripCenterTimeSec,
        radius: DEFAULT_RADIUS,
        fpsHint: getFps(),
        saveComposite: true,
      });
      if (res && res.ok !== false) {
        const comp = String(res.compositePath || res.capturePath || '').trim();
        if (comp) {
          state.stripCompositePath = comp;
          return comp;
        }
      }
      return '';
    }

    async function handleRecordAnnotation() {
      if (state.stripRecordingNote || typeof opts.onRecordCutAnnotation !== 'function') return;
      state.stripRecordingNote = true;
      renderPanel();
      try {
        const compPath = await ensureCompositePath();
        const activeFrame =
          state.stripFrames.find((f) => f.offset === state.stripActiveOffset) ||
          state.stripFrames.find((f) => f.offset === 0) ||
          { timeSec: state.stripCenterTimeSec, frameNo: state.stripCenterFrameNo };
        const tc = formatTimecode(activeFrame.timeSec);
        const note = `切点接缝检查（${tc} · 第 ${activeFrame.frameNo} 帧）`;
        await opts.onRecordCutAnnotation({
          timeSec: activeFrame.timeSec,
          frameNo: activeFrame.frameNo,
          note,
          compositePath: compPath,
        });
        notify('已将当前接缝记入视频批注本');
      } catch (err) {
        notify(`记入批注失败：${err?.message || String(err)}`);
      } finally {
        if (!state.destroyed) {
          state.stripRecordingNote = false;
          renderPanel();
        }
      }
    }

    async function handleSendStripToAi() {
      if (state.stripSendingAi || typeof opts.onSendCutStripToAi !== 'function') return;
      state.stripSendingAi = true;
      renderPanel();
      try {
        const compPath = await ensureCompositePath();
        const promptText = buildCutStripAiPrompt({
          displayPath: getDisplayPath(opts.videoPath),
          videoPath: opts.videoPath,
          centerTimeSec: state.stripCenterTimeSec,
          frameNo: state.stripCenterFrameNo,
          compositePath: compPath,
          frames: state.stripFrames,
        });
        const frameCount = state.stripFrames.length;
        await opts.onSendCutStripToAi(promptText, {
          kind: 'cut_strip',
          frameCount,
          timeSec: state.stripCenterTimeSec,
          frameNo: state.stripCenterFrameNo,
          compositePath: compPath,
          frames: state.stripFrames.slice(),
        });
      } catch (err) {
        notify(`发送接缝图失败：${err?.message || String(err)}`);
      } finally {
        if (!state.destroyed) {
          state.stripSendingAi = false;
          renderPanel();
        }
      }
    }

    // ── Panel Rendering ──
    function buildSensSegmentHtml(compact = false) {
      return `
        <div class="aw-cut-seg ${compact ? 'is-compact' : ''}" role="group" aria-label="切点灵敏度">
          ${SENSITIVITIES.map(
            (s) => `
              <button type="button" class="aw-cut-seg-btn" data-cut-sens="${s.id}" data-active="${state.sensitivity === s.id ? '1' : '0'}" title="${esc(s.tip)}">${esc(s.label)}</button>
            `
          ).join('')}
        </div>
      `;
    }

    function buildBarHtml() {
      const closeBtn = `<button type="button" class="aw-cut-btn aw-cut-btn-icon" data-cut-act="close" title="收起切点栏" aria-label="收起切点栏">${ICONS.close}</button>`;

      if (state.status === 'idle') {
        return `
          <div class="aw-cut-bar" data-cut-state="idle">
            <div class="aw-cut-bar-left">
              <span class="aw-cut-label">${ICONS.scissors}<span>灵敏度</span></span>
              ${buildSensSegmentHtml(false)}
            </div>
            <div class="aw-cut-bar-right">
              <button type="button" class="aw-cut-btn aw-cut-btn-primary" data-cut-act="scan">${ICONS.scan}<span>开始扫描切点</span></button>
              <button type="button" class="aw-cut-btn" data-cut-act="strip-now" title="不扫全片，直接查看当前播放位置前后 ±3 帧">${ICONS.film}<span>检查当前位置 ±3 帧</span></button>
              ${closeBtn}
            </div>
          </div>
        `;
      }

      if (state.status === 'scanning') {
        const rangeHint = state.lastRange
          ? `（${formatTimecode(state.lastRange.startSec)} ~ ${formatTimecode(state.lastRange.endSec)}）`
          : '';
        return `
          <div class="aw-cut-bar" data-cut-state="scanning">
            <div class="aw-cut-bar-left">
              <span class="aw-cut-status-spin">${ICONS.spinner}</span>
              <span class="aw-cut-msg">正在扫描切点${esc(rangeHint)}…</span>
              <span class="aw-cut-elapsed" data-cut-elapsed="1">${state.scanElapsedSec.toFixed(1)}s</span>
            </div>
            <div class="aw-cut-bar-right">
              <button type="button" class="aw-cut-btn" data-cut-act="cancel">取消</button>
            </div>
          </div>
        `;
      }

      if (state.status === 'confirm_long') {
        const mins = Math.max(10, Math.round((state.longVideoDurationSec || getDuration() || 600) / 60));
        const desc = state.errorMessage || `该视频约 ${mins} 分钟，全片扫描耗时较长，建议先扫描当前位置附近。`;
        return `
          <div class="aw-cut-bar is-wrap" data-cut-state="confirm_long">
            <div class="aw-cut-bar-left">
              <span class="aw-cut-icon-warn">${ICONS.alert}</span>
              <span class="aw-cut-msg">${esc(desc)}</span>
            </div>
            <div class="aw-cut-bar-right">
              <button type="button" class="aw-cut-btn aw-cut-btn-primary" data-cut-act="scan-window">仅扫当前前后 60 秒</button>
              <button type="button" class="aw-cut-btn" data-cut-act="scan-force">仍然全片扫描</button>
              <button type="button" class="aw-cut-btn aw-cut-btn-ghost" data-cut-act="back-idle">取消</button>
            </div>
          </div>
        `;
      }

      if (state.status === 'missing_ffmpeg') {
        const hasDownload = typeof opts.onTriggerDownloadFfmpeg === 'function';
        return `
          <div class="aw-cut-bar is-wrap" data-cut-state="missing_ffmpeg">
            <div class="aw-cut-bar-left">
              <span class="aw-cut-icon-warn">${ICONS.alert}</span>
              <span class="aw-cut-msg">${esc(state.errorMessage || '缺少 FFmpeg，暂时无法扫描切点。')}</span>
            </div>
            <div class="aw-cut-bar-right">
              ${
                hasDownload
                  ? `<button type="button" class="aw-cut-btn aw-cut-btn-primary" data-cut-act="dl-ffmpeg-detect" ${state.downloadingFfmpeg ? 'disabled' : ''}>${ICONS.download}<span>${state.downloadingFfmpeg ? (state.downloadPercent > 0 ? `正在下载 FFmpeg (${state.downloadPercent}%)…` : '正在下载 FFmpeg…') : '一键下载内置 FFmpeg'}</span></button>`
                  : ''
              }
              <button type="button" class="aw-cut-btn" data-cut-act="retry-detect">${ICONS.retry}<span>重试</span></button>
              ${closeBtn}
            </div>
          </div>
        `;
      }

      if (state.status === 'error') {
        return `
          <div class="aw-cut-bar is-wrap" data-cut-state="error">
            <div class="aw-cut-bar-left">
              <span class="aw-cut-icon-danger">${ICONS.alert}</span>
              <span class="aw-cut-msg">${esc(state.errorMessage || '切点扫描失败')}</span>
            </div>
            <div class="aw-cut-bar-right">
              <button type="button" class="aw-cut-btn aw-cut-btn-primary" data-cut-act="retry-detect">${ICONS.retry}<span>重试</span></button>
              <button type="button" class="aw-cut-btn" data-cut-act="scan-window">仅扫当前前后 60 秒</button>
              ${closeBtn}
            </div>
          </div>
        `;
      }

      if (state.status === 'empty') {
        const isAlreadySens = state.sensitivity === 'sensitive';
        return `
          <div class="aw-cut-bar is-wrap" data-cut-state="empty">
            <div class="aw-cut-bar-left">
              <span class="aw-cut-msg">当前「${esc(sensLabelOf(state.sensitivity))}」灵敏度未检出明显切点</span>
            </div>
            <div class="aw-cut-bar-right">
              ${
                isAlreadySens
                  ? `<button type="button" class="aw-cut-btn aw-cut-btn-primary" data-cut-act="retry-detect">${ICONS.retry}<span>重新扫描</span></button>`
                  : `<button type="button" class="aw-cut-btn aw-cut-btn-primary" data-cut-act="rescan-sensitive">换「敏感」重扫</button>`
              }
              <button type="button" class="aw-cut-btn" data-cut-act="strip-now">${ICONS.film}<span>手动查看当前 ±3 帧</span></button>
              ${closeBtn}
            </div>
          </div>
        `;
      }

      // Ready state
      return `
        <div class="aw-cut-bar is-wrap" data-cut-state="ready">
          <div class="aw-cut-bar-left">
            <span class="aw-cut-counter" data-cut-counter="1">${esc(buildReadyCounterText())}</span>
            <div class="aw-cut-jump-group">
              <button type="button" class="aw-cut-btn aw-cut-btn-sm" data-cut-act="jump-prev" title="跳到上一切点 ([)">${ICONS.prev}<span>上一切点</span></button>
              <button type="button" class="aw-cut-btn aw-cut-btn-sm" data-cut-act="jump-next" title="跳到下一切点 (])"><span>下一切点</span>${ICONS.next}</button>
            </div>
          </div>
          <div class="aw-cut-bar-right">
            ${buildSensSegmentHtml(true)}
            <button type="button" class="aw-cut-btn ${state.stripOpen ? 'is-accent' : ''}" data-cut-act="toggle-strip" aria-pressed="${state.stripOpen ? 'true' : 'false'}">
              ${ICONS.film}<span>${state.stripOpen ? '收起 ±3 帧' : '展开 ±3 帧'}</span>
            </button>
            ${closeBtn}
          </div>
        </div>
      `;
    }

    function buildStripHtml() {
      if (!state.stripOpen) return '';

      if (state.stripStatus === 'loading') {
        const skels = [-3, -2, -1, 0, 1, 2, 3]
          .map(
            (off) => `
              <div class="aw-cut-frame-card is-skeleton" data-offset="${off}">
                <div class="aw-cut-frame-thumb"></div>
                <div class="aw-cut-frame-meta">${off === 0 ? '0 接缝' : `${off > 0 ? '+' : ''}${off} 帧`}</div>
              </div>
            `
          )
          .join('');
        return `
          <div class="aw-cut-strip-wrap" data-strip-state="loading">
            <div class="aw-cut-strip-head">
              <span class="aw-cut-strip-title">${ICONS.spinner}<span>正在抽取 ${esc(formatTimecode(state.stripCenterTimeSec))} 前后 ±3 帧…</span></span>
            </div>
            <div class="aw-cut-strip-track">${skels}</div>
          </div>
        `;
      }

      if (state.stripStatus === 'missing_ffmpeg') {
        const hasDownload = typeof opts.onTriggerDownloadFfmpeg === 'function';
        return `
          <div class="aw-cut-strip-wrap" data-strip-state="missing_ffmpeg">
            <div class="aw-cut-strip-err">
              <span class="aw-cut-icon-warn">${ICONS.alert}</span>
              <span class="aw-cut-msg">${esc(state.stripErrorMessage || '缺少 FFmpeg，无法抽取前后 ±3 帧。')}</span>
              <div class="aw-cut-strip-err-ops">
                ${
                  hasDownload
                    ? `<button type="button" class="aw-cut-btn aw-cut-btn-primary aw-cut-btn-sm" data-cut-act="dl-ffmpeg-strip" ${state.downloadingFfmpeg ? 'disabled' : ''}>${ICONS.download}<span>${state.downloadingFfmpeg ? (state.downloadPercent > 0 ? `正在下载 (${state.downloadPercent}%)…` : '正在下载…') : '一键下载内置 FFmpeg'}</span></button>`
                    : ''
                }
                <button type="button" class="aw-cut-btn aw-cut-btn-sm" data-cut-act="retry-strip">${ICONS.retry}<span>重试抽帧</span></button>
              </div>
            </div>
          </div>
        `;
      }

      if (state.stripStatus === 'error') {
        return `
          <div class="aw-cut-strip-wrap" data-strip-state="error">
            <div class="aw-cut-strip-err">
              <span class="aw-cut-icon-danger">${ICONS.alert}</span>
              <span class="aw-cut-msg">${esc(state.stripErrorMessage || '抽帧失败，请重试。')}</span>
              <div class="aw-cut-strip-err-ops">
                <button type="button" class="aw-cut-btn aw-cut-btn-primary aw-cut-btn-sm" data-cut-act="retry-strip">${ICONS.retry}<span>重试抽帧</span></button>
              </div>
            </div>
          </div>
        `;
      }

      if (state.stripStatus !== 'ready' || !state.stripFrames.length) return '';

      const cardsHtml = state.stripFrames
        .map((fr) => {
          const isZero = fr.offset === 0;
          const isSel = fr.offset === state.stripActiveOffset;
          const offsetLabel = isZero ? '0 接缝' : `${fr.offset > 0 ? '+' : ''}${fr.offset} 帧`;
          return `
            <button type="button" class="aw-cut-frame-card" data-offset="${fr.offset}" data-zero="${isZero ? '1' : '0'}" data-selected="${isSel ? '1' : '0'}" title="点击暂停并跳到 ${esc(formatTimecode(fr.timeSec))}（第 ${fr.frameNo} 帧）">
              <span class="aw-cut-frame-thumb">
                ${
                  fr.src
                    ? `<img class="aw-cut-frame-img" src="${esc(fr.src)}" alt="${esc(offsetLabel)}" draggable="false" />`
                    : `<span class="aw-cut-frame-missing">不可用</span>`
                }
              </span>
              <span class="aw-cut-frame-meta">
                <span class="aw-cut-frame-off">${esc(offsetLabel)}</span>
                <span class="aw-cut-frame-tc">${esc(formatTimecode(fr.timeSec))}</span>
              </span>
            </button>
          `;
        })
        .join('');

      const canNote = typeof opts.onRecordCutAnnotation === 'function';
      const canAi = typeof opts.onSendCutStripToAi === 'function';

      return `
        <div class="aw-cut-strip-wrap" data-strip-state="ready">
          <div class="aw-cut-strip-head">
            <span class="aw-cut-strip-title">接缝 ${esc(formatTimecode(state.stripCenterTimeSec))} · 第 ${state.stripCenterFrameNo} 帧</span>
            <div class="aw-cut-strip-actions">
              ${
                canNote
                  ? `<button type="button" class="aw-cut-btn aw-cut-btn-sm" data-cut-act="record-note" ${state.stripRecordingNote ? 'disabled' : ''}>${ICONS.note}<span>${state.stripRecordingNote ? '写入中…' : '记入批注'}</span></button>`
                  : ''
              }
              ${
                canAi
                  ? `<button type="button" class="aw-cut-btn aw-cut-btn-primary aw-cut-btn-sm" data-cut-act="send-strip-ai" ${state.stripSendingAi ? 'disabled' : ''}>${ICONS.sendAi}<span>${state.stripSendingAi ? '生成中…' : '发接缝图给 AI'}</span></button>`
                  : ''
              }
            </div>
          </div>
          <div class="aw-cut-strip-track" role="listbox" aria-label="接缝前后 ±3 帧">${cardsHtml}</div>
        </div>
      `;
    }

    function renderPanel() {
      if (state.destroyed || !panelEl) return;
      panelEl.hidden = !state.panelOpen;
      if (!state.panelOpen) return;

      panelEl.innerHTML = buildBarHtml() + buildStripHtml();
      bindPanelEvents();
    }

    function bindPanelEvents() {
      if (!panelEl) return;

      panelEl.querySelectorAll('[data-cut-sens]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextSens = btn.getAttribute('data-cut-sens');
          if (!VALID_SENS.has(nextSens)) return;
          const prevSens = state.sensitivity;
          state.sensitivity = nextSens;
          if (state.status === 'ready' && prevSens !== nextSens) {
            triggerDetect({
              sensitivity: nextSens,
              rangeStartSec: state.lastRange?.startSec,
              rangeEndSec: state.lastRange?.endSec,
            });
          } else {
            renderPanel();
          }
        });
      });

      panelEl.querySelector('[data-cut-act="scan"]')?.addEventListener('click', () => triggerDetect());
      panelEl.querySelector('[data-cut-act="retry-detect"]')?.addEventListener('click', () =>
        triggerDetect({
          rangeStartSec: state.lastRange?.startSec,
          rangeEndSec: state.lastRange?.endSec,
          _skipLocalFfmpegPrecheck: true,
        })
      );
      panelEl.querySelector('[data-cut-act="rescan-sensitive"]')?.addEventListener('click', () =>
        triggerDetect({
          sensitivity: 'sensitive',
          rangeStartSec: state.lastRange?.startSec,
          rangeEndSec: state.lastRange?.endSec,
        })
      );
      panelEl.querySelector('[data-cut-act="scan-window"]')?.addEventListener('click', () => {
        const range = computeCurrentWindowRange(60);
        triggerDetect({ ...range, force: true });
      });
      panelEl.querySelector('[data-cut-act="scan-force"]')?.addEventListener('click', () => {
        triggerDetect({ force: true });
      });
      panelEl.querySelector('[data-cut-act="cancel"]')?.addEventListener('click', () => cancelDetect());
      panelEl.querySelector('[data-cut-act="back-idle"]')?.addEventListener('click', () => {
        state.status = state.cuts.length > 0 ? 'ready' : 'idle';
        renderPanel();
      });
      panelEl.querySelector('[data-cut-act="close"]')?.addEventListener('click', () => togglePanel(false));

      panelEl.querySelector('[data-cut-act="jump-prev"]')?.addEventListener('click', () => jumpRelative(-1));
      panelEl.querySelector('[data-cut-act="jump-next"]')?.addEventListener('click', () => jumpRelative(1));

      panelEl.querySelector('[data-cut-act="strip-now"]')?.addEventListener('click', () => {
        loadStripAt(getCurrentTime());
      });
      panelEl.querySelector('[data-cut-act="toggle-strip"]')?.addEventListener('click', () => {
        if (state.stripOpen) {
          state.stripOpen = false;
          renderPanel();
        } else {
          const activeCut =
            state.activeCutIndex >= 0 && state.cuts[state.activeCutIndex]
              ? state.cuts[state.activeCutIndex].timeSec
              : getCurrentTime();
          loadStripAt(activeCut);
        }
      });
      panelEl.querySelector('[data-cut-act="retry-strip"]')?.addEventListener('click', () => {
        loadStripAt(state.stripCenterTimeSec || getCurrentTime(), { _skipLocalFfmpegPrecheck: true });
      });

      panelEl.querySelector('[data-cut-act="dl-ffmpeg-detect"]')?.addEventListener('click', () => {
        handleDownloadFfmpeg('detect');
      });
      panelEl.querySelector('[data-cut-act="dl-ffmpeg-strip"]')?.addEventListener('click', () => {
        handleDownloadFfmpeg('strip');
      });

      panelEl.querySelector('[data-cut-act="record-note"]')?.addEventListener('click', () => {
        handleRecordAnnotation();
      });
      panelEl.querySelector('[data-cut-act="send-strip-ai"]')?.addEventListener('click', () => {
        handleSendStripToAi();
      });

      // Frame cards click -> pause + exact seek
      panelEl.querySelectorAll('.aw-cut-frame-card[data-offset]').forEach((card) => {
        if (card.classList.contains('is-skeleton')) return;
        const off = Number(card.getAttribute('data-offset'));
        card.addEventListener('click', () => {
          const fr = state.stripFrames.find((f) => f.offset === off);
          if (!fr) return;
          state.stripActiveOffset = off;
          if (typeof opts.pause === 'function') opts.pause();
          if (typeof opts.seekTo === 'function') opts.seekTo(fr.timeSec);
          panelEl.querySelectorAll('.aw-cut-frame-card[data-offset]').forEach((el) => {
            el.setAttribute('data-selected', Number(el.getAttribute('data-offset')) === off ? '1' : '0');
          });
        });
      });

      // Smooth horizontal wheel scroll on strip track when overflowing
      const stripTrack = panelEl.querySelector('.aw-cut-strip-track');
      if (stripTrack) {
        stripTrack.addEventListener(
          'wheel',
          (ev) => {
            if (stripTrack.scrollWidth <= stripTrack.clientWidth + 2) return;
            if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
              ev.preventDefault();
              stripTrack.scrollLeft += ev.deltaY;
            }
          },
          { passive: false }
        );
      }
    }

    // ── Keyboard Hook for Video Player Integration ──
    function handleKeyDown(ev) {
      if (state.destroyed || !ev) return false;
      if (isEditableTarget(ev.target)) return false;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;

      const isPrev = ev.key === '[' || ev.code === 'BracketLeft';
      const isNext = ev.key === ']' || ev.code === 'BracketRight';
      if (!isPrev && !isNext) return false;

      if (state.cuts.length > 0) {
        ev.preventDefault?.();
        jumpRelative(isPrev ? -1 : 1);
        return true;
      }
      if (state.panelOpen) {
        ev.preventDefault?.();
        notify('尚未扫描切点，请先点击「开始扫描切点」');
        return true;
      }
      return false;
    }

    syncTriggerBtnUi();

    return {
      destroy() {
        if (state.destroyed) return;
        state.destroyed = true;
        detectReqSeq++;
        stripReqSeq++;
        stopScanTimer();
        stopDlPollTimer();
        if (resizeObserver) {
          try {
            resizeObserver.disconnect();
          } catch {}
          resizeObserver = null;
        }
        if (triggerBtnEl) {
          triggerBtnEl.removeEventListener('click', onTriggerClick);
          triggerBtnEl.removeAttribute('data-active');
          triggerBtnEl.removeAttribute('data-loading');
          triggerBtnEl.removeAttribute('data-cut-count');
          triggerBtnEl.querySelector('.aw-cut-trigger-badge')?.remove();
        }
        removeAllTickLayers();
        panelEl?.remove();
      },
      syncTicks,
      togglePanel,
      triggerDetect,
      jumpRelative,
      loadStripAt,
      getCuts() {
        return state.cuts.map((c) => ({ ...c }));
      },
      handleKeyDown,
      getDebugState() {
        return {
          panelOpen: state.panelOpen,
          status: state.status,
          sensitivity: state.sensitivity,
          cutCount: state.cuts.length,
          activeCutIndex: state.activeCutIndex,
          stripOpen: state.stripOpen,
          stripStatus: state.stripStatus,
          stripCenterTimeSec: state.stripCenterTimeSec,
          stripFrameCount: state.stripFrames.length,
          stripActiveOffset: state.stripActiveOffset,
          hasComposite: Boolean(state.stripCompositePath),
        };
      },
    };
  }

  return {
    attachCutInspector,
  };
});
