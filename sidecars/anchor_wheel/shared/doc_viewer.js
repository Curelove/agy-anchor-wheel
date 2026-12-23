// Shared Native-Aligned Document & Media Viewer UI
// Supports Word (.docx/.doc/.odt/.rtf/.epub/.eml), Spreadsheets & SQLite (.xlsx/.xls/.ods/.sqlite/.csv/.tsv/.jsonl),
// 2D Visual Presentations (.pptx/.ppsx/.potx/.ppt/.odp + optional 1:1 local Office HiRes),
// Jupyter Notebooks (.ipynb), Interactive 3D Meshes (.glb/.stl/.obj), Font Specimens (.ttf/.otf/.woff/.woff2),
// Subtitle Timelines (.srt/.ass/.vtt/.lrc), Archives (.zip/.tar.gz/.7z/.rar), and PDF (.pdf).
(function (root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./nav_shared.js') : root.AnchorWheelNavShared
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelDocViewer = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const VIEWER_ICONS = Object.freeze({
    outline:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>',
    search:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
    paper:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>',
    hires:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
    copy:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    external:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>',
    code:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    wire:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
    reset:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    loop:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
    speed:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>',
    pin:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>',
    up:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>',
    down:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>',
    close:
      '<svg class="aw-icon" style="width:13px;height:13px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    check:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  });

  const COMPOUND_ARCHIVE_RE = /\.(?:tar\.gz|tar\.xz|tar\.bz2|tar\.zst)$/i;
  const VIDEO_MEDIA_EXT_RE =
    /\.(?:mp4|m4v|mov|qt|mkv|webm|avi|flv|f4v|wmv|asf|ts|mts|m2ts|mpg|mpeg|m2v|ogv|3gp|3g2|rmvb|rm|vob|mxf|divx)$/i;
  const AUDIO_MEDIA_EXT_RE =
    /\.(?:mp3|wav|ogg|m4a|flac|aac|opus|wma|aiff|aif)$/i;
  const AUTO_BINARY_EXT_RE =
    /\.(?:docx|docm|dotx|doc|xlsx|xlsm|xltx|xls|pptx|ppsx|potx|ppt|odt|ods|odp|rtf|epub|sqlite|sqlite3|db|zip|tar|tgz|7z|rar|glb|ttf|otf|woff|woff2|pdf|psd|psb|aep|prproj|ai|mogrt|indd)$/i;
  const PREFER_WHEN_RAW_EXT_RE = /\.(?:ipynb|eml|stl|obj|aepx|prtextstyle|sesx)$/i;
  const OPTIONAL_TABLE_EXT_RE = /\.(?:csv|tsv|jsonl|ndjson|srt|ass|ssa|vtt|lrc|cube)$/i;
  const OPTIONAL_MARKDOWN_EXT_RE = /\.(?:md|mdx|markdown)$/i;

  function classifyDocPathClient(filePath) {
    const p = String(filePath || '').trim().replace(/[\\/]+$/, '');
    if (!p) return null;
    if (COMPOUND_ARCHIVE_RE.test(p)) {
      const m = COMPOUND_ARCHIVE_RE.exec(p);
      const badge = m[0].slice(1).toUpperCase();
      return {
        ext: badge.toLowerCase(),
        badge,
        autoRender: true,
        preferWhenRawCode: false,
        optionalTable: false,
        isBinaryDoc: true,
      };
    }
    const dot = p.lastIndexOf('.');
    if (dot === -1) return null;
    const ext = p.slice(dot + 1).toLowerCase();
    if (/^(?:htm|html|xhtml)$/.test(ext)) {
      return { ext, format: 'html', label: 'HTML 网页', badge: 'HTML', autoRender: true,
        preferWhenRawCode: true, optionalTable: false, isBinaryDoc: false, isHtmlDoc: true, pillLabel: '网页预览' };
    }
    if (VIDEO_MEDIA_EXT_RE.test(p)) {
      return {
        ext,
        badge: ext.toUpperCase(),
        isVideo: true,
        isMedia: true,
        autoRender: true,
        preferWhenRawCode: false,
        optionalTable: false,
        isBinaryDoc: true,
      };
    }
    if (AUDIO_MEDIA_EXT_RE.test(p)) {
      return {
        ext,
        badge: ext.toUpperCase(),
        isAudio: true,
        isMedia: true,
        autoRender: true,
        preferWhenRawCode: false,
        optionalTable: false,
        isBinaryDoc: true,
      };
    }
    if (AUTO_BINARY_EXT_RE.test(p)) {
      return {
        ext,
        badge: ext.toUpperCase(),
        autoRender: true,
        preferWhenRawCode: false,
        optionalTable: false,
        isBinaryDoc: ext !== 'rtf',
      };
    }
    if (PREFER_WHEN_RAW_EXT_RE.test(p)) {
      return {
        ext,
        badge: ext.toUpperCase(),
        autoRender: true,
        preferWhenRawCode: true,
        optionalTable: false,
        isBinaryDoc: ext === 'stl',
      };
    }
    if (OPTIONAL_TABLE_EXT_RE.test(p)) {
      const isSubtitle = /^(?:srt|ass|ssa|vtt|lrc)$/.test(ext);
      const isLut = ext === 'cube';
      return {
        ext,
        badge: ext.toUpperCase(),
        autoRender: false,
        preferWhenRawCode: false,
        optionalTable: true,
        optionalMarkdown: false,
        pillLabel: isLut ? 'LUT 预览' : isSubtitle ? '时间轴表' : '表格预览',
        isBinaryDoc: false,
      };
    }
    if (OPTIONAL_MARKDOWN_EXT_RE.test(p)) {
      return {
        ext,
        badge: ext === 'mdx' ? 'MDX' : 'MD',
        autoRender: false,
        preferWhenRawCode: false,
        optionalTable: false,
        optionalMarkdown: true,
        pillLabel: 'MD 插件预览',
        isBinaryDoc: false,
      };
    }
    return null;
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

  function clearFindHighlights(rootEl) {
    if (!rootEl) return;
    const marks = rootEl.querySelectorAll('mark.aw-doc-hit');
    for (const m of marks) {
      const parent = m.parentNode;
      if (!parent) continue;
      parent.replaceChild(rootEl.ownerDocument.createTextNode(m.textContent || ''), m);
      parent.normalize();
    }
  }

  function highlightMatchesInContainer(rootEl, rawQuery) {
    clearFindHighlights(rootEl);
    const q = String(rawQuery || '').trim();
    if (!rootEl || !q) return [];
    const qLower = q.toLowerCase();
    const doc = rootEl.ownerDocument;
    const NodeFilterRef = doc.defaultView?.NodeFilter || globalThis.NodeFilter;
    const walker = doc.createTreeWalker(rootEl, NodeFilterRef ? NodeFilterRef.SHOW_TEXT : 4);
    const textNodes = [];
    let cur;
    while ((cur = walker.nextNode())) {
      if (!cur.nodeValue || !cur.nodeValue.trim()) continue;
      const pEl = cur.parentElement;
      const pTag = pEl?.tagName?.toUpperCase();
      if (
        pTag === 'SCRIPT' ||
        pTag === 'STYLE' ||
        pTag === 'MARK' ||
        pTag === 'SVG' ||
        pTag === 'INPUT' ||
        pTag === 'TEXTAREA' ||
        pTag === 'SELECT' ||
        pEl?.closest?.('svg, .aw-doc-findbar')
      ) {
        continue;
      }
      if (cur.nodeValue.toLowerCase().includes(qLower)) {
        textNodes.push(cur);
      }
    }

    const hitEls = [];
    const maxHits = 300;
    for (const node of textNodes) {
      if (hitEls.length >= maxHits) break;
      const val = node.nodeValue || '';
      const low = val.toLowerCase();
      let from = 0;
      let idx = low.indexOf(qLower, from);
      if (idx === -1) continue;
      const frag = doc.createDocumentFragment();
      while (idx !== -1 && hitEls.length < maxHits) {
        if (idx > from) frag.appendChild(doc.createTextNode(val.slice(from, idx)));
        const mk = doc.createElement('mark');
        mk.className = 'aw-doc-hit';
        mk.textContent = val.slice(idx, idx + q.length);
        frag.appendChild(mk);
        hitEls.push(mk);
        from = idx + q.length;
        idx = low.indexOf(qLower, from);
      }
      if (from < val.length) frag.appendChild(doc.createTextNode(val.slice(from)));
      node.parentNode?.replaceChild(frag, node);
    }
    return hitEls;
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

  // ── Zero-WebGL 60fps Studio Clay 3D Mesh Canvas ────────────────────────────
  function mountInteractive3dCanvas(hostEl, meshData, doc, { isMotionEnabled = null } = {}) {
    if (!hostEl || !meshData?.positions?.length || !meshData?.indices?.length) {
      hostEl.innerHTML = '<p class="aw-doc-empty-msg">三维网格为空。</p>';
      return { destroy() {}, resetView() {}, toggleWireframe() { return false; }, getCameraState: () => ({ yaw: 0.62, pitch: 0.38, zoom: 1.0, resetting: false }) };
    }
    const win = doc.defaultView || window;
    const wrap = mark(doc.createElement('div'));
    wrap.className = 'aw-3d-stage';
    const canvas = doc.createElement('canvas');
    canvas.className = 'aw-3d-canvas';
    const hud = doc.createElement('div');
    hud.className = 'aw-3d-hud';
    const bbox = meshData.bbox || [0, 0, 0];
    hud.textContent = `左键拖拽旋转 · 滚轮缩放 · 尺寸 ${bbox[0]} × ${bbox[1]} × ${bbox[2]}`;
    wrap.append(canvas, hud);
    hostEl.innerHTML = '';
    hostEl.appendChild(wrap);

    const pos = meshData.positions;
    const idx = meshData.indices;
    const vCount = Math.floor(pos.length / 3);
    const tCount = Math.floor(idx.length / 3);
    const projX = new Float32Array(vCount);
    const projY = new Float32Array(vCount);
    const projZ = new Float32Array(vCount);
    const triOrder = new Int32Array(tCount);
    const triDepth = new Float32Array(tCount);

    // Precompute face normals
    const faceNormals = new Float32Array(tCount * 3);
    for (let t = 0; t < tCount; t++) {
      const a = idx[t * 3] * 3;
      const b = idx[t * 3 + 1] * 3;
      const c = idx[t * 3 + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      faceNormals[t * 3] = nx / len;
      faceNormals[t * 3 + 1] = ny / len;
      faceNormals[t * 3 + 2] = nz / len;
    }

    let yaw = 0.62;
    let pitch = 0.38;
    let zoom = 1.0;
    let wireframe = false;
    let rafId = 0;
    let resetRafId = 0;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const cancelResetAnim = () => {
      if (resetRafId) {
        try { (win.cancelAnimationFrame || clearTimeout)(resetRafId); } catch {}
        resetRafId = 0;
      }
    };

    const runResetView = ({ animated = false } = {}) => {
      cancelResetAnim();
      const targetYaw = 0.62;
      const targetPitch = 0.38;
      const targetZoom = 1.0;
      const delta = Math.abs(yaw - targetYaw) + Math.abs(pitch - targetPitch) + Math.abs(zoom - targetZoom);
      if (!animated || delta < 0.002 || typeof win.requestAnimationFrame !== 'function') {
        yaw = targetYaw;
        pitch = targetPitch;
        zoom = targetZoom;
        scheduleDraw();
        return;
      }
      const sYaw = yaw;
      const sPitch = pitch;
      const sZoom = zoom;
      const nowFn = () => (win.performance?.now ? win.performance.now() : Date.now());
      const startMs = nowFn();
      const durMs = 320;
      const tick = () => {
        if (!canvas.isConnected) {
          resetRafId = 0;
          return;
        }
        const p = Math.min(1, Math.max(0, (nowFn() - startMs) / durMs));
        const ease = 1 - Math.pow(1 - p, 3);
        yaw = sYaw + (targetYaw - sYaw) * ease;
        pitch = sPitch + (targetPitch - sPitch) * ease;
        zoom = sZoom + (targetZoom - sZoom) * ease;
        draw();
        if (p < 1) {
          resetRafId = win.requestAnimationFrame(tick);
        } else {
          resetRafId = 0;
          yaw = targetYaw;
          pitch = targetPitch;
          zoom = targetZoom;
          draw();
        }
      };
      resetRafId = win.requestAnimationFrame(tick);
    };

    const scheduleDraw = () => {
      if (rafId) return;
      rafId = (win.requestAnimationFrame || setTimeout)(() => {
        rafId = 0;
        draw();
      }, 16);
    };

    const draw = () => {
      if (!canvas.isConnected) return;
      const rect = wrap.getBoundingClientRect();
      const cssW = Math.max(240, Math.floor(rect.width || 560));
      const cssH = Math.max(240, Math.floor(rect.height || 420));
      const dpr = Math.min(2, win.devicePixelRatio || 1);
      if (canvas.width !== Math.floor(cssW * dpr) || canvas.height !== Math.floor(cssH * dpr)) {
        canvas.width = Math.floor(cssW * dpr);
        canvas.height = Math.floor(cssH * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, cssW, cssH);

      const cs = win.getComputedStyle(wrap);
      const fgSample = cs.color || '#e2e8f0';
      const mRgb = /(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(fgSample);
      const isDarkUi = mRgb ? (Number(mRgb[1]) * 0.299 + Number(mRgb[2]) * 0.587 + Number(mRgb[3]) * 0.114) > 140 : true;

      // Subtle reference ground grid
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const scale = Math.min(cssW, cssH) * 0.36 * zoom;
      const halfW = cssW / 2;
      const halfH = cssH * 0.52;
      const camDist = 4.2;

      const projectPt = (x, y, z) => {
        const rx = x * cy + z * sy;
        const rz1 = -x * sy + z * cy;
        const ry = y * cp - rz1 * sp;
        const rz = y * sp + rz1 * cp;
        const persp = camDist / Math.max(0.6, camDist - rz);
        return { sx: halfW + rx * scale * persp, sy: halfH - ry * scale * persp, rz };
      };

      ctx.strokeStyle = isDarkUi ? 'rgba(148,163,184,0.14)' : 'rgba(71,85,105,0.13)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let g = -1; g <= 1; g += 0.5) {
        const p1 = projectPt(g, -1, -1);
        const p2 = projectPt(g, -1, 1);
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        const q1 = projectPt(-1, -1, g);
        const q2 = projectPt(1, -1, g);
        ctx.moveTo(q1.sx, q1.sy);
        ctx.lineTo(q2.sx, q2.sy);
      }
      ctx.stroke();

      for (let v = 0; v < vCount; v++) {
        const p = projectPt(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
        projX[v] = p.sx;
        projY[v] = p.sy;
        projZ[v] = p.rz;
      }

      for (let t = 0; t < tCount; t++) {
        triOrder[t] = t;
        const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
        triDepth[t] = (projZ[i0] + projZ[i1] + projZ[i2]) / 3;
      }
      // Painter's back-to-front sort
      const sorted = Array.from(triOrder).sort((a, b) => triDepth[a] - triDepth[b]);

      const lx = 0.45, ly = 0.72, lz = 0.53;
      ctx.lineJoin = 'round';
      for (let k = 0; k < sorted.length; k++) {
        const t = sorted[k];
        const i0 = idx[t * 3], i1 = idx[t * 3 + 1], i2 = idx[t * 3 + 2];
        const x0 = projX[i0], y0 = projY[i0];
        const x1 = projX[i1], y1 = projY[i1];
        const x2 = projX[i2], y2 = projY[i2];

        // Rotate normal into view space for studio two-point lighting
        const nx = faceNormals[t * 3], ny = faceNormals[t * 3 + 1], nz = faceNormals[t * 3 + 2];
        const rnx = nx * cy + nz * sy;
        const rnz1 = -nx * sy + nz * cy;
        const rny = ny * cp - rnz1 * sp;
        const rnz = ny * sp + rnz1 * cp;
        const keyDiff = Math.max(0, Math.abs(rnx * lx + rny * ly + rnz * lz));
        const rim = Math.pow(1 - Math.min(1, Math.abs(rnz)), 2) * 0.16;
        const shade = Math.min(1, (isDarkUi ? 0.24 : 0.38) + keyDiff * 0.62 + rim);
        const lum = Math.round(shade * (isDarkUi ? 232 : 215));

        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.closePath();

        if (!wireframe) {
          ctx.fillStyle = isDarkUi ? `rgb(${lum},${lum + 4},${Math.min(255, lum + 10)})` : `rgb(${lum},${lum - 2},${lum - 5})`;
          ctx.fill();
          ctx.strokeStyle = isDarkUi ? `rgb(${lum},${lum + 4},${Math.min(255, lum + 10)})` : `rgb(${lum},${lum - 2},${lum - 5})`;
          ctx.lineWidth = 0.55;
          ctx.stroke();
        } else {
          ctx.strokeStyle = isDarkUi ? 'rgba(148, 197, 255, 0.68)' : 'rgba(37, 99, 235, 0.62)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      cancelResetAnim();
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      yaw += dx * 0.011;
      pitch = Math.max(-1.48, Math.min(1.48, pitch + dy * 0.011));
      scheduleDraw();
    });
    const endDrag = () => { dragging = false; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('dblclick', () => {
      runResetView({ animated: typeof isMotionEnabled === 'function' ? Boolean(isMotionEnabled()) : false });
    });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      cancelResetAnim();
      zoom = Math.max(0.35, Math.min(4.2, zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
      scheduleDraw();
    }, { passive: false });

    let ro = null;
    if (win.ResizeObserver) {
      ro = new win.ResizeObserver(() => scheduleDraw());
      ro.observe(wrap);
    }
    scheduleDraw();

    return {
      resetView(resetOpts) {
        runResetView(resetOpts || {});
      },
      toggleWireframe() {
        wireframe = !wireframe;
        scheduleDraw();
        return wireframe;
      },
      getCameraState() {
        return { yaw, pitch, zoom, resetting: Boolean(resetRafId) };
      },
      destroy() {
        cancelResetAnim();
        if (rafId && win.cancelAnimationFrame) win.cancelAnimationFrame(rafId);
        ro?.disconnect?.();
      },
    };
  }

  // ── Font Specimen Waterfall (`format === 'font'`) ──────────────────────────
  function mountFontSpecimenView(hostEl, fontData, doc) {
    if (!hostEl || !fontData?.dataUrl) {
      hostEl.innerHTML = '<p class="aw-doc-empty-msg">无法预览该字体样张。</p>';
      return { destroy() {} };
    }
    const fontId = `AWFont_${Math.random().toString(36).slice(2, 9)}`;
    const styleEl = doc.createElement('style');
    styleEl.textContent = `@font-face { font-family: "${fontId}"; src: url("${fontData.dataUrl}"); font-display: block; }`;
    (doc.head || hostEl).appendChild(styleEl);

    const defaultSample = '天地玄黄 宇宙洪荒 日月盈昃 · The quick brown fox jumps over 0123456789';
    const sizes = [14, 18, 24, 36, 52];

    hostEl.innerHTML = `
      <div class="aw-font-specimen">
        <div class="aw-font-input-row">
          <input type="text" class="aw-input aw-font-sample-input" value="${esc(defaultSample)}" placeholder="输入任意中英文与数字实时预览字形..." />
        </div>
        <div class="aw-font-waterfall">
          ${sizes
            .map(
              (sz) => `
            <div class="aw-font-row">
              <span class="aw-font-size-tag">${sz}px</span>
              <div class="aw-font-line" style="font-family:'${fontId}',sans-serif;font-size:${sz}px">${esc(defaultSample)}</div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;

    const inputEl = hostEl.querySelector('.aw-font-sample-input');
    inputEl?.addEventListener('input', (e) => {
      const txt = e.currentTarget.value || defaultSample;
      for (const ln of hostEl.querySelectorAll('.aw-font-line')) {
        ln.textContent = txt;
      }
    });

    return {
      destroy() {
        try { styleEl.remove(); } catch {}
      },
    };
  }

  function resolveMediaStudio() {
    if (typeof globalThis !== 'undefined' && globalThis.AnchorWheelMediaStudio) {
      return globalThis.AnchorWheelMediaStudio;
    }
    if (typeof module !== 'undefined' && module.exports) {
      try {
        return require('./media_studio.js');
      } catch {}
    }
    return null;
  }

  function resolveMarkdownRenderer() {
    if (typeof globalThis !== 'undefined' && globalThis.AnchorWheelMarkdown) {
      return globalThis.AnchorWheelMarkdown;
    }
    if (typeof module !== 'undefined' && module.exports) {
      try {
        return require('./markdown_render.js');
      } catch {}
    }
    return null;
  }

  function resolveEntityActions() {
    if (typeof globalThis !== 'undefined' && globalThis.AnchorWheelEntityActions) {
      return globalThis.AnchorWheelEntityActions;
    }
    if (typeof module !== 'undefined' && module.exports) {
      try {
        return require('./entity_actions.js');
      } catch {}
    }
    return null;
  }

  let activeRefDiagCleanup = null;

  function closeActiveRefDiagnosticPopover() {
    if (typeof activeRefDiagCleanup === 'function') {
      const fn = activeRefDiagCleanup;
      activeRefDiagCleanup = null;
      try { fn(); } catch {}
    }
  }

  /**
   * Opens a crisp anchored diagnostic popover explaining WHY a Markdown local reference
   * cannot be directly opened in the sidebar, plus truthful category-specific actions
   * (e.g. matched local files for wildcards, candidate picker for ambiguous names,
   * reveal in explorer, open parent folder, or pre-filled Global File Finder).
   */
  function openRefDiagnosticPopover(doc, anchorEl, refInfo, handlers = {}) {
    closeActiveRefDiagnosticPopover();
    if (!doc || !anchorEl || !refInfo) return null;
    const win = doc.defaultView || window;
    const mountRoot = handlers.portalRoot || doc.body;
    if (!mountRoot) return null;

    const pop = mark(doc.createElement('div'));
    pop.className = 'aw-md-ref-popover';
    pop.setAttribute('data-aw-ref-cat', String(refInfo.category || 'unknown'));

    const themeHost = handlers.themeHost || anchorEl.closest?.('[data-aw-theme]') || doc.documentElement;
    const themeVal = themeHost?.getAttribute?.('data-aw-theme') || '';
    if (themeVal && themeVal !== 'auto') pop.setAttribute('data-aw-theme', themeVal);

    const cat = String(refInfo.category || '');
    const badge = String(refInfo.badge || '无法打开');
    const title = String(refInfo.reasonTitle || '该引用暂无法直接在侧边栏打开');
    const detail = String(refInfo.reasonDetail || '未能定位或预览该本地文件。');
    const rawTarget = String(refInfo.rawTarget || '');
    const resolvedPath = String(refInfo.resolvedPath || '');
    const displayPath = resolvedPath || rawTarget;
    const matchedFiles = Array.isArray(refInfo.matchedFiles) ? refInfo.matchedFiles : [];
    const candidates = Array.isArray(refInfo.candidates) ? refInfo.candidates : [];

    const copyReliable = async (txt) => {
      const str = String(txt || '');
      if (!str) return false;
      try {
        if (win?.navigator?.clipboard?.writeText) {
          await win.navigator.clipboard.writeText(str);
          return true;
        }
      } catch {}
      try {
        const ta = doc.createElement('textarea');
        ta.value = str;
        ta.setAttribute('readonly', 'readonly');
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
        doc.body.appendChild(ta);
        ta.select();
        const ok = doc.execCommand?.('copy') !== false;
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    };

    const listTitle =
      cat === 'wildcard_pattern' && matchedFiles.length
        ? `当前目录已匹配到 ${matchedFiles.length} 个真实文件（点击直接打开）`
        : cat === 'ambiguous_name' && candidates.length
        ? `工作区找到 ${candidates.length} 个同名文件（请选择目标）`
        : '';
    const pickItems = cat === 'wildcard_pattern' ? matchedFiles : cat === 'ambiguous_name' ? candidates : [];

    const pickListHtml = pickItems.length
      ? `<div class="aw-md-ref-pop-section">
          <div class="aw-md-ref-pop-sec-head">${esc(listTitle)}</div>
          <div class="aw-md-ref-pop-list">
            ${pickItems
              .map(
                (it, idx) => `
              <button type="button" class="aw-md-ref-pop-item" data-aw-pick-idx="${idx}" title="${esc(it.path || '')}">
                <span class="aw-md-ref-pop-item-main">${Shared?.pickIconForItem ? Shared.pickIconForItem(it) : ''}<span>${esc(it.name || it.path || '')}</span></span>
                <span class="aw-md-ref-pop-item-sub">${esc(it.isDirectory ? '文件夹' : (it.ext || '').toUpperCase() || '文件')}</span>
              </button>`
              )
              .join('')}
          </div>
        </div>`
      : '';

    const EA = resolveEntityActions();
    const wsRoots = typeof handlers.getWorkspaceRoots === 'function' ? handlers.getWorkspaceRoots() || [] : [];
    const diagEntity = {
      kind: 'unresolved_ref',
      category: cat,
      openable: false,
      rawTarget,
      resolvedPath,
      path: resolvedPath,
      sourcePath: handlers.sourcePath || refInfo.sourcePath || '',
      sourceLine: handlers.sourceLine || refInfo.sourceLine || refInfo.line || null,
      candidates,
      matchedFiles,
      parentDirExists: Boolean(refInfo.parentDirExists),
      parentDirPath: refInfo.parentDirPath || '',
      canOpenExternal: Boolean(refInfo.canOpenExternal),
      canReveal: Boolean(refInfo.canReveal),
      isDirectory: Boolean(refInfo.isDirectory),
      title: rawTarget || resolvedPath,
    };
    const diagQuoteText =
      cat !== 'blocked_sensitive' && cat !== 'blocked_unc_or_device' && EA?.formatEntityForComposer
        ? EA.formatEntityForComposer(diagEntity, wsRoots)
        : '';

    const actions = [];
    if (refInfo.canOpenExternal && resolvedPath && typeof handlers.onOpenExternal === 'function') {
      actions.push(`<button type="button" class="aw-primary-btn aw-md-ref-act" data-aw-ref-act="external">用系统软件打开</button>`);
    }
    if (diagQuoteText && typeof handlers.onQuoteToComposer === 'function') {
      actions.push(`<button type="button" class="aw-ghost-btn aw-md-ref-act aw-md-ref-act-quote" data-aw-ref-act="quote">引用到输入框</button>`);
    }
    if (
      (cat === 'missing_file' || cat === 'wildcard_pattern' || cat === 'broken_symlink') &&
      refInfo.parentDirExists &&
      refInfo.parentDirPath &&
      typeof handlers.onOpenLocalRef === 'function'
    ) {
      actions.push(`<button type="button" class="aw-ghost-btn aw-md-ref-act" data-aw-ref-act="open-parent">打开所在目录</button>`);
    }
    if (refInfo.canReveal && (resolvedPath || refInfo.parentDirPath) && typeof handlers.onRevealPath === 'function') {
      actions.push(`<button type="button" class="aw-ghost-btn aw-md-ref-act" data-aw-ref-act="reveal">在文件夹中定位</button>`);
    }
    if (cat === 'missing_file' && typeof handlers.onSearchFileName === 'function') {
      actions.push(`<button type="button" class="aw-ghost-btn aw-md-ref-act" data-aw-ref-act="search">全局文件检索</button>`);
    }
    if (displayPath && cat !== 'blocked_sensitive') {
      actions.push(`<button type="button" class="aw-ghost-btn aw-md-ref-act" data-aw-ref-act="copy">复制路径</button>`);
    }

    pop.innerHTML = `
      <div class="aw-md-ref-pop-head">
        <span class="aw-md-ref-pop-badge" data-cat="${esc(cat)}">${esc(badge)}</span>
        <span class="aw-md-ref-pop-title">${esc(title)}</span>
        <button type="button" class="aw-tray-btn aw-md-ref-pop-close" title="关闭 (Esc)">${VIEWER_ICONS.close}</button>
      </div>
      <div class="aw-md-ref-pop-detail">${esc(detail)}</div>
      ${
        displayPath && cat !== 'blocked_sensitive'
          ? `<div class="aw-md-ref-pop-path" title="${esc(displayPath)}">${esc(displayPath)}</div>`
          : ''
      }
      ${pickListHtml}
      ${actions.length ? `<div class="aw-md-ref-pop-actions">${actions.join('')}</div>` : ''}
    `;

    pop.addEventListener('click', (e) => e.stopPropagation());
    pop.addEventListener('mousedown', (e) => e.stopPropagation());

    const close = () => {
      try { handlers.previewCtrl?.hide?.(); } catch {}
      win.removeEventListener('keydown', onKeyDown, true);
      doc.removeEventListener('mousedown', onDocDown, true);
      pop.remove();
      if (activeRefDiagCleanup === close) activeRefDiagCleanup = null;
    };
    const onKeyDown = (ev) => {
      if (ev.key === 'Escape') {
        if (EA?.isMenuOpen?.()) return;
        ev.preventDefault();
        ev.stopPropagation();
        close();
      }
    };
    const onDocDown = (ev) => {
      if (ev.target?.closest?.('.aw-ctx-menu')) return;
      if (!pop.contains(ev.target)) {
        close();
      }
    };

    pop.querySelector('.aw-md-ref-pop-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });

    for (const itemBtn of pop.querySelectorAll('[data-aw-pick-idx]')) {
      const idx = Number(itemBtn.getAttribute('data-aw-pick-idx'));
      const item = pickItems[idx];
      if (!item || !item.path) continue;
      itemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        close();
        handlers.onOpenLocalRef?.(
          {
            resolvedPath: item.path,
            isDirectory: Boolean(item.isDirectory),
            label: item.name || item.path,
          },
          { background: Boolean(e.ctrlKey || e.metaKey) }
        );
      });
      itemBtn.addEventListener('contextmenu', (e) => {
        if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) return;
        if (!EA?.openEntityContextMenu) return;
        e.preventDefault();
        e.stopPropagation();
        handlers.previewCtrl?.hide?.();
        const candEntity = {
          kind: item.isDirectory ? 'directory' : 'file',
          path: item.path,
          resolvedPath: item.path,
          title: item.name || item.path,
          isDirectory: Boolean(item.isDirectory),
          openable: true,
        };
        if (typeof handlers.onContextMenuEntity === 'function') {
          handlers.onContextMenuEntity(candEntity, e, itemBtn);
          return;
        }
        EA.openEntityContextMenu({
          doc,
          entity: candEntity,
          x: e.clientX,
          y: e.clientY,
          workspaceRoots: typeof handlers.getWorkspaceRoots === 'function' ? handlers.getWorkspaceRoots() || [] : [],
          theme: themeVal,
          handlers: {
            onQuoteToComposer: handlers.onQuoteToComposer
              ? (qTxt, ent) => {
                  close();
                  return handlers.onQuoteToComposer(qTxt, ent);
                }
              : null,
            onOpenTab: handlers.onOpenLocalRef
              ? (ent) => {
                  close();
                  handlers.onOpenLocalRef(
                    { resolvedPath: ent.path, isDirectory: Boolean(ent.isDirectory), label: ent.title },
                    { background: false }
                  );
                }
              : null,
            onOpenBgTab: handlers.onOpenLocalRef
              ? (ent) => {
                  close();
                  handlers.onOpenLocalRef(
                    { resolvedPath: ent.path, isDirectory: Boolean(ent.isDirectory), label: ent.title },
                    { background: true }
                  );
                }
              : null,
            onReveal: handlers.onRevealPath
              ? (p, rOpts) => {
                  close();
                  return handlers.onRevealPath(p, rOpts);
                }
              : null,
            onOpenParent: handlers.onRevealPath
              ? (p) => {
                  close();
                  return handlers.onRevealPath(p, { isDirectory: true, preferDirectory: true });
                }
              : null,
            onCopyPath: async (p) => {
              const ok = await copyReliable(p);
              if (ok) handlers.onNotify?.('已复制目标路径');
            },
          },
        });
      });
      if (handlers.previewCtrl?.scheduleShow) {
        itemBtn.addEventListener('mouseenter', () => {
          handlers.previewCtrl.scheduleShow(
            { path: item.path, title: item.name || item.path, isDirectory: Boolean(item.isDirectory) },
            itemBtn.getBoundingClientRect(),
            'left'
          );
        });
        itemBtn.addEventListener('mouseleave', () => handlers.previewCtrl.hide?.());
      }
    }

    pop.querySelector('[data-aw-ref-act="external"]')?.addEventListener('click', () => {
      close();
      handlers.onOpenExternal?.(resolvedPath);
    });
    pop.querySelector('[data-aw-ref-act="quote"]')?.addEventListener('click', () => {
      close();
      if (diagQuoteText) handlers.onQuoteToComposer?.(diagQuoteText, diagEntity);
    });
    pop.querySelector('[data-aw-ref-act="open-parent"]')?.addEventListener('click', () => {
      close();
      handlers.onOpenLocalRef?.(
        {
          resolvedPath: refInfo.parentDirPath,
          isDirectory: true,
          label: refInfo.parentDirPath.split(/[\\/]/).filter(Boolean).pop() || refInfo.parentDirPath,
        },
        { background: false }
      );
    });
    pop.querySelector('[data-aw-ref-act="reveal"]')?.addEventListener('click', () => {
      close();
      const targetReveal = refInfo.exists && resolvedPath ? resolvedPath : refInfo.parentDirPath || resolvedPath;
      const preferDir = !refInfo.exists || Boolean(refInfo.isDirectory) || cat === 'wildcard_pattern';
      handlers.onRevealPath?.(targetReveal, { isDirectory: preferDir, preferDirectory: preferDir });
    });
    pop.querySelector('[data-aw-ref-act="search"]')?.addEventListener('click', () => {
      close();
      const base = (rawTarget || resolvedPath).split(/[\\/]/).filter(Boolean).pop() || rawTarget;
      handlers.onSearchFileName?.(base);
    });
    pop.querySelector('[data-aw-ref-act="copy"]')?.addEventListener('click', async () => {
      const ok = await copyReliable(displayPath);
      if (ok) handlers.onNotify?.('已复制目标路径');
      close();
    });

    mountRoot.appendChild(pop);

    // Position smartly relative to anchorEl inside viewport
    const aRect = anchorEl.getBoundingClientRect();
    const pRect = pop.getBoundingClientRect();
    const vw = win.innerWidth || 1200;
    const vh = win.innerHeight || 800;
    const pad = 10;
    let left = aRect.left;
    if (left + pRect.width > vw - pad) left = vw - pRect.width - pad;
    if (left < pad) left = pad;
    let top = aRect.bottom + 8;
    if (top + pRect.height > vh - pad) {
      const aboveTop = aRect.top - pRect.height - 8;
      top = aboveTop >= pad ? aboveTop : Math.max(pad, vh - pRect.height - pad);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;

    activeRefDiagCleanup = close;
    win.addEventListener('keydown', onKeyDown, true);
    setTimeout(() => {
      if (activeRefDiagCleanup === close) {
        doc.addEventListener('mousedown', onDocDown, true);
      }
    }, 0);

    return { close };
  }

  /**
   * Mounts a complete native-aligned document viewer into `mountEl`.
   * Returns `{ destroy(), getScrollEl(), setPaperMode(), getMediaController() }`.
   */
  function mountDocumentViewer(mountEl, docData, opts = {}) {
    if (!mountEl || !docData) return { destroy() {}, getScrollEl: () => null, getMediaController: () => null, setPaperMode() {}, setLimitPreviewWidth() {} };
    const doc = mountEl.ownerDocument || document;
    const win = doc.defaultView || window;
    const format = String(docData.format || '');
    if (format === 'html' || docData.isHtmlDoc === true) {
      const inspector = win.AnchorWheelHtmlInspector || globalThis.AnchorWheelHtmlInspector;
      if (inspector?.mountHtmlInspector) return inspector.mountHtmlInspector(mountEl, docData, opts);
      mountEl.textContent = '网页预览组件尚未就绪，请重新打开。';
      return { destroy() { mountEl.replaceChildren(); }, getScrollEl: () => null, getMediaController: () => null, setPaperMode() {}, setLimitPreviewWidth() {} };
    }
    const isMarkdownDoc = format === 'markdown';
    const isSpreadsheet = format === 'xlsx' || format === 'ods' || format === 'sqlite';
    const isCsvLike = format === 'csv' || format === 'tsv' || format === 'jsonl';
    const isPresentation = format === 'pptx' || format === 'odp' || format === 'ppt';
    const isEpub = format === 'epub';
    const isPdf = format === 'pdf';
    const isModel3d = format === 'model3d';
    const isFont = format === 'font';
    const isVideo = format === 'video';
    const isAudio = format === 'audio';
    const isMedia = isVideo || isAudio;
    const hasSections = Array.isArray(docData.sections) && docData.sections.length > 0;
    const outline = (Array.isArray(docData.outline) ? docData.outline : []).map((it) => ({
      ...it,
      title: it?.title || it?.text || '',
    }));
    const warnings = Array.isArray(docData.warnings) ? docData.warnings : [];
    const supportsPaper = Boolean(docData.supportsPaperMode);
    const supportsHiRes = Boolean(docData.supportsLocalHiRes && typeof opts.onRequestHiRes === 'function');
    const compactChrome = Boolean(opts.compactChrome);

    let paperMode = supportsPaper && Boolean(opts.paperMode);
    let limitPreviewWidth = Boolean(opts.limitPreviewWidth);
    let mediaAlwaysPlugin = Boolean(opts.mediaAlwaysPlugin);
    let hiresActive = false;
    let hiresLoading = false;
    let hiresCache = null;
    let activeSectionIdx = 0;
    let outlineOpen = false;
    let findOpen = false;
    let findHits = [];
    let findIdx = -1;
    let sheetFilterText = '';
    const ownedBlobUrls = [];
    let meshController = null;
    let fontController = null;
    let mediaController = null;

    mountEl.innerHTML = '';

    const shell = mark(doc.createElement('div'));
    shell.className = 'aw-doc-viewer';
    shell.setAttribute('data-aw-doc-format', format);
    if (docData.path) shell.setAttribute('data-aw-doc-path', String(docData.path));
    shell.setAttribute('data-aw-paper', paperMode ? '1' : '0');
    shell.setAttribute('data-aw-limit-width', limitPreviewWidth ? '1' : '0');

    const mdRefSummary = isMarkdownDoc ? docData.refSummary || null : null;
    const mdOpenableCount = mdRefSummary ? (mdRefSummary.openableFiles || 0) + (mdRefSummary.openableDirs || 0) : 0;
    const mdUnopenableCount = mdRefSummary ? Math.max(0, (mdRefSummary.total || 0) - mdOpenableCount) : 0;
    const mdStatsText =
      isMarkdownDoc && mdRefSummary && mdRefSummary.total > 0
        ? `可打开 ${mdOpenableCount}${mdUnopenableCount > 0 ? ` · 不可直开 ${mdUnopenableCount}` : ''}`
        : '';
    const statsLabel = esc(mdStatsText || docData.meta?.statsLabel || '');
    const titleStr = esc(docData.title || '');
    const canOutline = outline.length > 0 && !isSpreadsheet && !isEpub && !isMedia;
    const canCopy = Boolean(docData.plainText || docData.text) && !isModel3d && !isFont && !isPdf && !isMedia;
    const canFind = true;
    const canToggleMediaAlways = isMedia && typeof opts.onToggleMediaAlwaysPlugin === 'function';
    const mdBoardImgCount = (() => {
      if (!isMarkdownDoc || !docData.refMap || typeof docData.refMap !== 'object') return 0;
      const seen = new Set();
      for (const r of Object.values(docData.refMap)) {
        if (r && r.openable && r.badge === '图片' && r.resolvedPath) {
          seen.add(String(r.resolvedPath).toLowerCase());
        }
      }
      return seen.size;
    })();
    const canMdImageBoard = isMarkdownDoc && mdBoardImgCount >= 2 && typeof opts.onOpenImageBoard === 'function';

    // Official Antigravity Chrome: flat hairline bar, zero colored pills, inline sheet tabs when applicable
    const leftMetaHtml = isSpreadsheet && hasSections
      ? `<div class="aw-doc-sheet-tabs" role="tablist">
          ${docData.sections
            .map(
              (sec, idx) =>
                `<button type="button" role="tab" class="aw-doc-sheet-tab" data-aw-sec-idx="${idx}" data-active="${idx === 0 ? '1' : '0'}">${esc(sec.title)}</button>`
            )
            .join('')}
        </div>`
      : isEpub && hasSections
      ? `<div class="aw-doc-epub-nav">
          <button type="button" class="aw-doc-act-btn" data-aw-epub-step="-1">上一章</button>
          <select class="aw-select aw-doc-epub-select">
            ${docData.sections.map((sec, idx) => `<option value="${idx}">${esc(sec.title)}</option>`).join('')}
          </select>
          <button type="button" class="aw-doc-act-btn" data-aw-epub-step="1">下一章</button>
        </div>`
      : compactChrome
      ? `<span class="aw-doc-quiet-meta">${statsLabel || esc(docData.formatLabel || '')}</span>`
      : `<span class="aw-doc-quiet-title" title="${esc(docData.path || titleStr)}">${titleStr}</span>${
          statsLabel ? `<span class="aw-doc-quiet-meta">· ${statsLabel}</span>` : ''
        }`;

    shell.innerHTML = `
      <div class="aw-doc-toolbar">
        <div class="aw-doc-toolbar-left">${leftMetaHtml}</div>
        <div class="aw-doc-toolbar-actions">
          ${
            isSpreadsheet || isCsvLike
              ? `<input type="text" class="aw-input aw-doc-sheet-filter" placeholder="筛选行..." />`
              : ''
          }
          ${canOutline ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="outline" title="展开或收起目录">${VIEWER_ICONS.outline}<span class="aw-doc-btn-txt">${isPresentation ? '页面' : '目录'}</span></button>` : ''}
          ${canMdImageBoard ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="image-board" title="在图片画板中自由排布和对比本文引用的 ${mdBoardImgCount} 张本地图片"><svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></svg><span class="aw-doc-btn-txt">图片画板 (${mdBoardImgCount})</span></button>` : ''}
          ${canFind ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="find" title="页内查找 (Ctrl+F)">${VIEWER_ICONS.search}<span class="aw-doc-btn-txt">查找</span></button>` : ''}
          ${supportsPaper ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="paper" data-active="${paperMode ? '1' : '0'}" title="切换平铺底色或 A4 白纸外观">${VIEWER_ICONS.paper}<span class="aw-doc-btn-txt">纸面</span></button>` : ''}
          ${supportsHiRes ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="hires" data-active="0" title="调用本机演示引擎在后台无窗生成 1:1 幻灯片画面">${VIEWER_ICONS.hires}<span class="aw-doc-btn-txt">本机精绘</span></button>` : ''}
          ${isModel3d ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="wire" data-active="0" title="切换实体光影或网格线框">${VIEWER_ICONS.wire}<span class="aw-doc-btn-txt">线框</span></button><button type="button" class="aw-doc-act-btn" data-aw-doc-act="reset3d" title="重置相机视角">${VIEWER_ICONS.reset}<span class="aw-doc-btn-txt">归位</span></button>` : ''}
          ${canToggleMediaAlways ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="media-always" data-active="${mediaAlwaysPlugin ? '1' : '0'}" title="开启后以后打开音频或视频始终默认进入插件预览">${VIEWER_ICONS.pin}<span class="aw-doc-btn-txt">${mediaAlwaysPlugin ? '已默认插件预览' : '默认插件预览'}</span></button>` : ''}
          ${canCopy ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="copy" title="复制纯文本内容">${VIEWER_ICONS.copy}<span class="aw-doc-btn-txt">复制</span></button>` : ''}
          ${opts.onOpenExternal ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="external" title="使用系统默认应用打开">${VIEWER_ICONS.external}<span class="aw-doc-btn-txt">打开</span></button>` : ''}
          ${opts.onSwitchToRaw ? `<button type="button" class="aw-doc-act-btn" data-aw-doc-act="raw" title="${esc(opts.rawLabel || '切换至官方预览')}">${VIEWER_ICONS.code}<span class="aw-doc-btn-txt">${esc(opts.rawLabel || '官方预览')}</span></button>` : ''}
        </div>
      </div>

      <div class="aw-doc-findbar" hidden>
        <input type="text" class="aw-input aw-doc-find-input" placeholder="在当前文档中查找..." />
        <span class="aw-doc-find-count">0 / 0</span>
        <div class="aw-doc-find-btns">
          <button type="button" class="aw-doc-act-btn" data-aw-find-nav="prev" title="上一处 (Shift+Enter)">${VIEWER_ICONS.up}</button>
          <button type="button" class="aw-doc-act-btn" data-aw-find-nav="next" title="下一处 (Enter)">${VIEWER_ICONS.down}</button>
          <button type="button" class="aw-doc-act-btn" data-aw-find-nav="close" title="关闭查找 (Esc)">${VIEWER_ICONS.close}</button>
        </div>
      </div>

      <div class="aw-doc-workspace">
        ${
          canOutline
            ? `<aside class="aw-doc-outline" hidden>
                <div class="aw-doc-outline-head">
                  <span>${isPresentation ? '幻灯片导航' : '目录'} (${outline.length})</span>
                  <button type="button" class="aw-doc-act-btn" data-aw-outline-close="1">${VIEWER_ICONS.close}</button>
                </div>
                <div class="aw-doc-outline-list">
                  ${outline
                    .map(
                      (item) =>
                        `<button type="button" class="aw-doc-outline-item" data-lvl="${Math.min(4, Math.max(1, Number(item.level || 1)))}" data-aw-jump-id="${esc(item.id)}" title="${esc(item.title)}">${esc(item.title)}</button>`
                    )
                    .join('')}
                </div>
              </aside>`
            : ''
        }
        <div class="aw-doc-scroll" data-aw-scroll-host="1" data-aw-wheel-passthrough="1">
          <article class="aw-doc-canvas" data-aw-wheel-passthrough="1"></article>
          ${
            warnings.length
              ? `<footer class="aw-doc-footnote-hint">${warnings.map((w) => `<div>${esc(w)}</div>`).join('')}</footer>`
              : ''
          }
        </div>
      </div>
    `;

    mountEl.appendChild(shell);

    const scrollEl = shell.querySelector('.aw-doc-scroll');
    const canvasEl = shell.querySelector('.aw-doc-canvas');
    const outlineEl = shell.querySelector('.aw-doc-outline');
    const findBarEl = shell.querySelector('.aw-doc-findbar');
    const findInputEl = shell.querySelector('.aw-doc-find-input');
    const findCountEl = shell.querySelector('.aw-doc-find-count');
    const sheetFilterEl = shell.querySelector('.aw-doc-sheet-filter');
    const epubSelectEl = shell.querySelector('.aw-doc-epub-select');

    let outlineAnimToken = 0;
    let findAnimToken = 0;
    let copyResetTimer = null;

    function isClickMotionActive() {
      try {
        if (win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false;
      } catch {}
      return Boolean(
        shell.closest?.('[data-aw-click-motion="1"]') ||
          doc.documentElement?.getAttribute?.('data-aw-click-motion') === '1' ||
          doc.body?.getAttribute?.('data-aw-click-motion') === '1'
      );
    }

    function triggerShortFx(el, attrName, attrVal = '1', durationMs = 280) {
      if (!el || !isClickMotionActive()) return;
      el.removeAttribute(attrName);
      try { void el.offsetWidth; } catch {}
      el.setAttribute(attrName, attrVal);
      if (el.__awFxTimers && el.__awFxTimers[attrName]) {
        clearTimeout(el.__awFxTimers[attrName]);
      }
      el.__awFxTimers = el.__awFxTimers || {};
      el.__awFxTimers[attrName] = setTimeout(() => {
        try { el.removeAttribute(attrName); } catch {}
      }, durationMs);
    }

    function copyPlainTextReliable(text) {
      const lf = String(text ?? '').replace(/\r\n?/g, '\n');
      const val = /win/i.test(String(win?.navigator?.platform || win?.navigator?.userAgent || ''))
        ? lf.replace(/\n/g, '\r\n')
        : lf;
      if (win?.navigator?.clipboard?.writeText) {
        return win.navigator.clipboard.writeText(val).then(
          () => true,
          () => {
            try {
              const ta = doc.createElement('textarea');
              ta.value = val;
              ta.setAttribute('readonly', 'readonly');
              ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
              doc.body.appendChild(ta);
              ta.select();
              const ok = doc.execCommand?.('copy') !== false;
              ta.remove();
              return ok;
            } catch {
              return false;
            }
          }
        );
      }
      try {
        const ta = doc.createElement('textarea');
        ta.value = val;
        ta.setAttribute('readonly', 'readonly');
        ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
        doc.body.appendChild(ta);
        ta.select();
        const ok = doc.execCommand?.('copy') !== false;
        ta.remove();
        return Promise.resolve(ok);
      } catch {
        return Promise.resolve(false);
      }
    }

    function resolvePdfFrameSrc() {
      if (docData.pdfBase64) {
        const blobUrl = base64ToBlobUrl(doc, docData.pdfBase64, 'application/pdf');
        if (blobUrl) {
          ownedBlobUrls.push(blobUrl);
          return blobUrl;
        }
      }
      return opts.pdfRawUrl || '';
    }

    function renderActiveBody() {
      if (!canvasEl) return;
      meshController?.destroy?.();
      meshController = null;
      fontController?.destroy?.();
      fontController = null;
      mediaController?.destroy?.();
      mediaController = null;

      if (isMedia) {
        canvasEl.className = isAudio
          ? 'aw-doc-canvas aw-doc-canvas-media aw-doc-canvas-audio'
          : 'aw-doc-canvas aw-doc-canvas-media aw-doc-canvas-video';
        const MediaStudio = resolveMediaStudio();
        if (MediaStudio?.mountMediaStudio) {
          mediaController = MediaStudio.mountMediaStudio(canvasEl, docData, doc, opts, ownedBlobUrls);
        } else {
          canvasEl.innerHTML = '<p class="aw-doc-empty-msg">影音预览模块已完成本地更新，请在左侧插件管理面板将「锚点轮盘」关闭再开启一次即可生效。</p>';
        }
        return;
      }

      if (isPdf) {
        const pdfUrl = resolvePdfFrameSrc();
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-pdf';
        canvasEl.innerHTML = pdfUrl
          ? `<iframe class="aw-doc-pdf-frame" src="${esc(pdfUrl)}" title="${titleStr}"></iframe>`
          : '<p class="aw-doc-empty-msg">当前 PDF 体积较大，请点击右上角「打开」在系统阅读器中查看。</p>';
        return;
      }

      if (isModel3d) {
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-3d';
        meshController = mountInteractive3dCanvas(canvasEl, docData.meshData, doc, {
          isMotionEnabled: isClickMotionActive,
        });
        return;
      }

      if (isFont) {
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-article';
        fontController = mountFontSpecimenView(canvasEl, docData.fontData, doc);
        return;
      }

      if (isPresentation && hiresActive && hiresCache) {
        if (hiresCache.mode === 'slides' && Array.isArray(hiresCache.slides)) {
          canvasEl.className = 'aw-doc-canvas aw-doc-canvas-slides';
          const cards = hiresCache.slides
            .map(
              (sl, idx) => `
              <section class="aw-slide-frame-wrap" id="aw-slide-${idx + 1}" data-slide-no="${idx + 1}">
                <div class="aw-slide-meta-line">
                  <span class="aw-slide-idx">${String(idx + 1).padStart(2, '0')} / ${String(hiresCache.slides.length).padStart(2, '0')}</span>
                  <span class="aw-slide-caption">${esc(outline[idx]?.title?.replace(/^\d+\.\s*/, '') || `第 ${idx + 1} 页`)}</span>
                </div>
                <div class="aw-slide-stage aw-slide-stage-img">
                  <img src="${sl.dataUrl}" alt="幻灯片 ${idx + 1}" loading="lazy" />
                </div>
              </section>`
            )
            .join('\n');
          canvasEl.innerHTML = `<div class="aw-slides-deck">${cards}</div>`;
          return;
        }
        if (hiresCache.mode === 'pdf' && hiresCache.pdfBase64) {
          const blobUrl = base64ToBlobUrl(doc, hiresCache.pdfBase64, 'application/pdf');
          if (blobUrl) {
            ownedBlobUrls.push(blobUrl);
            canvasEl.className = 'aw-doc-canvas aw-doc-canvas-pdf';
            canvasEl.innerHTML = `<iframe class="aw-doc-pdf-frame" src="${esc(blobUrl)}" title="${titleStr}"></iframe>`;
            return;
          }
        }
      }

      if (isMarkdownDoc) {
        const MD = resolveMarkdownRenderer();
        const refMap = Object.assign(
          Object.create(null),
          docData.refMap && typeof docData.refMap === 'object' ? docData.refMap : null
        );
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-article aw-doc-canvas-md';
        canvasEl.innerHTML = MD?.renderMarkdown
          ? `<article class="aw-md-doc">${MD.renderMarkdown(docData.text || '', { refMap })}</article>`
          : `<pre>${esc(docData.text || '')}</pre>`;

        const handleMdRefActivate = async (refEl, { background = false } = {}) => {
          const rawKey = refEl.getAttribute('data-aw-ref-key') || refEl.getAttribute('data-aw-link') || '';
          const kind = refEl.getAttribute('data-aw-ref-kind') || 'inline_path';
          if (!rawKey) return;
          let info = refMap[rawKey] || null;
          if (typeof opts.onResolveMdRef === 'function') {
            try {
              const live = await opts.onResolveMdRef({
                sourcePath: docData.path || '',
                rawTarget: rawKey,
                kind,
              });
              if (live && live.ok && live.ref) {
                info = live.ref;
                refMap[rawKey] = info;
                refEl.setAttribute('data-aw-openable', info.openable ? '1' : '0');
                refEl.setAttribute('data-aw-ref-cat', String(info.category || ''));
                refEl.setAttribute('data-dead', info.openable ? '0' : '1');
                if (info.openable) {
                  refEl.classList.remove('aw-md-ref-unopenable');
                  refEl.setAttribute('data-aw-resolved', info.resolvedPath || '');
                  refEl.setAttribute('data-aw-dir', info.isDirectory ? '1' : '0');
                } else {
                  refEl.classList.add('aw-md-ref-unopenable');
                }
              }
            } catch {}
          }
          if (!info) {
            info = {
              rawTarget: rawKey,
              category: 'missing_file',
              openable: false,
              badge: '无法打开',
              reasonTitle: '未能解析该本地引用',
              reasonDetail: `无法定位本地文件「${rawKey}」。`,
            };
          }
          if (info.openable && info.resolvedPath) {
            closeActiveRefDiagnosticPopover();
            opts.previewCtrl?.hide?.();
            opts.onOpenLocalRef?.(info, { background });
            return;
          }
          opts.previewCtrl?.hide?.();
          const refLineNo = Number(refEl.getAttribute('data-aw-ref-line') || 0) || info.line || null;
          openRefDiagnosticPopover(doc, refEl, info, {
            sourcePath: docData.path || '',
            sourceLine: refLineNo,
            getWorkspaceRoots: opts.getWorkspaceRoots,
            onQuoteToComposer: opts.onQuoteToComposer,
            onContextMenuEntity: opts.onContextMenuEntity,
            onOpenLocalRef: opts.onOpenLocalRef,
            onOpenExternal: opts.onOpenExternal,
            onRevealPath: opts.onRevealPath,
            onSearchFileName: opts.onSearchFileName,
            onNotify: opts.onNotify,
            previewCtrl: opts.previewCtrl,
            themeHost: shell.closest?.('[data-aw-theme]') || shell,
            portalRoot: opts.portalRoot || doc.body,
          });
        };

        const openMdRefContextMenu = async (refEl, ev) => {
          const EA = resolveEntityActions();
          const rawKey = refEl.getAttribute('data-aw-ref-key') || refEl.getAttribute('data-aw-link') || '';
          if (!rawKey) return;
          const clientX = ev.clientX;
          const clientY = ev.clientY;
          const evTarget = ev.target;
          const kind = refEl.getAttribute('data-aw-ref-kind') || 'inline_path';
          const refLine = Number(refEl.getAttribute('data-aw-ref-line') || 0) || null;
          let info = refMap[rawKey] || null;
          if ((!info || !info.openable) && typeof opts.onResolveMdRef === 'function') {
            try {
              const live = await opts.onResolveMdRef({
                sourcePath: docData.path || '',
                rawTarget: rawKey,
                kind,
              });
              if (live && live.ok && live.ref) {
                info = live.ref;
                refMap[rawKey] = info;
                refEl.setAttribute('data-aw-openable', info.openable ? '1' : '0');
                refEl.setAttribute('data-aw-ref-cat', String(info.category || ''));
                refEl.setAttribute('data-dead', info.openable ? '0' : '1');
                if (info.openable) {
                  refEl.classList.remove('aw-md-ref-unopenable');
                  refEl.setAttribute('data-aw-resolved', info.resolvedPath || '');
                  refEl.setAttribute('data-aw-dir', info.isDirectory ? '1' : '0');
                } else {
                  refEl.classList.add('aw-md-ref-unopenable');
                }
              }
            } catch {}
          }
          if (!shell.isConnected) return;
          const openable = info ? Boolean(info.openable) : refEl.getAttribute('data-aw-openable') === '1';
          const resolvedPath = info?.resolvedPath || refEl.getAttribute('data-aw-resolved') || '';
          const isDir = info ? Boolean(info.isDirectory) : refEl.getAttribute('data-aw-dir') === '1';
          const cat = info?.category || refEl.getAttribute('data-aw-ref-cat') || (openable ? (isDir ? 'local_dir' : 'local_file_previewable') : 'missing_file');
          const entity = openable
            ? {
                kind: isDir ? 'directory' : 'file',
                category: cat,
                openable: true,
                path: resolvedPath || rawKey,
                resolvedPath: resolvedPath || rawKey,
                rawTarget: rawKey,
                title: info?.label || refEl.textContent?.trim() || rawKey,
                isDirectory: isDir,
                lineStart: info?.lineStart || null,
                canOpenExternal: Boolean(info?.canOpenExternal),
                canReveal: info?.canReveal !== false,
                sourcePath: docData.path || '',
                sourceLine: refLine || info?.line || null,
              }
            : {
                kind: 'unresolved_ref',
                category: cat,
                openable: false,
                path: resolvedPath,
                resolvedPath,
                rawTarget: rawKey,
                title: refEl.textContent?.trim() || rawKey,
                isDirectory: isDir,
                candidates: Array.isArray(info?.candidates) ? info.candidates : [],
                matchedFiles: Array.isArray(info?.matchedFiles) ? info.matchedFiles : [],
                parentDirExists: Boolean(info?.parentDirExists),
                parentDirPath: info?.parentDirPath || '',
                canOpenExternal: Boolean(info?.canOpenExternal),
                canReveal: Boolean(info?.canReveal),
                sourcePath: docData.path || '',
                sourceLine: refLine || info?.line || null,
              };
          opts.previewCtrl?.hide?.();
          if (typeof opts.onContextMenuEntity === 'function') {
            opts.onContextMenuEntity(entity, { clientX, clientY, target: evTarget }, refEl);
            return;
          }
          if (!EA?.openEntityContextMenu) return;
          const themeHost = shell.closest?.('[data-aw-theme]') || shell;
          EA.openEntityContextMenu({
            doc,
            entity,
            x: clientX,
            y: clientY,
            workspaceRoots: typeof opts.getWorkspaceRoots === 'function' ? opts.getWorkspaceRoots() || [] : [],
            activeFilePath: docData.path || '',
            theme: themeHost?.getAttribute?.('data-aw-theme') || '',
            handlers: {
              onQuoteToComposer: opts.onQuoteToComposer,
              onOpenTab: opts.onOpenLocalRef
                ? (ent) =>
                    opts.onOpenLocalRef(
                      { resolvedPath: ent.path, isDirectory: Boolean(ent.isDirectory), label: ent.title, lineStart: ent.lineStart || null },
                      { background: false }
                    )
                : null,
              onOpenBgTab: opts.onOpenLocalRef
                ? (ent) =>
                    opts.onOpenLocalRef(
                      { resolvedPath: ent.path, isDirectory: Boolean(ent.isDirectory), label: ent.title, lineStart: ent.lineStart || null },
                      { background: true }
                    )
                : null,
              onOpenParentTab: opts.onOpenLocalRef
                ? (dirPath) =>
                    opts.onOpenLocalRef(
                      { resolvedPath: dirPath, isDirectory: true, label: dirPath.split(/[\\/]/).filter(Boolean).pop() || dirPath },
                      { background: false }
                    )
                : null,
              onOpenExternal: opts.onOpenExternal,
              onReveal: opts.onRevealPath,
              onOpenParent: opts.onRevealPath
                ? (p) => opts.onRevealPath(p, { isDirectory: true, preferDirectory: true })
                : null,
              onSearchFileName: opts.onSearchFileName,
              onCopyPath: async (p) => {
                const ok = await copyPlainTextReliable(p);
                if (ok) opts.onNotify?.('已复制目标路径');
              },
              onCopyText: async (txt, msg) => {
                const ok = await copyPlainTextReliable(txt);
                if (ok && msg) opts.onNotify?.(msg);
              },
            },
          });
        };

        for (const copyBtn of canvasEl.querySelectorAll('[data-aw-copy-code="1"]')) {
          copyBtn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const pre = copyBtn.closest('.aw-md-codewrap')?.querySelector('pre');
            const txt = pre?.textContent || '';
            if (!txt) return;
            void copyPlainTextReliable(txt).then((ok) => {
              if (!ok || !copyBtn.isConnected) return;
              copyBtn.textContent = '已复制';
              setTimeout(() => {
                if (copyBtn.isConnected) copyBtn.textContent = '复制';
              }, 1300);
            });
          });
        }

        for (const refEl of canvasEl.querySelectorAll('[data-aw-ref-key]')) {
          refEl.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            void handleMdRefActivate(refEl, { background: Boolean(ev.ctrlKey || ev.metaKey) });
          });
          refEl.addEventListener('auxclick', (ev) => {
            if (ev.button !== 1) return;
            ev.preventDefault();
            ev.stopPropagation();
            void handleMdRefActivate(refEl, { background: true });
          });
          refEl.addEventListener('contextmenu', (ev) => {
            if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
            ev.preventDefault();
            ev.stopPropagation();
            void openMdRefContextMenu(refEl, ev);
          });
          refEl.addEventListener('dragstart', (ev) => {
            const resolved = refEl.getAttribute('data-aw-resolved') || '';
            const openable = refEl.getAttribute('data-aw-openable') === '1';
            if (!openable || !resolved) {
              ev.preventDefault();
              return;
            }
            const isDir = refEl.getAttribute('data-aw-dir') === '1';
            opts.onStartDragLocalRef?.({ path: resolved, isDirectory: isDir, title: refEl.textContent?.trim() || '' });
            try {
              ev.dataTransfer?.setData('text/aw-link', resolved);
              ev.dataTransfer?.setData('text/plain', resolved);
            } catch {}
          });
          if (opts.previewCtrl?.scheduleShow) {
            refEl.addEventListener('mouseenter', () => {
              const openable = refEl.getAttribute('data-aw-openable') === '1';
              const resolved = refEl.getAttribute('data-aw-resolved') || '';
              if (!openable || !resolved) return;
              const isDir = refEl.getAttribute('data-aw-dir') === '1';
              opts.previewCtrl.scheduleShow(
                { path: resolved, title: refEl.textContent?.trim() || resolved, isDirectory: isDir },
                refEl.getBoundingClientRect(),
                'left'
              );
            });
            refEl.addEventListener('mouseleave', () => opts.previewCtrl.hide?.());
          }
        }
      } else if (hasSections && (isSpreadsheet || isEpub)) {
        const sec = docData.sections[activeSectionIdx] || docData.sections[0];
        canvasEl.className = isSpreadsheet ? 'aw-doc-canvas aw-doc-canvas-sheet' : 'aw-doc-canvas aw-doc-canvas-article';
        if (isSpreadsheet) {
          canvasEl.setAttribute('data-aw-sheet-name', String(sec?.title || ''));
          canvasEl.removeAttribute('data-aw-section-title');
        } else {
          canvasEl.setAttribute('data-aw-section-title', String(sec?.title || ''));
          canvasEl.removeAttribute('data-aw-sheet-name');
        }
        canvasEl.innerHTML = sec?.html || '<p class="aw-doc-empty-msg">内容为空。</p>';
      } else if (isCsvLike || format === 'zip' || format === 'adobe') {
        canvasEl.removeAttribute('data-aw-sheet-name');
        canvasEl.removeAttribute('data-aw-section-title');
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-sheet';
        canvasEl.innerHTML = docData.bodyHtml || '<p class="aw-doc-empty-msg">内容为空。</p>';
      } else if (isPresentation) {
        canvasEl.removeAttribute('data-aw-sheet-name');
        canvasEl.removeAttribute('data-aw-section-title');
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-slides';
        canvasEl.innerHTML = docData.bodyHtml || '<p class="aw-doc-empty-msg">演示文稿为空。</p>';
      } else {
        canvasEl.removeAttribute('data-aw-sheet-name');
        canvasEl.removeAttribute('data-aw-section-title');
        canvasEl.className = 'aw-doc-canvas aw-doc-canvas-article';
        canvasEl.innerHTML = docData.bodyHtml || '<p class="aw-doc-empty-msg">文档正文为空。</p>';
      }

      // Bind internal anchor links (#aw-doc-note-1 etc.) safely inside the scroll container
      for (const a of canvasEl.querySelectorAll('a[href^="#"]:not([data-aw-ref-key])')) {
        a.addEventListener('click', (ev) => {
          const hash = a.getAttribute('href') || '';
          const id = hash.slice(1);
          const target = id ? canvasEl.querySelector(`[id="${CSS?.escape ? CSS.escape(id) : id}"]`) : null;
          if (target) {
            ev.preventDefault();
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('aw-doc-jump-pulse');
            setTimeout(() => target.classList.remove('aw-doc-jump-pulse'), 1400);
          }
        });
      }

      if (sheetFilterText && (isSpreadsheet || isCsvLike)) {
        applySheetRowFilter(sheetFilterText);
      }
      if (findOpen && findInputEl?.value) {
        runFind(findInputEl.value, false);
      }
    }

    function applySheetRowFilter(query) {
      const q = String(query || '').trim().toLowerCase();
      const rows = canvasEl?.querySelectorAll?.('tbody tr[data-aw-row]');
      if (!rows || !rows.length) return;
      for (const tr of rows) {
        tr.hidden = q ? !(tr.textContent || '').toLowerCase().includes(q) : false;
      }
    }

    function updateFindStatus() {
      if (!findCountEl) return;
      if (!findHits.length) {
        findCountEl.textContent = findInputEl?.value?.trim() ? '无匹配' : '0 / 0';
      } else {
        findCountEl.textContent = `${findIdx + 1} / ${findHits.length}`;
      }
    }

    function focusFindHit(nextIndex) {
      if (!findHits.length) {
        findIdx = -1;
        updateFindStatus();
        return;
      }
      if (findIdx >= 0 && findHits[findIdx]) {
        findHits[findIdx].removeAttribute('data-current');
      }
      findIdx = ((nextIndex % findHits.length) + findHits.length) % findHits.length;
      const curHit = findHits[findIdx];
      for (let anc = curHit.parentElement; anc && anc !== scrollEl; anc = anc.parentElement) {
        if (anc.tagName === 'DETAILS' && !anc.open) anc.open = true;
      }
      curHit.setAttribute('data-current', '1');
      triggerShortFx(curHit, 'data-aw-hit-pulse', '1', 360);
      curHit.scrollIntoView({ behavior: 'smooth', block: 'center' });
      updateFindStatus();
    }

    function runFind(query, jumpFirst = true) {
      findHits = highlightMatchesInContainer(scrollEl || canvasEl, query);
      findIdx = -1;
      if (findHits.length && jumpFirst) {
        focusFindHit(0);
      } else {
        updateFindStatus();
      }
    }

    function openFind(initialQuery = '') {
      toggleFindBar(true);
      const q = String(initialQuery || '').trim();
      if (q && findInputEl) {
        findInputEl.value = q;
        runFind(q, true);
        findInputEl.focus();
        findInputEl.select();
      } else if (findInputEl && findInputEl.value.trim()) {
        runFind(findInputEl.value, false);
        findInputEl.focus();
        findInputEl.select();
      }
    }

    function toggleFindBar(forceState) {
      if (!findBarEl) return;
      findOpen = typeof forceState === 'boolean' ? forceState : !findOpen;
      const myToken = ++findAnimToken;
      shell.querySelector('[data-aw-doc-act="find"]')?.setAttribute('data-active', findOpen ? '1' : '0');
      if (findOpen) {
        findBarEl.removeAttribute('data-aw-bar-out');
        findBarEl.hidden = false;
        if (isClickMotionActive()) {
          findBarEl.removeAttribute('data-aw-bar-in');
          try { void findBarEl.offsetWidth; } catch {}
          findBarEl.setAttribute('data-aw-bar-in', '1');
        }
        findInputEl?.focus();
        findInputEl?.select();
      } else {
        clearFindHighlights(scrollEl || canvasEl);
        findHits = [];
        findIdx = -1;
        updateFindStatus();
        if (isClickMotionActive() && !findBarEl.hidden) {
          findBarEl.removeAttribute('data-aw-bar-in');
          findBarEl.removeAttribute('data-aw-bar-out');
          try { void findBarEl.offsetWidth; } catch {}
          findBarEl.setAttribute('data-aw-bar-out', '1');
          setTimeout(() => {
            if (findAnimToken !== myToken || findOpen) return;
            findBarEl.removeAttribute('data-aw-bar-out');
            findBarEl.hidden = true;
          }, 170);
        } else {
          findBarEl.removeAttribute('data-aw-bar-in');
          findBarEl.removeAttribute('data-aw-bar-out');
          findBarEl.hidden = true;
        }
      }
    }

    function toggleOutline(forceState) {
      if (!outlineEl) return;
      outlineOpen = typeof forceState === 'boolean' ? forceState : !outlineOpen;
      const myToken = ++outlineAnimToken;
      shell.querySelector('[data-aw-doc-act="outline"]')?.setAttribute('data-active', outlineOpen ? '1' : '0');
      if (outlineOpen) {
        outlineEl.removeAttribute('data-aw-slide-out');
        outlineEl.hidden = false;
        if (isClickMotionActive()) {
          outlineEl.removeAttribute('data-aw-slide-in');
          try { void outlineEl.offsetWidth; } catch {}
          outlineEl.setAttribute('data-aw-slide-in', '1');
        }
      } else if (isClickMotionActive() && !outlineEl.hidden) {
        outlineEl.removeAttribute('data-aw-slide-in');
        outlineEl.removeAttribute('data-aw-slide-out');
        try { void outlineEl.offsetWidth; } catch {}
        outlineEl.setAttribute('data-aw-slide-out', '1');
        setTimeout(() => {
          if (outlineAnimToken !== myToken || outlineOpen) return;
          outlineEl.removeAttribute('data-aw-slide-out');
          outlineEl.hidden = true;
        }, 190);
      } else {
        outlineEl.removeAttribute('data-aw-slide-in');
        outlineEl.removeAttribute('data-aw-slide-out');
        outlineEl.hidden = true;
      }
    }

    // Toolbar actions
    shell.querySelector('[data-aw-doc-act="outline"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleOutline();
    });
    shell.querySelector('[data-aw-outline-close]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleOutline(false);
    });
    shell.querySelector('[data-aw-doc-act="find"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleFindBar();
    });
    shell.querySelector('[data-aw-doc-act="image-board"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onOpenImageBoard?.(docData.path, 'markdown');
    });
    shell.querySelector('[data-aw-doc-act="paper"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      paperMode = !paperMode;
      shell.setAttribute('data-aw-paper', paperMode ? '1' : '0');
      const btn = e.currentTarget;
      btn.setAttribute('data-active', paperMode ? '1' : '0');
      triggerShortFx(canvasEl, 'data-aw-paper-fx', paperMode ? 'on' : 'off', 260);
      opts.onTogglePaperMode?.(paperMode);
    });
    shell.querySelector('[data-aw-doc-act="hires"]')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (hiresLoading || !opts.onRequestHiRes) return;
      const btn = e.currentTarget;
      const lbl = btn.querySelector('.aw-doc-btn-txt');
      if (hiresActive) {
        hiresActive = false;
        btn.setAttribute('data-active', '0');
        if (lbl) lbl.textContent = '本机精绘';
        renderActiveBody();
        triggerShortFx(canvasEl, 'data-aw-hires-fade', '1', 260);
        return;
      }
      if (hiresCache) {
        hiresActive = true;
        btn.setAttribute('data-active', '1');
        if (lbl) lbl.textContent = '矢量画布';
        renderActiveBody();
        triggerShortFx(canvasEl, 'data-aw-hires-fade', '1', 260);
        return;
      }
      hiresLoading = true;
      btn.disabled = true;
      if (lbl) lbl.textContent = '渲染中...';
      try {
        const res = await opts.onRequestHiRes(docData.path);
        if (res && res.ok) {
          hiresCache = res;
          hiresActive = true;
          btn.setAttribute('data-active', '1');
          if (lbl) lbl.textContent = '矢量画布';
          renderActiveBody();
          triggerShortFx(canvasEl, 'data-aw-hires-fade', '1', 260);
        } else {
          if (lbl) lbl.textContent = '本机精绘';
          opts.onNotify?.(res?.error || '本机未检测到可用演示引擎');
        }
      } finally {
        hiresLoading = false;
        btn.disabled = false;
      }
    });
    shell.querySelector('[data-aw-doc-act="wire"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!meshController) return;
      const nextWire = meshController.toggleWireframe();
      e.currentTarget.setAttribute('data-active', nextWire ? '1' : '0');
      triggerShortFx(e.currentTarget, 'data-aw-wire-fx', '1', 260);
      triggerShortFx(canvasEl?.querySelector?.('.aw-3d-stage'), 'data-aw-wire-fx', '1', 280);
    });
    shell.querySelector('[data-aw-doc-act="reset3d"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      triggerShortFx(e.currentTarget, 'data-aw-spin-fx', '1', 340);
      meshController?.resetView?.({ animated: isClickMotionActive() });
    });
    shell.querySelector('[data-aw-doc-act="media-always"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      mediaAlwaysPlugin = !mediaAlwaysPlugin;
      const btn = e.currentTarget;
      btn.setAttribute('data-active', mediaAlwaysPlugin ? '1' : '0');
      triggerShortFx(btn, 'data-aw-pin-fx', mediaAlwaysPlugin ? 'on' : 'off', 260);
      const lbl = btn.querySelector('.aw-doc-btn-txt');
      if (lbl) lbl.textContent = mediaAlwaysPlugin ? '已默认插件预览' : '默认插件预览';
      opts.onToggleMediaAlwaysPlugin?.(mediaAlwaysPlugin);
    });
    shell.querySelector('[data-aw-doc-act="copy"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      const text = docData.plainText || docData.text || '';
      if (!text) return;
      void copyPlainTextReliable(text).then((ok) => {
        if (!ok || !btn.isConnected) return;
        clearTimeout(copyResetTimer);
        if (!btn.dataset.awOrigHtml) btn.dataset.awOrigHtml = btn.innerHTML;
        btn.innerHTML = `${VIEWER_ICONS.check}<span class="aw-doc-btn-txt">已复制</span>`;
        triggerShortFx(btn, 'data-aw-checked-fx', '1', 360);
        copyResetTimer = setTimeout(() => {
          copyResetTimer = null;
          if (!btn.isConnected) return;
          if (btn.dataset.awOrigHtml) btn.innerHTML = btn.dataset.awOrigHtml;
        }, 1400);
      });
    });
    shell.querySelector('[data-aw-doc-act="external"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onOpenExternal?.(docData.path);
    });
    shell.querySelector('[data-aw-doc-act="raw"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onSwitchToRaw?.();
    });

    // Outline item jump
    for (const itemBtn of shell.querySelectorAll('[data-aw-jump-id]')) {
      itemBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = itemBtn.getAttribute('data-aw-jump-id');
        const target = id ? canvasEl.querySelector(`[id="${CSS?.escape ? CSS.escape(id) : id}"]`) : null;
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          target.classList.add('aw-doc-jump-pulse');
          setTimeout(() => target.classList.remove('aw-doc-jump-pulse'), 1400);
          if ((mountEl.clientWidth || 600) < 620) toggleOutline(false);
        }
      });
    }

    // Spreadsheet / SQLite tabs & filter
    for (const tabBtn of shell.querySelectorAll('[data-aw-sec-idx]')) {
      tabBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextIdx = Number(tabBtn.getAttribute('data-aw-sec-idx'));
        if (!Number.isFinite(nextIdx) || nextIdx === activeSectionIdx) return;
        activeSectionIdx = nextIdx;
        for (const t2 of shell.querySelectorAll('[data-aw-sec-idx]')) {
          t2.setAttribute('data-active', Number(t2.getAttribute('data-aw-sec-idx')) === activeSectionIdx ? '1' : '0');
        }
        renderActiveBody();
        triggerShortFx(canvasEl, 'data-aw-sheet-in', '1', 240);
        if (scrollEl) scrollEl.scrollTop = 0;
      });
    }

    sheetFilterEl?.addEventListener('input', (e) => {
      sheetFilterText = e.currentTarget.value || '';
      applySheetRowFilter(sheetFilterText);
    });

    // EPUB chapter navigation
    const epubCustomSelect =
      epubSelectEl && globalThis.AnchorWheelSettingsModal?.enhanceSelect
        ? globalThis.AnchorWheelSettingsModal.enhanceSelect(epubSelectEl, {
            themeHost: shell.closest?.('[data-aw-theme]') || shell,
            portalRoot: doc.body,
          })
        : null;
    const updateEpubControls = () => {
      if (!isEpub || !hasSections) return;
      if (epubSelectEl) {
        epubSelectEl.value = String(activeSectionIdx);
        epubCustomSelect?.refresh?.();
      }
      const prevBtn = shell.querySelector('[data-aw-epub-step="-1"]');
      const nextBtn = shell.querySelector('[data-aw-epub-step="1"]');
      if (prevBtn) prevBtn.disabled = activeSectionIdx <= 0;
      if (nextBtn) nextBtn.disabled = activeSectionIdx >= docData.sections.length - 1;
    };
    for (const stepBtn of shell.querySelectorAll('[data-aw-epub-step]')) {
      stepBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const delta = Number(stepBtn.getAttribute('data-aw-epub-step') || 0);
        const nextIdx = Math.max(0, Math.min(docData.sections.length - 1, activeSectionIdx + delta));
        if (nextIdx !== activeSectionIdx) {
          activeSectionIdx = nextIdx;
          updateEpubControls();
          renderActiveBody();
          triggerShortFx(canvasEl, 'data-aw-page-turn', delta > 0 ? 'next' : 'prev', 260);
          if (scrollEl) scrollEl.scrollTop = 0;
        }
      });
    }
    epubSelectEl?.addEventListener('change', (e) => {
      const nextIdx = Number(e.currentTarget.value);
      if (Number.isFinite(nextIdx) && nextIdx !== activeSectionIdx) {
        const dir = nextIdx > activeSectionIdx ? 'next' : 'prev';
        activeSectionIdx = nextIdx;
        updateEpubControls();
        renderActiveBody();
        triggerShortFx(canvasEl, 'data-aw-page-turn', dir, 260);
        if (scrollEl) scrollEl.scrollTop = 0;
      }
    });

    // Find bar interactions
    let findTimer = null;
    findInputEl?.addEventListener('input', (e) => {
      const val = e.currentTarget.value || '';
      clearTimeout(findTimer);
      findTimer = setTimeout(() => runFind(val, true), 110);
    });
    findInputEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        focusFindHit(findIdx + (e.shiftKey ? -1 : 1));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        toggleFindBar(false);
      }
    });
    shell.querySelector('[data-aw-find-nav="prev"]')?.addEventListener('click', (e) => {
      triggerShortFx(e.currentTarget, 'data-aw-v-nudge', 'up', 220);
      focusFindHit(findIdx - 1);
    });
    shell.querySelector('[data-aw-find-nav="next"]')?.addEventListener('click', (e) => {
      triggerShortFx(e.currentTarget, 'data-aw-v-nudge', 'down', 220);
      focusFindHit(findIdx + 1);
    });
    shell.querySelector('[data-aw-find-nav="close"]')?.addEventListener('click', () => toggleFindBar(false));

    // Cross-format coordinate right-click menu (slides, sheet rows, subtitle cues, archive entries, DOCX/EPUB headings)
    canvasEl?.addEventListener('contextmenu', (ev) => {
      if (ev.shiftKey && !ev.altKey && !ev.ctrlKey && !ev.metaKey) return;
      if (ev.defaultPrevented) return;
      const target = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target?.parentElement;
      if (!target) return;
      if (target.closest?.('[data-aw-ref-key], button, a[href], input, select, textarea, .aw-media-stage, .aw-3d-stage')) {
        return;
      }
      // If user has an active text selection inside the document, yield to selection context menu (which also carries coordinates)
      try {
        const sel = win?.getSelection?.();
        if (sel && !sel.isCollapsed && String(sel.toString() || '').trim() && canvasEl.contains(sel.anchorNode)) {
          return;
        }
      } catch {}
      const EA = resolveEntityActions();
      if (!EA?.extractDocCoordinateFromNode) return;
      const coord = EA.extractDocCoordinateFromNode(target, {
        filePath: docData.path || '',
        format,
        sheetName: canvasEl.getAttribute('data-aw-sheet-name') || '',
        sectionTitle: canvasEl.getAttribute('data-aw-section-title') || '',
        forSelection: false,
      });
      if (!coord) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof opts.onContextMenuEntity === 'function') {
        opts.onContextMenuEntity(coord, ev, target);
        return;
      }
      if (!EA.openEntityContextMenu) return;
      const themeHost = shell.closest?.('[data-aw-theme]') || shell;
      EA.openEntityContextMenu({
        doc,
        entity: coord,
        x: ev.clientX,
        y: ev.clientY,
        workspaceRoots: typeof opts.getWorkspaceRoots === 'function' ? opts.getWorkspaceRoots() || [] : [],
        activeFilePath: docData.path || '',
        theme: themeHost?.getAttribute?.('data-aw-theme') || '',
        handlers: {
          onQuoteToComposer: opts.onQuoteToComposer,
          onReveal: opts.onRevealPath,
          onCopyPath: async (p) => {
            const ok = await copyPlainTextReliable(p);
            if (ok) opts.onNotify?.('已复制文件路径');
          },
          onCopyText: async (txt, msg) => {
            const ok = await copyPlainTextReliable(txt);
            if (ok && msg) opts.onNotify?.(msg);
          },
        },
      });
    });

    renderActiveBody();
    updateEpubControls();

    return {
      getScrollEl: () => scrollEl,
      getMediaController: () => mediaController,
      getMeshController: () => meshController,
      openFind,
      closeFind: () => toggleFindBar(false),
      isFindOpen: () => Boolean(findOpen),
      setPaperMode: (next) => {
        if (!supportsPaper) return;
        paperMode = Boolean(next);
        shell.setAttribute('data-aw-paper', paperMode ? '1' : '0');
        const btn = shell.querySelector('[data-aw-doc-act="paper"]');
        if (btn) btn.setAttribute('data-active', paperMode ? '1' : '0');
      },
      setLimitPreviewWidth: (next) => {
        limitPreviewWidth = Boolean(next);
        shell.setAttribute('data-aw-limit-width', limitPreviewWidth ? '1' : '0');
      },
      destroy() {
        closeActiveRefDiagnosticPopover();
        opts.previewCtrl?.hide?.();
        clearTimeout(findTimer);
        clearTimeout(copyResetTimer);
        epubCustomSelect?.destroy?.();
        meshController?.destroy?.();
        fontController?.destroy?.();
        mediaController?.destroy?.();
        for (const u of ownedBlobUrls) {
          try { win?.URL?.revokeObjectURL?.(u); } catch {}
        }
        ownedBlobUrls.length = 0;
        shell.remove();
      },
    };
  }

  function createOverlayFindController({ document: doc = globalThis.document, getHostEl, getSearchRoot } = {}) {
    let barEl = null;
    let inputEl = null;
    let countEl = null;
    let hits = [];
    let idx = -1;
    let timer = null;
    let openState = false;

    const updateCount = () => {
      if (!countEl) return;
      if (!hits.length) countEl.textContent = inputEl?.value?.trim() ? '无匹配' : '0 / 0';
      else countEl.textContent = `${idx + 1} / ${hits.length}`;
    };

    const focusHit = (nextIdx) => {
      if (!hits.length) {
        idx = -1;
        updateCount();
        return;
      }
      if (idx >= 0 && hits[idx]) hits[idx].removeAttribute('data-current');
      idx = ((nextIdx % hits.length) + hits.length) % hits.length;
      const cur = hits[idx];
      const root = getSearchRoot?.();
      for (let anc = cur.parentElement; anc && anc !== root; anc = anc.parentElement) {
        if (anc.tagName === 'DETAILS' && !anc.open) anc.open = true;
      }
      cur.setAttribute('data-current', '1');
      cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
      updateCount();
    };

    const run = (q, jumpFirst = true) => {
      const root = getSearchRoot?.();
      hits = root ? highlightMatchesInContainer(root, q) : [];
      idx = -1;
      if (hits.length && jumpFirst) focusHit(0);
      else updateCount();
    };

    const close = () => {
      clearTimeout(timer);
      timer = null;
      openState = false;
      const root = getSearchRoot?.();
      if (root) clearFindHighlights(root);
      hits = [];
      idx = -1;
      if (barEl) {
        barEl.hidden = true;
      }
      updateCount();
    };

    const ensureBar = () => {
      const host = getHostEl?.();
      if (!host) return null;
      if (barEl && barEl.isConnected && barEl.parentElement === host) return barEl;
      if (barEl) {
        try { barEl.remove(); } catch {}
      }
      barEl = mark(doc.createElement('div'));
      barEl.className = 'aw-doc-findbar aw-overlay-findbar';
      barEl.hidden = true;
      barEl.innerHTML = `
        <input type="text" class="aw-input aw-doc-find-input" placeholder="在当前页中查找..." />
        <span class="aw-doc-find-count">0 / 0</span>
        <div class="aw-doc-find-btns">
          <button type="button" class="aw-doc-act-btn" data-aw-find-nav="prev" title="上一处 (Shift+Enter)">${VIEWER_ICONS.up}</button>
          <button type="button" class="aw-doc-act-btn" data-aw-find-nav="next" title="下一处 (Enter)">${VIEWER_ICONS.down}</button>
          <button type="button" class="aw-doc-act-btn" data-aw-find-nav="close" title="关闭查找 (Esc)">${VIEWER_ICONS.close}</button>
        </div>
      `;
      inputEl = barEl.querySelector('.aw-doc-find-input');
      countEl = barEl.querySelector('.aw-doc-find-count');
      inputEl?.addEventListener('input', (e) => {
        const val = e.currentTarget.value || '';
        clearTimeout(timer);
        timer = setTimeout(() => run(val, true), 110);
      });
      inputEl?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          focusHit(idx + (e.shiftKey ? -1 : 1));
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close();
        }
      });
      barEl.querySelector('[data-aw-find-nav="prev"]')?.addEventListener('click', () => focusHit(idx - 1));
      barEl.querySelector('[data-aw-find-nav="next"]')?.addEventListener('click', () => focusHit(idx + 1));
      barEl.querySelector('[data-aw-find-nav="close"]')?.addEventListener('click', close);
      host.prepend(barEl);
      return barEl;
    };

    const open = (initialQuery = '') => {
      const b = ensureBar();
      if (!b) return false;
      openState = true;
      b.hidden = false;
      const q = String(initialQuery || '').trim();
      if (q && inputEl) {
        inputEl.value = q;
        run(q, true);
      } else if (inputEl && inputEl.value.trim()) {
        run(inputEl.value, false);
      }
      inputEl?.focus();
      inputEl?.select();
      return true;
    };

    return {
      open,
      close,
      isOpen: () => Boolean(openState && barEl && !barEl.hidden),
      destroy() {
        close();
        try { barEl?.remove(); } catch {}
        barEl = null;
        inputEl = null;
        countEl = null;
      },
    };
  }

  return {
    classifyDocPathClient,
    mountDocumentViewer,
    createOverlayFindController,
    openRefDiagnosticPopover,
    closeActiveRefDiagnosticPopover,
    VIEWER_ICONS,
  };
});
