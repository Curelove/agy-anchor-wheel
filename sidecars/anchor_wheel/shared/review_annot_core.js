// Shared Review Annotation Core for AnchorWheel Image Board & Video Review Composites
// Pure ES/Canvas utility module · Zero external dependencies · UMD (Node CommonJS + Global)
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelReviewAnnotCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const ANNOT_COLORS = Object.freeze(['#FF4D3D', '#2AD6C6', '#FFB800', '#52E085']);
  const MAX_PNG_BYTES = 2.5 * 1024 * 1024;
  const NINE_GRID_LABELS = Object.freeze([
    Object.freeze(['左上', '中上', '右上']),
    Object.freeze(['左中', '正中', '右中']),
    Object.freeze(['左下', '中下', '右下']),
  ]);

  function clamp01(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1, n));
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

  function parseHexRgb(hex, fallback = [255, 77, 61]) {
    const raw = String(hex || '').trim();
    const m3 = /^#([0-9a-f]{3})$/i.exec(raw);
    if (m3) {
      const s = m3[1];
      return [
        parseInt(s[0] + s[0], 16),
        parseInt(s[1] + s[1], 16),
        parseInt(s[2] + s[2], 16),
      ];
    }
    const m6 = /^#([0-9a-f]{6})$/i.exec(raw);
    if (m6) {
      const s = m6[1];
      return [
        parseInt(s.slice(0, 2), 16),
        parseInt(s.slice(2, 4), 16),
        parseInt(s.slice(4, 6), 16),
      ];
    }
    return fallback;
  }

  function hexToRgba(hex, alpha = 0.14) {
    const [r, g, b] = parseHexRgb(hex);
    const a = Math.max(0, Math.min(1, Number(alpha)));
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  function estimateDataUrlBytes(dataUrl) {
    const s = String(dataUrl || '');
    const comma = s.indexOf(',');
    if (comma === -1) return s.length;
    const b64 = s.slice(comma + 1);
    let pad = 0;
    if (b64.endsWith('==')) pad = 2;
    else if (b64.endsWith('=')) pad = 1;
    return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
  }

  function encodeCanvasSmart(canvas, jpegQuality = 0.88) {
    if (!canvas || typeof canvas.toDataURL !== 'function') return '';
    let dataUrl = canvas.toDataURL('image/png');
    if (estimateDataUrlBytes(dataUrl) > MAX_PNG_BYTES) {
      dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    }
    return dataUrl;
  }

  function getShapeNormalizedBounds(shape) {
    if (!shape || typeof shape !== 'object') {
      return { x1: 0, y1: 0, x2: 0, y2: 0, cx: 0.5, cy: 0.5 };
    }
    if (shape.type === 'rect' || shape.type === 'ellipse' || shape.type === 'arrow') {
      const rx1 = clamp01(shape.x1);
      const ry1 = clamp01(shape.y1);
      const rx2 = clamp01(shape.x2);
      const ry2 = clamp01(shape.y2);
      const x1 = Math.min(rx1, rx2);
      const y1 = Math.min(ry1, ry2);
      const x2 = Math.max(rx1, rx2);
      const y2 = Math.max(ry1, ry2);
      const cx = shape.type === 'arrow' ? rx2 : (x1 + x2) / 2;
      const cy = shape.type === 'arrow' ? ry2 : (y1 + y2) / 2;
      return { x1, y1, x2, y2, cx, cy };
    }
    const pts = Array.isArray(shape.points) ? shape.points : [];
    if (!pts.length) return { x1: 0, y1: 0, x2: 0, y2: 0, cx: 0.5, cy: 0.5 };
    let x1 = 1;
    let y1 = 1;
    let x2 = 0;
    let y2 = 0;
    for (const p of pts) {
      const px = clamp01(p?.x);
      const py = clamp01(p?.y);
      if (px < x1) x1 = px;
      if (py < y1) y1 = py;
      if (px > x2) x2 = px;
      if (py > y2) y2 = py;
    }
    return { x1, y1, x2, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
  }

  function computeRegionNineGridLabel(cx, cy) {
    const x = clamp01(cx);
    const y = clamp01(cy);
    const col = x < 1 / 3 ? 0 : x > 2 / 3 ? 2 : 1;
    const row = y < 1 / 3 ? 0 : y > 2 / 3 ? 2 : 1;
    return NINE_GRID_LABELS[row][col];
  }

  function formatBoundsPctText(shape) {
    const b = getShapeNormalizedBounds(shape);
    const x1 = Math.round(b.x1 * 100);
    const x2 = Math.round(b.x2 * 100);
    const y1 = Math.round(b.y1 * 100);
    const y2 = Math.round(b.y2 * 100);
    return `x=${x1}%..${x2}%, y=${y1}%..${y2}%`;
  }

  function shapeTypeChineseName(type) {
    if (type === 'ellipse') return '椭圆框';
    if (type === 'lasso' || type === 'lasso_curve') return '圈画';
    if (type === 'arrow') return '箭头';
    return '矩形框';
  }

  function computeShapeBadgePx(shape, rect, labelText, strokeScale = 1) {
    const b = getShapeNormalizedBounds(shape);
    const minDim = Math.min(rect.width, rect.height);
    const badgeH = Math.max(19, Math.min(28, minDim * 0.052)) * strokeScale;
    const charW = badgeH * 0.5;
    const badgeW = Math.max(badgeH * 1.48, String(labelText || '').length * charW + badgeH * 0.64);
    const ax = rect.left + (shape.type === 'arrow' ? clamp01(shape.x1) : b.x1) * rect.width;
    const ay = rect.top + (shape.type === 'arrow' ? clamp01(shape.y1) : b.y1) * rect.height;
    const cx = Math.max(
      rect.left + badgeW / 2 + 3,
      Math.min(rect.left + rect.width - badgeW / 2 - 3, ax + badgeW * 0.18)
    );
    const cy = Math.max(
      rect.top + badgeH / 2 + 3,
      Math.min(rect.top + rect.height - badgeH / 2 - 3, ay - badgeH * 0.32)
    );
    return { cx, cy, w: badgeW, h: badgeH };
  }

  function computeRenderedImageRect(imgEl, containerEl) {
    if (!imgEl || !containerEl) return { left: 0, top: 0, width: 0, height: 0 };
    const ir = imgEl.getBoundingClientRect();
    const cr = containerEl.getBoundingClientRect();
    if (!ir.width || !ir.height) {
      return { left: 0, top: 0, width: cr.width || 0, height: cr.height || 0 };
    }
    const nw = Number(imgEl.naturalWidth || 0);
    const nh = Number(imgEl.naturalHeight || 0);
    if (!nw || !nh) {
      return {
        left: ir.left - cr.left,
        top: ir.top - cr.top,
        width: ir.width,
        height: ir.height,
      };
    }
    const boxRatio = ir.width / ir.height;
    const imgRatio = nw / nh;
    let drawW = ir.width;
    let drawH = ir.height;
    if (boxRatio > imgRatio) {
      drawH = ir.height;
      drawW = drawH * imgRatio;
    } else {
      drawW = ir.width;
      drawH = drawW / imgRatio;
    }
    return {
      left: ir.left - cr.left + (ir.width - drawW) / 2,
      top: ir.top - cr.top + (ir.height - drawH) / 2,
      width: drawW,
      height: drawH,
    };
  }

  function normalizeDrawEntries(entries, defaultSeq = 1) {
    if (!Array.isArray(entries)) return [];
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const item = entries[i];
      if (!item) continue;
      if (item.shape && typeof item.shape === 'object') {
        out.push({
          shape: item.shape,
          badgeLabel: item.badgeLabel || `[${defaultSeq}-${indexToLetters(out.length)}]`,
        });
      } else if (typeof item === 'object' && item.type) {
        out.push({
          shape: item,
          badgeLabel: item.badgeLabel || `[${defaultSeq}-${indexToLetters(out.length)}]`,
        });
      }
    }
    return out;
  }

  function traceRoundedRect(ctx, x, y, w, h, rad) {
    const r = Math.max(0, Math.min(rad, w / 2, h / 2));
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawShapesOnCanvas(
    ctx,
    entries,
    rect,
    { strokeScale = 1, activeDraft = null, selectedShapeId = '' } = {}
  ) {
    if (!ctx || !rect || rect.width <= 1 || rect.height <= 1) return;
    const normalized = normalizeDrawEntries(entries);
    const all = activeDraft
      ? [...normalized, { shape: { ...activeDraft, __draft: true }, badgeLabel: '' }]
      : normalized;

    const scale = Math.max(0.5, Number(strokeScale) || 1);
    const baseLineW = Math.max(2.2, Math.min(5.2, Math.min(rect.width, rect.height) * 0.0056)) * scale;
    const toPx = (nx, ny) => ({
      x: rect.left + clamp01(nx) * rect.width,
      y: rect.top + clamp01(ny) * rect.height,
    });

    for (let idx = 0; idx < all.length; idx++) {
      const entry = all[idx];
      const sh = entry.shape;
      if (!sh) continue;
      const color = sh.color || ANNOT_COLORS[0];
      const isSelected = Boolean(!sh.__draft && selectedShapeId && sh.id && sh.id === selectedShapeId);

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (sh.type === 'rect') {
        const p1 = toPx(Math.min(sh.x1, sh.x2), Math.min(sh.y1, sh.y2));
        const p2 = toPx(Math.max(sh.x1, sh.x2), Math.max(sh.y1, sh.y2));
        const w = Math.max(2, p2.x - p1.x);
        const h = Math.max(2, p2.y - p1.y);
        const rad = Math.min(10 * scale, w * 0.2, h * 0.2);

        traceRoundedRect(ctx, p1.x, p1.y, w, h, rad);
        ctx.fillStyle = hexToRgba(color, sh.__draft ? 0.09 : 0.13);
        ctx.fill();

        traceRoundedRect(ctx, p1.x, p1.y, w, h, rad);
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.88)';
        ctx.lineWidth = baseLineW + 3.2 * scale;
        ctx.stroke();

        traceRoundedRect(ctx, p1.x, p1.y, w, h, rad);
        ctx.strokeStyle = color;
        ctx.lineWidth = baseLineW;
        ctx.stroke();
      } else if (sh.type === 'ellipse') {
        const p1 = toPx(Math.min(sh.x1, sh.x2), Math.min(sh.y1, sh.y2));
        const p2 = toPx(Math.max(sh.x1, sh.x2), Math.max(sh.y1, sh.y2));
        const cx = (p1.x + p2.x) / 2;
        const cy = (p1.y + p2.y) / 2;
        const rx = Math.max(2, (p2.x - p1.x) / 2);
        const ry = Math.max(2, (p2.y - p1.y) / 2);

        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(color, sh.__draft ? 0.09 : 0.13);
        ctx.fill();

        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.88)';
        ctx.lineWidth = baseLineW + 3.2 * scale;
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = baseLineW;
        ctx.stroke();
      } else if (sh.type === 'arrow') {
        const p1 = toPx(sh.x1, sh.y1);
        const p2 = toPx(sh.x2, sh.y2);
        const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const headLen = Math.max(12 * scale, baseLineW * 4.2);
        const wing1 = {
          x: p2.x - headLen * Math.cos(ang - 0.44),
          y: p2.y - headLen * Math.sin(ang - 0.44),
        };
        const wing2 = {
          x: p2.x - headLen * Math.cos(ang + 0.44),
          y: p2.y - headLen * Math.sin(ang + 0.44),
        };
        const shaftEnd = {
          x: p2.x - headLen * 0.64 * Math.cos(ang),
          y: p2.y - headLen * 0.64 * Math.sin(ang),
        };

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(shaftEnd.x, shaftEnd.y);
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.9)';
        ctx.lineWidth = baseLineW + 3.2 * scale;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p2.x, p2.y);
        ctx.lineTo(wing1.x, wing1.y);
        ctx.lineTo(wing2.x, wing2.y);
        ctx.closePath();
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.9)';
        ctx.lineWidth = 2.8 * scale;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(shaftEnd.x, shaftEnd.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = baseLineW;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(p2.x, p2.y);
        ctx.lineTo(wing1.x, wing1.y);
        ctx.lineTo(wing2.x, wing2.y);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
      } else if (sh.type === 'lasso' || sh.type === 'lasso_curve') {
        const rawPts = Array.isArray(sh.points) ? sh.points : [];
        if (rawPts.length >= 2) {
          const pts = rawPts.map((pt) => toPx(pt.x, pt.y));
          const traceLasso = () => {
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let pi = 1; pi < pts.length; pi++) {
              ctx.lineTo(pts[pi].x, pts[pi].y);
            }
            if (pts.length >= 3 && !sh.__draft) ctx.closePath();
          };
          if (pts.length >= 3 && !sh.__draft) {
            traceLasso();
            ctx.fillStyle = hexToRgba(color, 0.12);
            ctx.fill();
          }
          traceLasso();
          ctx.strokeStyle = 'rgba(10, 14, 22, 0.88)';
          ctx.lineWidth = baseLineW + 3.2 * scale;
          ctx.stroke();

          traceLasso();
          ctx.strokeStyle = color;
          ctx.lineWidth = baseLineW;
          ctx.stroke();
        }
      }

      if (isSelected) {
        const b = getShapeNormalizedBounds(sh);
        const sp1 = toPx(b.x1, b.y1);
        const sp2 = toPx(b.x2, b.y2);
        const pad = 6 * scale;
        const sx = sp1.x - pad;
        const sy = sp1.y - pad;
        const sw = Math.max(12, sp2.x - sp1.x + pad * 2);
        const shPx = Math.max(12, sp2.y - sp1.y + pad * 2);
        ctx.save();
        ctx.setLineDash([5 * scale, 4 * scale]);
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.85)';
        ctx.lineWidth = 3 * scale;
        ctx.strokeRect(sx, sy, sw, shPx);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6 * scale;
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
          ctx.arc(cx, cy, 3.6 * scale, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#0c1018';
          ctx.lineWidth = 1.4 * scale;
          ctx.stroke();
        }
        ctx.restore();
      }

      if (!sh.__draft) {
        const label = entry.badgeLabel || `[1-${indexToLetters(idx)}]`;
        const bp = computeShapeBadgePx(sh, rect, label, scale);
        const bx = bp.cx - bp.w / 2;
        const by = bp.cy - bp.h / 2;
        const br = bp.h / 2;

        traceRoundedRect(ctx, bx, by, bp.w, bp.h, br);
        ctx.fillStyle = color;
        ctx.fill();

        traceRoundedRect(ctx, bx, by, bp.w, bp.h, br);
        ctx.lineWidth = 3.2 * scale;
        ctx.strokeStyle = 'rgba(10, 14, 22, 0.92)';
        ctx.stroke();

        traceRoundedRect(ctx, bx, by, bp.w, bp.h, br);
        ctx.lineWidth = 1.2 * scale;
        ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(255, 255, 255, 0.84)';
        ctx.stroke();

        ctx.fillStyle = '#0c1018';
        ctx.font = `700 ${Math.round(bp.h * 0.56)}px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bp.cx, bp.cy + 0.5);
      }

      ctx.restore();
    }
  }

  function isImageUsable(imgEl) {
    if (!imgEl) return false;
    const w = Number(imgEl.naturalWidth || imgEl.width || 0);
    const h = Number(imgEl.naturalHeight || imgEl.height || 0);
    if (w <= 0 || h <= 0) return false;
    if (typeof imgEl.complete === 'boolean' && !imgEl.complete) return false;
    return true;
  }

  function collectSmallCropItems(drawEntries, imgEl, srcW, srcH, prefix = '') {
    if (!isImageUsable(imgEl) || srcW < 240 || srcH < 180) return [];
    const out = [];
    for (let i = 0; i < drawEntries.length; i++) {
      const ent = drawEntries[i];
      const sh = ent?.shape;
      if (!sh) continue;
      const b = getShapeNormalizedBounds(sh);
      const area = Math.max(0, b.x2 - b.x1) * Math.max(0, b.y2 - b.y1);
      if (area < 0.24) {
        out.push({
          sh,
          imgEl,
          srcW,
          srcH,
          bounds: b,
          label: prefix ? `${prefix} ${ent.badgeLabel}` : ent.badgeLabel,
        });
      }
    }
    return out;
  }

  function drawCropStrip(ctx, smallItems, canvasW, startY, stripH, pad = 12) {
    if (!smallItems.length || stripH <= 20) return;
    const items = smallItems.slice(0, 4);
    const count = items.length;
    const gap = 10;
    const tileW = Math.max(80, Math.floor((canvasW - pad * 2 - gap * (count - 1)) / count));
    const tileH = Math.max(40, stripH - pad);

    items.forEach((item, ti) => {
      const b = item.bounds;
      const padX = Math.max(0.055, (b.x2 - b.x1) * 0.36);
      const padY = Math.max(0.055, (b.y2 - b.y1) * 0.36);
      const sx = Math.max(0, Math.floor((b.x1 - padX) * item.srcW));
      const sy = Math.max(0, Math.floor((b.y1 - padY) * item.srcH));
      const sw = Math.max(32, Math.min(item.srcW - sx, Math.ceil((b.x2 - b.x1 + padX * 2) * item.srcW)));
      const shPx = Math.max(32, Math.min(item.srcH - sy, Math.ceil((b.y2 - b.y1 + padY * 2) * item.srcH)));
      const dx = pad + ti * (tileW + gap);
      const dy = startY;

      ctx.save();
      ctx.fillStyle = '#141925';
      ctx.fillRect(dx, dy, tileW, tileH);

      const fit = Math.min(tileW / sw, tileH / shPx);
      const dw = Math.max(1, Math.round(sw * fit));
      const dh = Math.max(1, Math.round(shPx * fit));
      const ox = dx + Math.round((tileW - dw) / 2);
      const oy = dy + Math.round((tileH - dh) / 2);
      ctx.drawImage(item.imgEl, sx, sy, sw, shPx, ox, oy, dw, dh);

      const color = item.sh.color || ANNOT_COLORS[0];
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(dx + 1, dy + 1, tileW - 2, tileH - 2);

      const tagText = `${item.label} 局部放大`;
      ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
      const tw = Math.min(tileW - 8, ctx.measureText(tagText).width + 14);
      ctx.fillStyle = 'rgba(12, 16, 24, 0.88)';
      ctx.fillRect(dx + 4, dy + 4, tw, 22);
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tagText, dx + 10, dy + 15, Math.max(20, tw - 12));
      ctx.restore();
    });
  }

  function renderSingleAnnotatedImage({ doc, imgEl, entries = [], maxLongEdge = 1600 } = {}) {
    if (!doc) return { dataUrl: '', width: 0, height: 0 };
    const usable = isImageUsable(imgEl);
    const srcW = usable ? Number(imgEl.naturalWidth || imgEl.width || 640) : 640;
    const srcH = usable ? Number(imgEl.naturalHeight || imgEl.height || 360) : 360;
    const limit = Math.max(320, Number(maxLongEdge) || 1600);
    const scaleDown = Math.min(1, limit / Math.max(srcW, srcH));
    const mainW = Math.max(2, Math.round(srcW * scaleDown));
    const mainH = Math.max(2, Math.round(srcH * scaleDown));

    const drawEntries = normalizeDrawEntries(entries, 1);
    const smallItems = collectSmallCropItems(drawEntries, imgEl, srcW, srcH).slice(0, 4);
    const hasCropStrip = smallItems.length > 0;
    const stripPad = 12;
    const stripH = hasCropStrip ? Math.max(132, Math.min(204, Math.round(mainH * 0.28))) : 0;
    const totalH = mainH + (hasCropStrip ? stripH + stripPad : 0);

    const canvas = doc.createElement('canvas');
    canvas.width = mainW;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { dataUrl: '', width: 0, height: 0 };

    ctx.fillStyle = '#0c0f16';
    ctx.fillRect(0, 0, mainW, totalH);
    if (usable) {
      ctx.drawImage(imgEl, 0, 0, mainW, mainH);
    } else {
      ctx.fillStyle = '#181c26';
      ctx.fillRect(0, 0, mainW, mainH);
      ctx.fillStyle = '#9aa3b2';
      ctx.font = '600 16px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('原图暂不可用', mainW / 2, mainH / 2);
    }

    drawShapesOnCanvas(
      ctx,
      drawEntries,
      { left: 0, top: 0, width: mainW, height: mainH },
      { strokeScale: Math.max(1, mainW / 760) }
    );

    if (hasCropStrip) {
      drawCropStrip(ctx, smallItems, mainW, mainH + stripPad, stripH, stripPad);
    }

    return {
      dataUrl: encodeCanvasSmart(canvas, 0.88),
      width: canvas.width,
      height: canvas.height,
    };
  }

  function isDrawableSource(src) {
    if (!src) return false;
    const w = Number(src.naturalWidth || src.videoWidth || src.width || 0);
    const h = Number(src.naturalHeight || src.videoHeight || src.height || 0);
    if (w <= 0 || h <= 0) return false;
    if (typeof src.complete === 'boolean' && !src.complete) return false;
    return true;
  }

  function getSourceDims(src) {
    if (!isDrawableSource(src)) return { w: 0, h: 0 };
    return {
      w: Number(src.naturalWidth || src.videoWidth || src.width || 0),
      h: Number(src.naturalHeight || src.videoHeight || src.height || 0),
    };
  }

  function encodeCanvasCappedJpeg(doc, srcCanvas, maxBytes = 350000, qualities = [0.84, 0.74, 0.64, 0.54]) {
    if (!srcCanvas || typeof srcCanvas.toDataURL !== 'function') {
      return { dataUrl: '', byteSize: 0, width: 0, height: 0 };
    }
    const limit = Math.max(16384, Number(maxBytes) || 350000);
    let curCanvas = srcCanvas;
    let bestUrl = '';
    let bestBytes = Infinity;

    for (let pass = 0; pass < 4; pass++) {
      const qList = pass === 0 ? qualities : [0.76, 0.66, 0.56, 0.46];
      for (const q of qList) {
        const url = curCanvas.toDataURL('image/jpeg', q);
        const bytes = estimateDataUrlBytes(url);
        if (bytes < bestBytes) {
          bestUrl = url;
          bestBytes = bytes;
        }
        if (bytes <= limit) {
          return { dataUrl: url, byteSize: bytes, width: curCanvas.width, height: curCanvas.height };
        }
      }
      if (!doc || curCanvas.width <= 160 || curCanvas.height <= 90) break;
      const nextW = Math.max(120, Math.round(curCanvas.width * 0.8));
      const nextH = Math.max(80, Math.round(curCanvas.height * 0.8));
      const scaled = doc.createElement('canvas');
      scaled.width = nextW;
      scaled.height = nextH;
      const sctx = scaled.getContext('2d');
      if (!sctx) break;
      sctx.drawImage(curCanvas, 0, 0, nextW, nextH);
      curCanvas = scaled;
    }

    return {
      dataUrl: bestUrl,
      byteSize: Number.isFinite(bestBytes) ? bestBytes : 0,
      width: curCanvas.width,
      height: curCanvas.height,
    };
  }

  function renderTimestampContactSheetDataUrl({ doc, tiles = [], maxBytes = 350000 } = {}) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    const list = (Array.isArray(tiles) ? tiles : []).filter(Boolean).slice(0, 16);
    if (!d || !list.length) {
      return { dataUrl: '', byteSize: 0, width: 0, height: 0, tileCount: 0 };
    }

    const count = list.length;
    const cols = count === 1 ? 1 : count <= 4 ? 2 : count <= 9 ? 3 : 4;
    const rows = Math.ceil(count / cols);

    let aspect = 16 / 9;
    for (const tile of list) {
      const dims = getSourceDims(tile.source);
      if (dims.w > 0 && dims.h > 0) {
        aspect = Math.max(0.55, Math.min(2.25, dims.w / dims.h));
        break;
      }
    }

    const cellImgW = cols === 1 ? 680 : cols === 2 ? 460 : cols === 3 ? 340 : 280;
    const cellImgH = Math.max(96, Math.round(cellImgW / aspect));
    const headerH = 22;
    const cellW = cellImgW;
    const cellH = headerH + cellImgH;
    const pad = 10;
    const gap = 8;
    const canvasW = pad * 2 + cols * cellW + (cols - 1) * gap;
    const canvasH = pad * 2 + rows * cellH + (rows - 1) * gap;

    const canvas = d.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { dataUrl: '', byteSize: 0, width: 0, height: 0, tileCount: 0 };

    ctx.fillStyle = '#10141d';
    ctx.fillRect(0, 0, canvasW, canvasH);

    list.forEach((tile, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = pad + col * (cellW + gap);
      const cy = pad + row * (cellH + gap);

      // Cell header bar (22px)
      ctx.save();
      ctx.fillStyle = '#181f2c';
      ctx.fillRect(cx, cy, cellW, headerH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.fillRect(cx, cy + headerH - 1, cellW, 1);

      const seq = Number.isFinite(Number(tile.seq)) ? Number(tile.seq) : idx + 1;
      const timeLabel = String(tile.timeLabel || `${Number(tile.timeSec || 0).toFixed(2)}s`);
      const frameNo = Number.isFinite(Number(tile.frameNo)) ? Math.round(Number(tile.frameNo)) : 0;
      const prefix = `批注${seq}`;
      const rest = ` · ${timeLabel} · f${frameNo}`;

      ctx.font = '700 12px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFB800';
      ctx.fillText(prefix, cx + 8, cy + headerH / 2 + 0.5);
      const prefixW = ctx.measureText(prefix).width;

      ctx.font = '600 11.5px "Segoe UI", Consolas, monospace, sans-serif';
      ctx.fillStyle = '#f2f5fa';
      ctx.fillText(rest, cx + 8 + prefixW, cy + headerH / 2 + 0.5, Math.max(30, cellW - prefixW - 14));

      // Cell frame bitmap
      const imgRect = { left: cx, top: cy + headerH, width: cellW, height: cellImgH };
      ctx.fillStyle = '#090c12';
      ctx.fillRect(imgRect.left, imgRect.top, imgRect.width, imgRect.height);

      const dims = getSourceDims(tile.source);
      if (dims.w > 0 && dims.h > 0) {
        const fit = Math.min(imgRect.width / dims.w, imgRect.height / dims.h);
        const dw = Math.max(1, Math.round(dims.w * fit));
        const dh = Math.max(1, Math.round(dims.h * fit));
        const dx = Math.round(imgRect.left + (imgRect.width - dw) / 2);
        const dy = Math.round(imgRect.top + (imgRect.height - dh) / 2);
        try {
          ctx.drawImage(tile.source, dx, dy, dw, dh);
        } catch {}
      } else {
        ctx.fillStyle = '#9aa3b2';
        ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('画面暂不可用', imgRect.left + imgRect.width / 2, imgRect.top + imgRect.height / 2);
      }

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 0.5, cy + 0.5, cellW - 1, cellH - 1);
      ctx.restore();
    });

    const encoded = encodeCanvasCappedJpeg(d, canvas, maxBytes, [0.84, 0.74, 0.64, 0.54]);
    return {
      dataUrl: encoded.dataUrl,
      byteSize: encoded.byteSize,
      width: encoded.width,
      height: encoded.height,
      tileCount: list.length,
    };
  }

  async function buildAndSaveTimestampContactSheet({
    doc,
    pending = [],
    fps = 30,
    formatTimecode,
    formatFrameNo,
    loadImage,
    captureFrame,
    captureFallback,
    fallbackVideoEl = null,
    videoPath = '',
    maxTiles = 16,
    maxBytes = 350000,
  } = {}) {
    if (typeof captureFrame !== 'function' || typeof loadImage !== 'function') {
      return { capturePath: '', count: 0, byteSize: 0 };
    }
    const tsAnchors = [];
    for (const ann of Array.isArray(pending) ? pending : []) {
      for (const anc of ann?.anchors || []) {
        if ((!anc?.shapes || !anc.shapes.length) && tsAnchors.length < maxTiles) {
          const t = Number(anc?.timeSec || 0);
          const fno = Number.isFinite(Number(anc?.frameNo))
            ? Number(anc.frameNo)
            : typeof formatFrameNo === 'function'
            ? formatFrameNo(t)
            : Math.max(0, Math.round(t * (Number(fps) || 30)));
          tsAnchors.push({ seq: ann.seq, timeSec: t, frameNo: fno, snapshotDataUrl: anc?.snapshotDataUrl || '' });
        }
      }
    }
    if (!tsAnchors.length) return { capturePath: '', count: 0, byteSize: 0 };

    const tiles = [];
    for (const ta of tsAnchors) {
      let src = ta.snapshotDataUrl ? await loadImage(ta.snapshotDataUrl) : null;
      if (!src) {
        const raw = await captureFrame({ path: videoPath, timeSec: ta.timeSec, saveToCache: false }).catch(() => null);
        if (raw?.ok && raw.dataUrl) src = await loadImage(raw.dataUrl);
      }
      if (!src && typeof captureFallback === 'function') {
        const fb = await captureFallback(ta.timeSec).catch(() => '');
        if (fb) src = await loadImage(fb);
      }
      const timeLabel = typeof formatTimecode === 'function' ? formatTimecode(ta.timeSec) : `${ta.timeSec.toFixed(2)}s`;
      tiles.push({
        seq: ta.seq,
        timeSec: ta.timeSec,
        frameNo: ta.frameNo,
        timeLabel,
        source: src || (fallbackVideoEl?.videoWidth ? fallbackVideoEl : null),
      });
    }
    const grid = renderTimestampContactSheetDataUrl({ doc, tiles, maxBytes });
    if (!grid?.dataUrl) return { capturePath: '', count: 0, byteSize: 0 };
    const saved = await captureFrame({
      path: videoPath,
      timeSec: tsAnchors[0].timeSec,
      saveToCache: true,
      imageBase64: grid.dataUrl,
      tag: 'tgrid',
    }).catch(() => null);
    if (!saved?.ok || !saved.capturePath) {
      return { capturePath: '', count: 0, byteSize: grid.byteSize || 0 };
    }
    return { capturePath: saved.capturePath, count: tiles.length, byteSize: grid.byteSize || 0 };
  }

  function renderBoardRegionCaptureDataUrl({
    doc,
    worldBounds = null,
    items = [],
    imageElements = {},
    shapes = [],
    badgeMap = null,
    maxEdge = 1440,
    maxBytes = 1050000,
  } = {}) {
    const d = doc || (typeof document !== 'undefined' ? document : null);
    if (!d) return { dataUrl: '', byteSize: 0, width: 0, height: 0 };

    const itemList = Array.isArray(items) ? items.filter(Boolean) : [];
    const shapeList = Array.isArray(shapes) ? shapes.filter(Boolean) : [];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    if (
      worldBounds &&
      Number.isFinite(worldBounds.x) &&
      Number.isFinite(worldBounds.y) &&
      Number.isFinite(worldBounds.w) &&
      Number.isFinite(worldBounds.h) &&
      worldBounds.w > 1 &&
      worldBounds.h > 1
    ) {
      minX = worldBounds.x;
      minY = worldBounds.y;
      maxX = worldBounds.x + worldBounds.w;
      maxY = worldBounds.y + worldBounds.h;
    } else {
      for (const sh of shapeList) {
        if (sh.type === 'lasso' || sh.type === 'lasso_curve') {
          for (const pt of sh.points || []) {
            if (Number.isFinite(pt?.x) && Number.isFinite(pt?.y)) {
              if (pt.x < minX) minX = pt.x;
              if (pt.y < minY) minY = pt.y;
              if (pt.x > maxX) maxX = pt.x;
              if (pt.y > maxY) maxY = pt.y;
            }
          }
        } else {
          for (const px of [sh.x1, sh.x2]) {
            if (Number.isFinite(px)) {
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
            }
          }
          for (const py of [sh.y1, sh.y2]) {
            if (Number.isFinite(py)) {
              if (py < minY) minY = py;
              if (py > maxY) maxY = py;
            }
          }
        }
      }
      if (!Number.isFinite(minX)) {
        for (const it of itemList) {
          if (Number.isFinite(it.x) && Number.isFinite(it.y) && Number.isFinite(it.w) && Number.isFinite(it.h)) {
            if (it.x < minX) minX = it.x;
            if (it.y < minY) minY = it.y;
            if (it.x + it.w > maxX) maxX = it.x + it.w;
            if (it.y + it.h > maxY) maxY = it.y + it.h;
          }
        }
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY) || maxX <= minX || maxY <= minY) {
      return { dataUrl: '', byteSize: 0, width: 0, height: 0 };
    }

    const baseW = Math.max(16, maxX - minX);
    const baseH = Math.max(16, maxY - minY);
    const pad = Math.max(20, Math.min(72, Math.round(Math.max(baseW, baseH) * 0.08)));
    const cropX = minX - pad;
    const cropY = minY - pad;
    const cropW = baseW + pad * 2;
    const cropH = baseH + pad * 2;

    const limitEdge = Math.max(320, Number(maxEdge) || 1440);
    const scale = Math.min(1.5, limitEdge / Math.max(cropW, cropH));
    const canvasW = Math.max(64, Math.min(limitEdge, Math.round(cropW * scale)));
    const canvasH = Math.max(64, Math.min(limitEdge, Math.round(cropH * scale)));
    const effScaleX = canvasW / cropW;
    const effScaleY = canvasH / cropH;

    const canvas = d.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { dataUrl: '', byteSize: 0, width: 0, height: 0 };

    // PureRef dark stage backdrop + subtle dot grid
    ctx.fillStyle = '#161920';
    ctx.fillRect(0, 0, canvasW, canvasH);
    const dotStep = Math.max(16, Math.round(24 * Math.min(effScaleX, effScaleY)));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
    for (let gx = dotStep / 2; gx < canvasW; gx += dotStep) {
      for (let gy = dotStep / 2; gy < canvasH; gy += dotStep) {
        ctx.fillRect(Math.round(gx), Math.round(gy), 1.5, 1.5);
      }
    }

    const getImg = (key) => {
      if (!imageElements) return null;
      if (typeof imageElements.get === 'function') return imageElements.get(key) || null;
      return imageElements[key] || null;
    };

    const sortedItems = itemList
      .filter((it) => it && Number.isFinite(it.x) && Number.isFinite(it.y) && it.w > 0 && it.h > 0)
      .slice()
      .sort((a, b) => Number(a.z || 0) - Number(b.z || 0));

    for (const it of sortedItems) {
      if (it.x + it.w < cropX || it.x > cropX + cropW || it.y + it.h < cropY || it.y > cropY + cropH) {
        continue;
      }
      const dx = (it.x - cropX) * effScaleX;
      const dy = (it.y - cropY) * effScaleY;
      const dw = Math.max(2, it.w * effScaleX);
      const dh = Math.max(2, it.h * effScaleY);
      const imgEl = getImg(it.key);
      ctx.save();
      ctx.fillStyle = '#0e1117';
      ctx.fillRect(dx, dy, dw, dh);
      if (isDrawableSource(imgEl)) {
        const dims = getSourceDims(imgEl);
        const fit = Math.min(dw / dims.w, dh / dims.h);
        const rw = Math.max(1, dims.w * fit);
        const rh = Math.max(1, dims.h * fit);
        try {
          ctx.drawImage(imgEl, dx + (dw - rw) / 2, dy + (dh - rh) / 2, rw, rh);
        } catch {}
      } else {
        ctx.fillStyle = '#9aa3b2';
        ctx.font = '600 12px "Segoe UI", "Microsoft YaHei", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(it.name || '图片'), dx + dw / 2, dy + dh / 2, Math.max(24, dw - 12));
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.strokeRect(dx + 0.5, dy + 0.5, dw - 1, dh - 1);
      ctx.restore();
    }

    // Convert world-space shapes to normalized [0..1] over the crop canvas
    const normEntries = shapeList.map((sh, idx) => {
      const mappedBadge =
        (badgeMap && typeof badgeMap.get === 'function' ? badgeMap.get(sh.id) : badgeMap?.[sh.id]) ||
        sh.badgeLabel ||
        `[1-${indexToLetters(idx)}]`;
      const normShape = {
        ...sh,
        x1: Number.isFinite(sh.x1) ? (sh.x1 - cropX) / cropW : 0,
        y1: Number.isFinite(sh.y1) ? (sh.y1 - cropY) / cropH : 0,
        x2: Number.isFinite(sh.x2) ? (sh.x2 - cropX) / cropW : 0,
        y2: Number.isFinite(sh.y2) ? (sh.y2 - cropY) / cropH : 0,
        points: Array.isArray(sh.points)
          ? sh.points.map((pt) => ({
              x: (Number(pt.x || 0) - cropX) / cropW,
              y: (Number(pt.y || 0) - cropY) / cropH,
            }))
          : undefined,
      };
      return { shape: normShape, badgeLabel: mappedBadge };
    });

    if (normEntries.length) {
      drawShapesOnCanvas(
        ctx,
        normEntries,
        { left: 0, top: 0, width: canvasW, height: canvasH },
        { strokeScale: Math.max(0.95, canvasW / 780) }
      );
    }

    const capLimit = Math.max(65536, Number(maxBytes) || 1050000);
    try {
      let dataUrl = canvas.toDataURL('image/png');
      let byteSize = estimateDataUrlBytes(dataUrl);
      if (byteSize > capLimit) {
        const jpg = encodeCanvasCappedJpeg(d, canvas, capLimit, [0.88, 0.78, 0.68, 0.56]);
        return {
          dataUrl: jpg.dataUrl,
          byteSize: jpg.byteSize,
          width: jpg.width,
          height: jpg.height,
        };
      }

      return {
        dataUrl,
        byteSize,
        width: canvasW,
        height: canvasH,
      };
    } catch {
      return { dataUrl: '', byteSize: 0, width: canvasW, height: canvasH, tainted: true };
    }
  }

  return {
    ANNOT_COLORS,
    clamp01,
    indexToLetters,
    hexToRgba,
    estimateDataUrlBytes,
    getShapeNormalizedBounds,
    computeRegionNineGridLabel,
    formatBoundsPctText,
    shapeTypeChineseName,
    computeShapeBadgePx,
    computeRenderedImageRect,
    drawShapesOnCanvas,
    renderSingleAnnotatedImage,
    renderTimestampContactSheetDataUrl,
    buildAndSaveTimestampContactSheet,
    renderBoardRegionCaptureDataUrl,
  };
});
