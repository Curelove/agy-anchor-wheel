// Integrated Morphing Dynamic Wheel Renderer for AnchorWheel (Zero Hit-Test Coupling)
// One sculpted chassis (SVG sector contour morphing + welded specular rims + resonant hub) voiced by
// three sibling dynamic effects that share the same palette, ceiling and cursor physics:
//   soundwave 音浪圆球 — braided liquid ribbons + directional spectrum crests + outward pulse ripples
//   tide      潮汐涨落 — layered tidal sheets lagging behind the cursor, a riding moon bead, eccentric pools
//   strings   琴弦拨响 — taut concentric strings bowed by the cursor, plucked when crossing sector seams
// Every effect supports 3 motion tiers (full / lite / off) with genuine CPU/GPU savings in lite.
(function (root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./nav_shared.js') : root.AnchorWheelNavShared
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelSoundwave = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STAGE_SIZE = 344;
  const PAD = 48;
  const CANVAS_SIZE = STAGE_SIZE + PAD * 2; // 440px logical canvas centered on 344px stage
  const CENTER = CANVAS_SIZE / 2;           // 220px
  const SVG_CENTER = STAGE_SIZE / 2;        // 172px
  const MAX_OUTER_CREST_PX = 20;            // Strict upper bound so waves never obstruct UI reading
  const MAX_INNER_CREST_PX = 5.0;           // Stays cleanly inside the hub-to-sector ring channel
  const LITE_FRAME_MS = 30;                 // ~30fps frame pacing in lite tier (every 2nd frame on 60Hz)
  const TWO_PI = Math.PI * 2;

  const DYNAMIC_EFFECTS = Object.freeze([
    Object.freeze({
      id: 'soundwave',
      name: '音浪圆球',
      shortName: '音浪',
      desc: '轮盘边缘缠绕几层流动音浪，光标偏向哪边，哪边就涌起频谱峰尖，饱满有力。',
    }),
    Object.freeze({
      id: 'tide',
      name: '潮汐涨落',
      shortName: '潮汐',
      desc: '几层潮水慢半拍地追着光标涨起，浪尖托着一颗小月亮，舒缓安静，适合长时间阅读。',
    }),
    Object.freeze({
      id: 'strings',
      name: '琴弦拨响',
      shortName: '琴弦',
      desc: '边缘绷着四道细弦，光标靠近会把弦压弯，划过扇区分界时就地拨响，线条利落干净。',
    }),
  ]);
  const VALID_EFFECT_IDS = Object.freeze(DYNAMIC_EFFECTS.map((e) => e.id));
  const VALID_MOTION_LEVELS = Object.freeze(['full', 'lite', 'off']);
  const THEME_IDS = Object.freeze(['auto', 'soundwave', 'obsidian', 'warm', 'crystal', 'alabaster']);
  const DEFAULT_MOTION_LEVEL_BY_THEME = Object.freeze({
    auto: 'off',
    soundwave: 'full',
    obsidian: 'off',
    warm: 'off',
    crystal: 'off',
    alabaster: 'off',
  });

  let mountSeq = 1;

  const PALETTES = Object.freeze({
    soundwave: {
      isLight: false,
      baseRgb: [32, 208, 192],      // Luminous mineral sea-jade
      midRgb: [86, 232, 218],       // Bright aqua-mint harmonic
      peakRgb: [242, 166, 48],      // Rich burnished acoustic amber (crisp even on light gray!)
      specRgb: [255, 240, 200],     // Warm pearl specular peak
      chassisRgb: [6, 15, 23],      // Deep obsidian grounding shadow
      underWaveRgb: [10, 74, 82],   // Deep jewel-teal wave shadow bed
      domeStops: ['#1f3545', '#12212e', '#0a141d'],
      emptyDomeStops: ['#182835', '#101c26', '#0a131c'],
      activeDomeStops: ['#235a64', '#163d48', '#0e2833'],
      hubStops: ['#284b5d', '#11212f', '#07111a'],
      hubActiveStops: ['#2f6975', '#163844', '#0b1e29'],
      idleAlpha: 0.74,
      activeAlpha: 0.98,
      hubAlpha: 0.92,
      rimStrokeAlpha: 0.9,
    },
    obsidian: {
      isLight: false,
      baseRgb: [82, 152, 255],
      midRgb: [138, 198, 255],
      peakRgb: [204, 232, 255],
      specRgb: [246, 251, 255],
      chassisRgb: [8, 12, 24],
      underWaveRgb: [24, 58, 122],
      domeStops: ['#1e2538', '#141926', '#0d111a'],
      emptyDomeStops: ['#181d2c', '#121621', '#0c0f17'],
      activeDomeStops: ['#284375', '#1b2d52', '#121e38'],
      hubStops: ['#26324d', '#141926', '#0b0e17'],
      hubActiveStops: ['#335592', '#1d325a', '#111d36'],
      idleAlpha: 0.7,
      activeAlpha: 0.96,
      hubAlpha: 0.88,
      rimStrokeAlpha: 0.86,
    },
    warm: {
      isLight: false,
      baseRgb: [224, 120, 82],
      midRgb: [240, 160, 88],
      peakRgb: [248, 198, 86],
      specRgb: [255, 242, 210],
      chassisRgb: [18, 13, 10],
      underWaveRgb: [96, 42, 22],
      domeStops: ['#2d2520', '#1e1a17', '#14110f'],
      emptyDomeStops: ['#241f1b', '#1a1714', '#12100e'],
      activeDomeStops: ['#5c3626', '#3d251b', '#261812'],
      hubStops: ['#3b2d24', '#1f1916', '#13100e'],
      hubActiveStops: ['#6d3f2b', '#41261b', '#241610'],
      idleAlpha: 0.7,
      activeAlpha: 0.96,
      hubAlpha: 0.88,
      rimStrokeAlpha: 0.86,
    },
    crystal: {
      isLight: true,
      baseRgb: [37, 99, 235],
      midRgb: [14, 148, 224],
      peakRgb: [14, 84, 194],
      specRgb: [255, 255, 255],
      chassisRgb: [20, 48, 108],
      underWaveRgb: [30, 88, 218],
      domeStops: ['#ffffff', '#f2f7fe', '#e3eefb'],
      emptyDomeStops: ['#fafcff', '#eff5fc', '#e4eef9'],
      activeDomeStops: ['#dcebff', '#e7f2ff', '#cee3ff'],
      hubStops: ['#ffffff', '#eff5fd', '#dfebfa'],
      hubActiveStops: ['#d7e9ff', '#e4f0ff', '#c5dfff'],
      idleAlpha: 0.66,
      activeAlpha: 0.94,
      hubAlpha: 0.86,
      rimStrokeAlpha: 0.84,
    },
    alabaster: {
      isLight: true,
      baseRgb: [198, 80, 40],
      midRgb: [222, 126, 44],
      peakRgb: [158, 48, 20],
      specRgb: [255, 246, 228],
      chassisRgb: [68, 42, 22],
      underWaveRgb: [182, 68, 32],
      domeStops: ['#fffefb', '#f9f3ea', '#efe7da'],
      emptyDomeStops: ['#fdfaf5', '#f4ede2', '#ebe2d4'],
      activeDomeStops: ['#fbe6d8', '#f6ded0', '#eed0bc'],
      hubStops: ['#ffffff', '#f8f2e8', '#ede3d4'],
      hubActiveStops: ['#f9e1d1', '#f3d6c2', '#e9c4ab'],
      idleAlpha: 0.68,
      activeAlpha: 0.95,
      hubAlpha: 0.88,
      rimStrokeAlpha: 0.84,
    },
  });

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function mixRgb(a, b, t) {
    const k = clamp(t, 0, 1);
    const r = Math.round(a[0] + (b[0] - a[0]) * k);
    const g = Math.round(a[1] + (b[1] - a[1]) * k);
    const bl = Math.round(a[2] + (b[2] - a[2]) * k);
    return `${r}, ${g}, ${bl}`;
  }

  function mixRgb3(a, b, c, t) {
    const k = clamp(t, 0, 1);
    if (k < 0.5) return mixRgb(a, b, k * 2);
    return mixRgb(b, c, (k - 0.5) * 2);
  }

  function rgba(rgb, a) {
    return `rgba(${Array.isArray(rgb) ? rgb.join(', ') : rgb}, ${clamp(a, 0, 1).toFixed(3)})`;
  }

  function degToRad(deg) {
    return ((deg - 90) * Math.PI) / 180;
  }

  function wrapAngle(a) {
    return Math.atan2(Math.sin(a), Math.cos(a));
  }

  function smoothstep(e0, e1, x) {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function normalizeEffectId(v) {
    return VALID_EFFECT_IDS.includes(v) ? v : 'soundwave';
  }

  function normalizeMotionLevel(v, fallback = 'full') {
    if (VALID_MOTION_LEVELS.includes(v)) return v;
    if (v === true) return 'full';
    if (v === false) return 'off';
    return VALID_MOTION_LEVELS.includes(fallback) ? fallback : 'full';
  }

  /**
   * Resolves the motion tier for an explicit theme id, 100% backward compatible with legacy
   * `wheelSoundwaveEnabled` / `wheelSoundwaveByTheme` boolean settings.
   */
  function resolveMotionLevelForTheme(settings, themeId) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const t = themeId || s.theme || 'auto';
    const map = s.wheelMotionLevelByTheme;
    if (map && typeof map === 'object' && !Array.isArray(map) && VALID_MOTION_LEVELS.includes(map[t])) {
      return map[t];
    }
    if (t === 'soundwave') return 'full';
    if (
      s.wheelSoundwaveByTheme &&
      typeof s.wheelSoundwaveByTheme === 'object' &&
      Object.prototype.hasOwnProperty.call(s.wheelSoundwaveByTheme, t)
    ) {
      return s.wheelSoundwaveByTheme[t] ? 'full' : 'off';
    }
    if (typeof s.wheelSoundwaveEnabled === 'boolean') return s.wheelSoundwaveEnabled ? 'full' : 'off';
    return DEFAULT_MOTION_LEVEL_BY_THEME[t] || 'off';
  }

  function resolveWheelDynamicConfig(settings) {
    if (!settings || typeof settings !== 'object') {
      return { enabled: false, level: 'off', effect: 'soundwave' };
    }
    const level = resolveMotionLevelForTheme(settings, settings.theme || 'auto');
    return {
      enabled: level !== 'off',
      level,
      effect: normalizeEffectId(settings.wheelDynamicEffect),
    };
  }

  function isSoundwaveActiveForSettings(settings) {
    return resolveWheelDynamicConfig(settings).enabled;
  }

  function resolvePaletteKey(doc, backdropEl, explicitTheme) {
    const attr =
      explicitTheme && explicitTheme !== 'auto'
        ? explicitTheme
        : backdropEl?.getAttribute?.('data-aw-theme') ||
          doc?.documentElement?.getAttribute?.('data-aw-theme') ||
          '';
    if (attr && PALETTES[attr]) return attr;
    const prefersLight = Boolean(doc?.defaultView?.matchMedia?.('(prefers-color-scheme: light)')?.matches);
    return prefersLight ? 'crystal' : 'soundwave';
  }

  function corridorDuckFactor(angleRad, mutedCorridorRad, minFloor = 0.36) {
    if (typeof mutedCorridorRad !== 'number' || !Number.isFinite(mutedCorridorRad)) return 1;
    const subCos = Math.cos(angleRad - mutedCorridorRad);
    if (subCos <= 0.74) return 1;
    const duck = 1 - (1 - minFloor) * ((subCos - 0.74) / 0.26);
    return clamp(duck, minFloor, 1);
  }

  /**
   * Pure math evaluator exposed for both 60fps acoustic sphere rendering and deterministic unit tests.
   * Calm & steady when pointer rests inside center (<= 4.2px); surges strongly on leaned hemisphere
   * while strictly capped below MAX_OUTER_CREST_PX and smoothly ducking behind open submenus.
   */
  function computeBarHeight(angleRad, bias, targetAngleRad, timeSec, mutedCorridorRad = null) {
    const baseIdle =
      2.55 +
      0.72 * Math.sin(angleRad * 3 + timeSec * 2.05) +
      0.48 * Math.cos(angleRad * 5 - timeSec * 2.85) +
      0.24 * Math.sin(angleRad * 9 + timeSec * 3.6);

    if (bias <= 0.01) {
      return {
        height: clamp(baseIdle, 1.2, 4.05),
        energy: 0,
        lobe: 0,
      };
    }

    const cosDiff = Math.cos(angleRad - targetAngleRad);
    const broadLobe = cosDiff > 0 ? Math.pow(cosDiff, 1.95) : 0;
    const focusPeak = cosDiff > 0 ? Math.pow(cosDiff, 5.2) : 0;
    const directionalWeight = 0.56 * broadLobe + 0.7 * focusPeak;

    const harmonic =
      0.56 +
      0.24 * Math.sin(angleRad * 6 - timeSec * 5.0) +
      0.21 * Math.sin(angleRad * 13 + timeSec * 7.6) +
      0.15 * Math.cos(angleRad * 21 - timeSec * 10.4) +
      0.08 * Math.sin(angleRad * 31 + timeSec * 13.0);

    const rawDrive = 1.72 * bias * directionalWeight * Math.max(0.2, harmonic);
    const maxExtra = MAX_OUTER_CREST_PX - 2.4;
    let extra = maxExtra * Math.tanh(rawDrive);
    extra *= corridorDuckFactor(angleRad, mutedCorridorRad, 0.36);

    const dampOpposite = cosDiff < 0 ? 1 - 0.3 * Math.abs(cosDiff) * bias : 1;
    const total = clamp(baseIdle * dampOpposite * (1 - 0.34 * broadLobe * bias) + extra, 1.1, MAX_OUTER_CREST_PX);
    return {
      height: total,
      energy: clamp(extra / maxExtra, 0, 1),
      lobe: broadLobe,
    };
  }

  /**
   * Smooth muscular low-mid harmonic contour morphing applied directly to the wheel's SVG sector
   * outer edges so the wheel body itself organically breathes and surges toward the cursor,
   * leaving dramatic headroom for the braided fluid soundwave ribbons rising above it.
   */
  function computeBodyMorph(angleRad, bias, targetAngleRad, timeSec, mutedCorridorRad = null) {
    const idleWave =
      1.9 * Math.sin(angleRad * 3 + timeSec * 1.85) +
      1.1 * Math.cos(angleRad * 5 - timeSec * 2.55) +
      0.45 * Math.sin(angleRad * 7 + timeSec * 3.2);

    if (bias <= 0.01) {
      return clamp(idleWave, -2.5, 3.4);
    }

    const cosDiff = Math.cos(angleRad - targetAngleRad);
    const broadLobe = cosDiff > 0 ? Math.pow(cosDiff, 1.8) : 0;
    const focusLobe = cosDiff > 0 ? Math.pow(cosDiff, 4.2) : 0;
    const backTuck = cosDiff < 0 ? -1.45 * Math.pow(Math.abs(cosDiff), 1.45) * bias : 0;

    const liquidRipple =
      0.78 +
      0.22 * Math.sin(angleRad * 5 - timeSec * 4.6) +
      0.14 * Math.cos(angleRad * 9 + timeSec * 6.8);

    let surge = (4.4 * broadLobe + 4.8 * focusLobe) * bias * Math.max(0.35, liquidRipple);
    surge *= corridorDuckFactor(angleRad, mutedCorridorRad, 0.34);

    return clamp(idleWave * (1 - 0.25 * bias) + surge + backTuck, -2.3, 9.2);
  }

  /**
   * Tide body: slow, heavy, gravitational. A broad bulge swells toward the cursor (the "moon"), a gentle
   * antipodal bulge rises opposite (two tides, physically honest), and the quadrature flanks ebb.
   */
  function computeTideMorph(angleRad, bias, targetAngleRad, timeSec, mutedCorridorRad = null) {
    const idle =
      1.5 * Math.sin(angleRad * 2 + timeSec * 0.62) +
      0.9 * Math.cos(angleRad * 3 - timeSec * 0.86) +
      0.35 * Math.sin(angleRad * 5 + timeSec * 1.1);
    if (bias <= 0.01) return clamp(idle, -2.4, 3.2);
    const d = angleRad - targetAngleRad;
    const c = Math.cos(d);
    const near = Math.pow((1 + c) / 2, 3.2);
    const far = Math.pow((1 - c) / 2, 4.0);
    const swell = 0.94 + 0.06 * Math.sin(timeSec * 1.3 + angleRad * 2);
    let surge = (6.2 * near + 1.4 * far) * bias * swell;
    surge *= corridorDuckFactor(angleRad, mutedCorridorRad, 0.34);
    const ebb = -1.4 * bias * Math.pow(Math.sin(d), 2);
    return clamp(idle * (1 - 0.45 * bias) + surge + ebb, -2.6, 9.2);
  }

  /**
   * Strings body: a taut frame. Barely breathes at rest, leans slightly into the cursor like a string
   * under tension, and carries a fraction of any pluck vibration into the wheel contour.
   */
  function computeStringMorph(angleRad, bias, targetAngleRad, timeSec, mutedCorridorRad = null, vib = 0) {
    const idle = 0.55 * Math.sin(angleRad * 4 + timeSec * 1.5) + 0.35 * Math.cos(angleRad * 6 - timeSec * 2.1);
    if (bias <= 0.01) return clamp(idle + vib * 0.3, -1.6, 2.6);
    const c = Math.cos(angleRad - targetAngleRad);
    const pull = c > 0 ? Math.pow(c, 3.0) : 0;
    const tension = 3.6 * bias * pull * corridorDuckFactor(angleRad, mutedCorridorRad, 0.34);
    const back = c < 0 ? -0.6 * bias * -c : 0;
    return clamp(idle * (1 - 0.3 * bias) + tension + back + vib * 0.3, -1.8, 6.4);
  }

  function computeInnerMorph(angleRad, bias, targetAngleRad, timeSec, scale = 1) {
    const idle =
      0.62 * Math.sin(angleRad * 3 - timeSec * 2.05) +
      0.38 * Math.cos(angleRad * 5 + timeSec * 2.8);
    const dirPull = bias > 0.01 ? Math.max(0, Math.cos(angleRad - targetAngleRad)) : 0;
    const pull = bias * Math.pow(dirPull, 2.0) * (1.1 + 0.5 * Math.sin(angleRad * 8 - timeSec * 5.8));
    return clamp((idle + pull) * scale, -1.0, 2.1);
  }

  function traceClosedSmoothPath(ctx, points, reverse = false) {
    const n = points.length;
    if (n < 3) return;
    if (!reverse) {
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 0; i < n; i++) {
        const p0 = points[(i - 1 + n) % n];
        const p1 = points[i];
        const p2 = points[(i + 1) % n];
        const p3 = points[(i + 2) % n];
        ctx.bezierCurveTo(
          p1.x + (p2.x - p0.x) / 6,
          p1.y + (p2.y - p0.y) / 6,
          p2.x - (p3.x - p1.x) / 6,
          p2.y - (p3.y - p1.y) / 6,
          p2.x,
          p2.y
        );
      }
    } else {
      ctx.moveTo(points[n - 1].x, points[n - 1].y);
      for (let i = n - 1; i >= 0; i--) {
        const p0 = points[(i + 1) % n];
        const p1 = points[i];
        const p2 = points[(i - 1 + n) % n];
        const p3 = points[(i - 2 + n) % n];
        ctx.bezierCurveTo(
          p1.x + (p2.x - p0.x) / 6,
          p1.y + (p2.y - p0.y) / 6,
          p2.x - (p3.x - p1.x) / 6,
          p2.y - (p3.y - p1.y) / 6,
          p2.x,
          p2.y
        );
      }
    }
    ctx.closePath();
  }

  function traceOpenSmoothCanvas(ctx, pts, moveFirst = true) {
    const n = pts.length;
    if (n < 2) return;
    if (moveFirst) ctx.moveTo(pts[0].x, pts[0].y);
    else ctx.lineTo(pts[0].x, pts[0].y);
    for (let i = 0; i < n - 1; i++) {
      const p0 = i > 0 ? pts[i - 1] : pts[0];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = i + 2 < n ? pts[i + 2] : pts[n - 1];
      ctx.bezierCurveTo(
        p1.x + (p2.x - p0.x) / 6,
        p1.y + (p2.y - p0.y) / 6,
        p2.x - (p3.x - p1.x) / 6,
        p2.y - (p3.y - p1.y) / 6,
        p2.x,
        p2.y
      );
    }
  }

  function appendOpenCatmullSvg(cmds, pts) {
    const n = pts.length;
    if (n < 2) return;
    for (let i = 0; i < n - 1; i++) {
      const p0 = i > 0 ? pts[i - 1] : pts[0];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = i + 2 < n ? pts[i + 2] : pts[n - 1];
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      cmds.push(
        `C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
      );
    }
  }

  /**
   * Computes both SVG-space and Canvas-space morphed geometry for a single sector in one pass
   * so SVG fill, grounding shadow, internal ripples, and welded rim specular line share exact coordinates.
   * Full-ring single sectors (span > 180deg, e.g. 1 item spanning ~356.8deg) get up to 72 outer steps.
   */
  function evaluateSectorGeometry(meta, bias, targetAngleRad, timeSec, mutedCorridorRad, activeBoost, morphFn, opts = {}) {
    const startDeg = meta.a0 + meta.gap / 2;
    const endDeg = meta.a1 - meta.gap / 2;
    const span = endDeg - startDeg;
    if (span <= 0.5) return null;
    const bodyFn = typeof morphFn === 'function' ? morphFn : computeBodyMorph;
    const stepScale = Number(opts.stepScale) || 1;
    const innerScale = typeof opts.innerScale === 'number' ? opts.innerScale : 1;

    let outerSteps = span > 180 ? clamp(Math.ceil(span / 5), 36, 72) : clamp(Math.ceil(span / 5.5), 10, 32);
    let innerSteps = span > 180 ? clamp(Math.ceil(span / 10), 16, 36) : clamp(Math.ceil(span / 12), 6, 16);
    if (stepScale !== 1) {
      outerSteps = Math.max(8, Math.round(outerSteps * stepScale));
      innerSteps = Math.max(5, Math.round(innerSteps * stepScale));
    }

    const svgOuter = [];
    const canvasOuter = [];
    for (let i = 0; i <= outerSteps; i++) {
      const deg = startDeg + (span * i) / outerSteps;
      const rad = degToRad(deg);
      const morph = bodyFn(rad, bias, targetAngleRad, timeSec, mutedCorridorRad);
      const edgeTaper = Math.sin((i / outerSteps) * Math.PI);
      const r = meta.rOut + morph + activeBoost * (1.6 + 1.4 * edgeTaper);
      const cx = Math.cos(rad) * r;
      const cy = Math.sin(rad) * r;
      svgOuter.push({ x: SVG_CENTER + cx, y: SVG_CENTER + cy });
      canvasOuter.push({ x: CENTER + cx, y: CENTER + cy });
    }

    const svgInner = [];
    const canvasInner = [];
    for (let i = innerSteps; i >= 0; i--) {
      const deg = startDeg + (span * i) / innerSteps;
      const rad = degToRad(deg);
      const inMorph = computeInnerMorph(rad, bias, targetAngleRad, timeSec, innerScale);
      const r = meta.rIn + inMorph;
      const cx = Math.cos(rad) * r;
      const cy = Math.sin(rad) * r;
      svgInner.push({ x: SVG_CENTER + cx, y: SVG_CENTER + cy });
      canvasInner.push({ x: CENTER + cx, y: CENTER + cy });
    }

    const cmds = [`M ${svgOuter[0].x.toFixed(2)} ${svgOuter[0].y.toFixed(2)}`];
    appendOpenCatmullSvg(cmds, svgOuter);
    cmds.push(`L ${svgInner[0].x.toFixed(2)} ${svgInner[0].y.toFixed(2)}`);
    appendOpenCatmullSvg(cmds, svgInner);
    cmds.push('Z');

    return {
      d: cmds.join(' '),
      canvasOuter,
      canvasInner,
      isActive: activeBoost > 0,
      startDeg,
      endDeg,
      outerSteps,
    };
  }

  function isAngleCoveredBySectors(degNorm, sectorSpecs) {
    if (!sectorSpecs.length) return true;
    for (const s of sectorSpecs) {
      const a0 = ((s.a0 + s.gap / 2) % 360 + 360) % 360;
      const a1 = ((s.a1 - s.gap / 2) % 360 + 360) % 360;
      if (a0 <= a1) {
        if (degNorm >= a0 && degNorm <= a1) return true;
      } else {
        if (degNorm >= a0 || degNorm <= a1) return true;
      }
    }
    return false;
  }

  function sectorIndexForAngle(angleRad, sectorSpecs) {
    const degNorm = ((((angleRad * 180) / Math.PI + 90) % 360) + 360) % 360;
    if (!sectorSpecs.length) return Math.floor(degNorm / 30);
    for (let i = 0; i < sectorSpecs.length; i++) {
      const s = sectorSpecs[i];
      const a0 = ((s.a0 % 360) + 360) % 360;
      const a1 = ((s.a1 % 360) + 360) % 360;
      if (s.a1 - s.a0 >= 359.9) return i;
      if (a0 <= a1 ? degNorm >= a0 && degNorm < a1 : degNorm >= a0 || degNorm < a1) return i;
    }
    return -1;
  }

  function createGradientEl(doc, id, attrs, stops) {
    const g = doc.createElementNS(SVG_NS, 'radialGradient');
    g.setAttribute('id', id);
    for (const [k, v] of Object.entries(attrs)) {
      g.setAttribute(k, v);
    }
    for (const st of stops) {
      const s = doc.createElementNS(SVG_NS, 'stop');
      s.setAttribute('offset', st.offset);
      s.setAttribute('stop-color', st.color);
      if (st.opacity !== undefined) s.setAttribute('stop-opacity', String(st.opacity));
      g.appendChild(s);
    }
    return g;
  }

  const STAGE_FILL_VARS = Object.freeze([
    '--aw-sw-sector-fill',
    '--aw-sw-sector-empty-fill',
    '--aw-sw-sector-active-fill',
    '--aw-sw-hub-fill',
    '--aw-sw-hub-active-fill',
  ]);

  function syncSvgMaterialDefs(doc, svg, stageEl, uid, palKey, pal) {
    if (!svg) return;
    if (svg.getAttribute('data-aw-sw-pal') === palKey && svg.querySelector('.aw-sw-defs')) return;
    svg.setAttribute('data-aw-sw-pal', palKey);
    svg.querySelector('.aw-sw-defs')?.remove();

    const defs = doc.createElementNS(SVG_NS, 'defs');
    defs.setAttribute('class', 'aw-sw-defs');

    const ids = {
      dome: `aw-sw-dome-${uid}`,
      empty: `aw-sw-empty-${uid}`,
      active: `aw-sw-active-${uid}`,
      hub: `aw-sw-hub-${uid}`,
      hubActive: `aw-sw-hub-act-${uid}`,
    };

    const domeAttrs = {
      gradientUnits: 'userSpaceOnUse',
      cx: String(SVG_CENTER),
      cy: String(SVG_CENTER),
      r: '158',
      fx: String(SVG_CENTER - 26),
      fy: String(SVG_CENTER - 30),
    };
    const hubAttrs = {
      cx: '50%',
      cy: '50%',
      r: '56%',
      fx: '34%',
      fy: '28%',
    };

    defs.appendChild(
      createGradientEl(doc, ids.dome, domeAttrs, [
        { offset: '18%', color: pal.domeStops[0] },
        { offset: '64%', color: pal.domeStops[1] },
        { offset: '100%', color: pal.domeStops[2] },
      ])
    );
    defs.appendChild(
      createGradientEl(doc, ids.empty, domeAttrs, [
        { offset: '18%', color: pal.emptyDomeStops[0] },
        { offset: '66%', color: pal.emptyDomeStops[1] },
        { offset: '100%', color: pal.emptyDomeStops[2] },
      ])
    );
    defs.appendChild(
      createGradientEl(doc, ids.active, domeAttrs, [
        { offset: '16%', color: pal.activeDomeStops[0] },
        { offset: '62%', color: pal.activeDomeStops[1] },
        { offset: '100%', color: pal.activeDomeStops[2] },
      ])
    );
    defs.appendChild(
      createGradientEl(doc, ids.hub, hubAttrs, [
        { offset: '0%', color: pal.hubStops[0] },
        { offset: '62%', color: pal.hubStops[1] },
        { offset: '100%', color: pal.hubStops[2] },
      ])
    );
    defs.appendChild(
      createGradientEl(doc, ids.hubActive, hubAttrs, [
        { offset: '0%', color: pal.hubActiveStops[0] },
        { offset: '60%', color: pal.hubActiveStops[1] },
        { offset: '100%', color: pal.hubActiveStops[2] },
      ])
    );

    if (svg.firstChild) svg.insertBefore(defs, svg.firstChild);
    else svg.appendChild(defs);

    stageEl.style.setProperty('--aw-sw-sector-fill', `url(#${ids.dome})`);
    stageEl.style.setProperty('--aw-sw-sector-empty-fill', `url(#${ids.empty})`);
    stageEl.style.setProperty('--aw-sw-sector-active-fill', `url(#${ids.active})`);
    stageEl.style.setProperty('--aw-sw-hub-fill', `url(#${ids.hub})`);
    stageEl.style.setProperty('--aw-sw-hub-active-fill', `url(#${ids.hubActive})`);
  }

  function collectSectorSpecs(svg, fallbackInner, fallbackOuter) {
    if (!svg) return [];
    const list = [];
    const nodes = svg.querySelectorAll('.aw-wheel-sector');
    for (const el of nodes) {
      const a0 = Number(el.getAttribute('data-aw-a0'));
      const a1 = Number(el.getAttribute('data-aw-a1'));
      if (!Number.isFinite(a0) || !Number.isFinite(a1) || a1 <= a0) continue;
      const gap = Number(el.getAttribute('data-aw-gap'));
      const rIn = Number(el.getAttribute('data-aw-rin'));
      const rOut = Number(el.getAttribute('data-aw-rout'));
      list.push({
        el,
        a0,
        a1,
        gap: Number.isFinite(gap) ? gap : 2.0,
        rIn: Number.isFinite(rIn) ? rIn : fallbackInner + 6,
        rOut: Number.isFinite(rOut) ? rOut : fallbackOuter,
        origD: el.getAttribute('d') || '',
      });
    }
    return list;
  }

  /**
   * Fills one annular sheet between an outer wave contour and the wheel cutout (evenodd, so the wheel
   * body and its notches stay open), then strokes ONLY the outer crest line.
   */
  function drawAnnularSheet(ctx, outerPts, cutoutPts, fill, stroke, strokeWidth, opts = {}) {
    const pal = opts.pal;
    ctx.save();
    ctx.beginPath();
    traceClosedSmoothPath(ctx, outerPts, false);
    traceClosedSmoothPath(ctx, cutoutPts, true);
    if (opts.shadowAlpha > 0 && opts.full && pal) {
      ctx.shadowColor = pal.isLight
        ? rgba(pal.chassisRgb, opts.shadowAlpha * 0.48)
        : rgba(pal.chassisRgb, opts.shadowAlpha);
      ctx.shadowBlur = pal.isLight ? 8 : 11;
      ctx.shadowOffsetY = 1;
    }
    ctx.fillStyle = fill;
    ctx.fill('evenodd');
    ctx.restore();

    if (stroke && strokeWidth > 0) {
      ctx.save();
      ctx.beginPath();
      traceClosedSmoothPath(ctx, outerPts, false);
      if (opts.dash) {
        ctx.setLineDash(opts.dash);
        ctx.lineDashOffset = opts.dashOffset || 0;
      }
      ctx.lineCap = 'round';
      ctx.strokeStyle = stroke;
      ctx.lineWidth = strokeWidth;
      ctx.stroke();
      ctx.restore();
    }
  }

  function dirGradient(ctx, gx, gy, rFrom, rTo, stops) {
    const g = ctx.createLinearGradient(CENTER - gx * rFrom, CENTER - gy * rFrom, CENTER + gx * rTo, CENTER + gy * rTo);
    for (const [o, c] of stops) g.addColorStop(o, c);
    return g;
  }

  // ─────────────────────────────── Effect: 音浪圆球 (soundwave) ───────────────────────────────
  function drawSoundwaveBack(F) {
    const { ctx, pal, bias, targetAngleRad, timeSec, mutedCorridorRad, full, rOuter, gradDirX, gradDirY } = F;
    const ringSamples = full ? 96 : 64;
    const innerCutoutPts = [];
    const ribbon1Pts = [];
    const ribbon2Pts = [];
    const ribbon3Pts = [];

    for (let i = 0; i < ringSamples; i++) {
      const rad = (i / ringSamples) * TWO_PI;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const bodyMorph = computeBodyMorph(rad, bias, targetAngleRad, timeSec, mutedCorridorRad);
      const duck = corridorDuckFactor(rad, mutedCorridorRad, 0.36);

      const rCut = rOuter + bodyMorph - 1.6;
      innerCutoutPts.push({ x: CENTER + ux * rCut, y: CENTER + uy * rCut });

      const cosDiff = bias > 0.01 ? Math.cos(rad - targetAngleRad) : 0;
      const dirLobe = cosDiff > 0 ? Math.pow(cosDiff, 1.85) : 0;
      const dirFocus = cosDiff > 0 ? Math.pow(cosDiff, 4.4) : 0;
      const headroom = Math.max(2.0, MAX_OUTER_CREST_PX - bodyMorph);

      // Ribbon 1: Sweeping organic 3-lobe fluid crest, soft-saturated via tanh so full lean
      // NEVER flat-clips into a plateau and always keeps musical peaks & valleys.
      const s1 = Math.sin(rad * 1.5 + timeSec * 1.05);
      const s1b = Math.sin(rad * 2.5 - timeSec * 1.45 + 0.6);
      const idleR1 = 1.1 + 5.0 * (s1 * s1) + 2.0 * (s1b * s1b);
      const osc1 = 0.56 + 0.28 * Math.sin(rad * 6 - timeSec * 4.6) + 0.16 * Math.cos(rad * 11 + timeSec * 6.4);
      const drive1 = bias * (0.72 * dirLobe + 0.96 * dirFocus) * Math.max(0.28, osc1) * duck;
      const rawR1 = idleR1 * (1 - 0.58 * bias * (cosDiff < 0 ? 1 : 0.35)) + headroom * 1.08 * Math.tanh(drive1 * 1.35);
      const r1Off = bodyMorph + clamp(headroom * Math.tanh(rawR1 / Math.max(4, headroom * 0.92)), 0.4, headroom);
      ribbon1Pts.push({ x: CENTER + ux * (rOuter + r1Off), y: CENTER + uy * (rOuter + r1Off) });
      if (r1Off > F.stats.maxRenderedHeight) F.stats.maxRenderedHeight = r1Off;

      if (!full) continue; // Lite: single-pass primary ribbon only

      // Ribbon 2: Counter-phase braiding wave with distinct secondary peaks
      const s2 = Math.sin(rad * 2.0 - timeSec * 1.35 + 1.15);
      const s2b = Math.cos(rad * 3.5 + timeSec * 1.95);
      const idleR2 = 0.8 + 4.3 * (s2 * s2) + 1.7 * (s2b * s2b);
      const osc2 = 0.5 + 0.32 * Math.cos(rad * 8 + timeSec * 6.0) + 0.18 * Math.sin(rad * 14 - timeSec * 8.4);
      const drive2 = bias * (0.64 * dirLobe + 1.05 * dirFocus) * Math.max(0.22, osc2) * duck;
      const rawR2 = idleR2 * (1 - 0.52 * bias * (cosDiff < 0 ? 1 : 0.3)) + headroom * 1.04 * Math.tanh(drive2 * 1.3);
      const r2Off = bodyMorph + clamp(headroom * Math.tanh(rawR2 / Math.max(4, headroom * 0.94)), 0.3, headroom - 0.3);
      ribbon2Pts.push({ x: CENTER + ux * (rOuter + r2Off), y: CENTER + uy * (rOuter + r2Off) });

      // Ribbon 3: High-harmonic crest ribbon dancing in sharp musical peaks on the aimed hemisphere
      const barRes = computeBarHeight(rad, bias, targetAngleRad, timeSec, mutedCorridorRad);
      const s3 = Math.sin(rad * 3.0 + timeSec * 2.1 + 2.0);
      const idleR3 = 0.45 + 2.7 * (s3 * s3);
      const osc3 = 0.44 + 0.36 * Math.sin(rad * 12 - timeSec * 7.8) + 0.2 * Math.cos(rad * 19 + timeSec * 10.6);
      const drive3 = bias * (0.5 * dirLobe + 1.12 * dirFocus) * Math.max(0.16, osc3) * duck;
      const rawR3 = idleR3 * (1 - 0.45 * bias) + Math.max(headroom * Math.tanh(drive3 * 1.28), barRes.energy * headroom * 0.86 * duck);
      const r3Off = bodyMorph + clamp(headroom * Math.tanh(rawR3 / Math.max(4, headroom * 0.96)), 0.2, headroom - 0.4);
      ribbon3Pts.push({ x: CENTER + ux * (rOuter + r3Off), y: CENTER + uy * (rOuter + r3Off) });
    }
    F.innerCutoutPts = innerCutoutPts;

    // B1. Deep Primary Liquid Wave Sheet (rich silhouette contrast over bright white/gray code editors)
    const g1 = pal.isLight
      ? dirGradient(ctx, gradDirX, gradDirY, rOuter + 18, rOuter + 20, [
          [0, rgba(pal.baseRgb, 0.24 + bias * 0.06)],
          [0.55, rgba(pal.midRgb, 0.38 + bias * 0.14)],
          [1, rgba(pal.peakRgb, 0.52 + bias * 0.26)],
        ])
      : dirGradient(ctx, gradDirX, gradDirY, rOuter + 18, rOuter + 20, [
          [0, rgba(pal.underWaveRgb, 0.76 + bias * 0.1)],
          [0.55, `rgba(${mixRgb(pal.underWaveRgb, pal.baseRgb, 0.56)}, ${(0.84 + bias * 0.1).toFixed(3)})`],
          [1, `rgba(${mixRgb(pal.baseRgb, pal.peakRgb, 0.25 + bias * 0.72)}, ${(0.9 + bias * 0.08).toFixed(3)})`],
        ]);
    const s1Grad = dirGradient(ctx, gradDirX, gradDirY, rOuter + 20, rOuter + 20, [
      [0, rgba(pal.baseRgb, pal.idleAlpha * 0.78)],
      [0.58, rgba(pal.midRgb, 0.8 + bias * 0.14)],
      [1, `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.16 + bias * 0.42)}, ${(0.9 + bias * 0.08).toFixed(3)})`],
    ]);
    drawAnnularSheet(ctx, ribbon1Pts, innerCutoutPts, g1, s1Grad, 1.55 + bias * 0.45, { pal, full, shadowAlpha: 0.68 });

    if (full) {
      // B2. Counter-Phase Braiding Liquid Ribbon
      const g2 = pal.isLight
        ? dirGradient(ctx, gradDirX, gradDirY, rOuter + 14, rOuter + 20, [
            [0, rgba(pal.midRgb, 0.22)],
            [1, rgba(pal.peakRgb, 0.38 + bias * 0.28)],
          ])
        : dirGradient(ctx, gradDirX, gradDirY, rOuter + 14, rOuter + 20, [
            [0, rgba(pal.baseRgb, 0.42 + bias * 0.12)],
            [0.55, rgba(pal.midRgb, 0.48 + bias * 0.16)],
            [1, `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.22 + bias * 0.35)}, ${(0.64 + bias * 0.26).toFixed(3)})`],
          ]);
      drawAnnularSheet(
        ctx,
        ribbon2Pts,
        innerCutoutPts,
        g2,
        `rgba(${mixRgb(pal.midRgb, pal.peakRgb, 0.2 + bias * 0.68)}, ${(0.66 + bias * 0.26).toFixed(3)})`,
        1.25 + bias * 0.35,
        { pal, full, shadowAlpha: 0.38 }
      );

      // B3. High-Harmonic Energized Shimmer Crest (pops dramatically on leaned hemisphere)
      const g3 = dirGradient(ctx, gradDirX, gradDirY, rOuter + 10, rOuter + 20, [
        [0, rgba(pal.baseRgb, 0.08)],
        [0.6, rgba(pal.midRgb, 0.22 + bias * 0.22)],
        [1, `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.45)}, ${(0.36 + bias * 0.44).toFixed(3)})`],
      ]);
      drawAnnularSheet(
        ctx,
        ribbon3Pts,
        innerCutoutPts,
        g3,
        `rgba(${mixRgb(pal.midRgb, pal.specRgb, 0.32 + bias * 0.45)}, ${(0.44 + bias * 0.44).toFixed(3)})`,
        1.05 + bias * 0.35,
        { pal, full, shadowAlpha: 0 }
      );
    }

    // B4. Musical Directional Spectrum Peaks (serene on back side, dense & surging on leaned side)
    const totalSlots = full ? 144 : 72;
    ctx.save();
    ctx.lineCap = 'round';
    for (let s = 0; s < totalSlots; s++) {
      const isSubBar = full && (s & 1) === 1;
      const angleRad = (s / totalSlots) * TWO_PI;
      const evalRes = computeBarHeight(angleRad, bias, targetAngleRad, timeSec + (isSubBar ? 0.14 : 0), mutedCorridorRad);

      if (isSubBar && evalRes.lobe * bias < 0.14) continue;

      const heightScale = isSubBar ? clamp((evalRes.lobe * bias - 0.1) * 1.4, 0, 0.9) : 1;
      const barH = clamp(evalRes.height * heightScale, 1.1, MAX_OUTER_CREST_PX);

      const cosSide = Math.cos(angleRad - targetAngleRad);
      if (cosSide > 0.5) F.stats.leanedSideCount++;
      if (cosSide < -0.5 && barH > F.stats.oppositeSideMax) F.stats.oppositeSideMax = barH;
      if (barH > F.stats.maxRenderedHeight) F.stats.maxRenderedHeight = barH;

      const degNorm = ((((angleRad * 180) / Math.PI + 90) % 360) + 360) % 360;
      const onSector = isAngleCoveredBySectors(degNorm, F.sectorSpecs);
      if (!onSector && evalRes.energy < 0.25) continue;

      const bodyM = computeBodyMorph(angleRad, bias, targetAngleRad, timeSec, mutedCorridorRad);
      const crestProjection = barH - bodyM;
      if (bias < 0.08 && crestProjection < 1.35) continue;
      if (bias >= 0.08 && evalRes.energy < 0.12) continue;

      const ux = Math.cos(angleRad);
      const uy = Math.sin(angleRad);
      const rStart = rOuter + bodyM - 0.6;
      const rTip = rOuter + clamp(Math.max(bodyM + 2.2, barH), bodyM + 1.5, MAX_OUTER_CREST_PX);
      const x0 = CENTER + ux * rStart;
      const y0 = CENTER + uy * rStart;
      const x1 = CENTER + ux * rTip;
      const y1 = CENTER + uy * rTip;
      const alpha = clamp(0.42 + evalRes.energy * 0.56, 0.38, 0.98) * (isSubBar ? 0.84 : 1);

      if (full) {
        const barGrad = ctx.createLinearGradient(x0, y0, x1, y1);
        barGrad.addColorStop(0, rgba(pal.baseRgb, alpha * 0.42));
        barGrad.addColorStop(0.55, `rgba(${mixRgb3(pal.baseRgb, pal.midRgb, pal.peakRgb, evalRes.energy)}, ${alpha.toFixed(3)})`);
        barGrad.addColorStop(1, `rgba(${mixRgb(pal.peakRgb, pal.specRgb, clamp(evalRes.energy * 1.1, 0, 1))}, ${Math.min(1, alpha + 0.08).toFixed(3)})`);
        ctx.strokeStyle = barGrad;
      } else {
        ctx.strokeStyle = `rgba(${mixRgb3(pal.baseRgb, pal.midRgb, pal.peakRgb, evalRes.energy)}, ${alpha.toFixed(3)})`;
      }
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineWidth = isSubBar ? 1.7 : 2.25 + evalRes.energy * 0.7;
      ctx.stroke();

      if (full && !isSubBar && evalRes.energy > 0.34) {
        const beadR = 1.2 + evalRes.energy * 0.85;
        ctx.beginPath();
        ctx.arc(CENTER + ux * (rTip + 2.3), CENTER + uy * (rTip + 2.3), beadR, 0, TWO_PI);
        ctx.fillStyle = `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.58)}, ${(0.76 + evalRes.energy * 0.22).toFixed(3)})`;
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function drawSoundwaveInner(F) {
    const { fxCtx, pal, bias, targetAngleRad, timeSec, full, rInner, rOuter } = F;
    const rings = full ? 3 : 2;
    const steps = full ? 72 : 48;
    for (let w = 0; w < rings; w++) {
      const phase = (timeSec * 0.4 + w / rings) % 1;
      const waveR = rInner + 11 + phase * (rOuter - rInner - 15);
      const fade = Math.sin(phase * Math.PI);
      const ringAlpha = fade * (pal.isLight ? 0.24 + bias * 0.14 : 0.22 + bias * 0.2);
      fxCtx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const rad = (i / steps) * TWO_PI;
        const localPull = bias > 0.02 ? Math.max(0, Math.cos(rad - targetAngleRad)) : 0;
        const rr = waveR + 1.5 * Math.sin(rad * 4 - timeSec * 2.4 + w) + bias * localPull * 3.6;
        const x = CENTER + Math.cos(rad) * rr;
        const y = CENTER + Math.sin(rad) * rr;
        if (i === 0) fxCtx.moveTo(x, y);
        else fxCtx.lineTo(x, y);
      }
      fxCtx.closePath();
      fxCtx.strokeStyle = `rgba(${mixRgb(pal.baseRgb, pal.peakRgb, bias * 0.5)}, ${ringAlpha.toFixed(3)})`;
      fxCtx.lineWidth = 1.15;
      fxCtx.stroke();
    }
  }

  // ─────────────────────────────── Effect: 潮汐涨落 (tide) ───────────────────────────────
  function tideLayerOffset(rad, k, layer, bodyMorph, duck, timeSec) {
    const headroom = Math.max(2.0, MAX_OUTER_CREST_PX - bodyMorph);
    const bk = layer.bias;
    const c = bk > 0.01 ? Math.cos(rad - layer.angle) : 0;
    const near = bk > 0.01 ? Math.pow((1 + c) / 2, 2.4 + 0.9 * k) : 0;
    const w1 = 0.5 + 0.5 * Math.sin(rad * 2 - timeSec * (0.55 + 0.15 * k) + k * 1.7);
    const w2 = 0.5 + 0.5 * Math.sin(rad * 5 + timeSec * 0.9 + k);
    const idle = 0.9 + 0.7 * k + 1.3 * w1 + 0.6 * w2;
    // Gentle swells sliding along each sheet's crest, a little taller where the tide gathers
    const swellWave = (0.5 + 0.5 * Math.sin(rad * 9 - timeSec * 1.6 + k * 1.2)) * (0.5 + 1.8 * near * bk);
    const shimmer = 0.93 + 0.07 * Math.sin(rad * 7 - timeSec * 1.8 + k * 2);
    const lift = headroom * (0.32 + 0.34 * k) * Math.tanh(1.7 * bk * near * duck) * shimmer;
    const off = bodyMorph + clamp(idle * (1 - 0.35 * bk) + swellWave + lift, 0.5 + k * 0.6, headroom - 0.2 * (2 - k));
    return { off: Math.min(MAX_OUTER_CREST_PX, off), near };
  }

  function drawTideBack(F) {
    const { ctx, pal, bias, targetAngleRad, timeSec, mutedCorridorRad, full, rOuter, gradDirX, gradDirY, tideLayers } = F;
    const ringSamples = full ? 96 : 60;
    const layerCount = full ? 3 : 2;
    const layerIdx = full ? [0, 1, 2] : [0, 2];
    const innerCutoutPts = [];
    const layerPts = layerIdx.map(() => []);
    const foam = [];

    for (let i = 0; i < ringSamples; i++) {
      const rad = (i / ringSamples) * TWO_PI;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const bodyMorph = computeTideMorph(rad, bias, targetAngleRad, timeSec, mutedCorridorRad);
      const duck = corridorDuckFactor(rad, mutedCorridorRad, 0.36);
      const rCut = rOuter + bodyMorph - 1.6;
      innerCutoutPts.push({ x: CENTER + ux * rCut, y: CENTER + uy * rCut });

      for (let j = 0; j < layerCount; j++) {
        const k = layerIdx[j];
        const res = tideLayerOffset(rad, k, tideLayers[k], bodyMorph, duck, timeSec);
        layerPts[j].push({ x: CENTER + ux * (rOuter + res.off), y: CENTER + uy * (rOuter + res.off) });
        if (res.off > F.stats.maxRenderedHeight) F.stats.maxRenderedHeight = res.off;
        if (j === layerCount - 1) {
          const cosSide = Math.cos(rad - targetAngleRad);
          if (cosSide > 0.5 && res.near * bias > 0.25) F.stats.leanedSideCount++;
          if (cosSide < -0.5 && res.off > F.stats.oppositeSideMax) F.stats.oppositeSideMax = res.off;
        }
        if (full && k === 0 && i % 6 === 0 && res.near * tideLayers[0].bias > 0.42) {
          foam.push({ rad, r: rOuter + Math.min(MAX_OUTER_CREST_PX - 1, res.off + 1.8), e: res.near * tideLayers[0].bias });
        }
      }
    }
    F.innerCutoutPts = innerCutoutPts;

    // Sheets: outermost (tallest, most lagging, faintest) first; inner dense water on top.
    for (let j = layerCount - 1; j >= 0; j--) {
      const k = layerIdx[j];
      const lb = tideLayers[k].bias;
      const depth = 1 - k / 2; // 1 = innermost dense water, 0 = outermost thin veil
      const fill = pal.isLight
        ? dirGradient(ctx, gradDirX, gradDirY, rOuter + 16, rOuter + 20, [
            [0, rgba(pal.baseRgb, 0.14 + 0.16 * depth)],
            [0.6, rgba(pal.midRgb, 0.22 + 0.22 * depth + lb * 0.1)],
            [1, rgba(pal.peakRgb, 0.3 + 0.28 * depth + lb * 0.18)],
          ])
        : dirGradient(ctx, gradDirX, gradDirY, rOuter + 16, rOuter + 20, [
            [0, rgba(pal.underWaveRgb, 0.42 + 0.44 * depth)],
            [0.6, `rgba(${mixRgb(pal.underWaveRgb, pal.baseRgb, 0.45 + 0.3 * (1 - depth))}, ${(0.46 + 0.42 * depth + lb * 0.08).toFixed(3)})`],
            [1, `rgba(${mixRgb(pal.baseRgb, pal.midRgb, 0.35 + lb * 0.55)}, ${(0.52 + 0.42 * depth + lb * 0.06).toFixed(3)})`],
          ]);
      const strokeA = pal.isLight ? 0.62 + 0.3 * depth + lb * 0.08 : 0.55 + 0.35 * depth + lb * 0.1;
      const stroke = `rgba(${mixRgb(pal.midRgb, k === 2 ? pal.specRgb : pal.peakRgb, pal.isLight ? 0.6 : 0.22 + lb * 0.55)}, ${strokeA.toFixed(3)})`;
      drawAnnularSheet(ctx, layerPts[j], innerCutoutPts, fill, stroke, k === 0 ? 1.6 + lb * 0.4 : k === 1 ? 1.2 : 1.15, {
        pal,
        full,
        shadowAlpha: k === 0 ? 0.5 : 0,
        // The outermost veil carries a slowly drifting foam line instead of a solid crest.
        dash: k === 2 ? [2.4, 4.2] : null,
        dashOffset: -timeSec * 5.5,
      });
    }

    if (full) {
      for (const f of foam) {
        ctx.beginPath();
        ctx.arc(CENTER + Math.cos(f.rad) * f.r, CENTER + Math.sin(f.rad) * f.r, 0.75 + f.e * 0.6, 0, TWO_PI);
        ctx.fillStyle = `rgba(${mixRgb(pal.midRgb, pal.specRgb, pal.isLight ? 0.1 : 0.6)}, ${(0.4 + f.e * 0.45).toFixed(3)})`;
        ctx.fill();
      }
    }

    // Moon bead riding the outermost swell, trailing the cursor with the heaviest lag.
    const moonLayer = tideLayers[2];
    const moonAlpha = smoothstep(0.08, 0.42, moonLayer.bias);
    if (moonAlpha > 0.01) {
      const rad = moonLayer.angle;
      const bodyMorph = computeTideMorph(rad, bias, targetAngleRad, timeSec, mutedCorridorRad);
      const duck = corridorDuckFactor(rad, mutedCorridorRad, 0.36);
      const res = tideLayerOffset(rad, 2, moonLayer, bodyMorph, duck, timeSec);
      const moonR = 3.2;
      const rr = rOuter + clamp(res.off - 1.2, moonR + 0.5, MAX_OUTER_CREST_PX - moonR);
      const mx = CENTER + Math.cos(rad) * rr;
      const my = CENTER + Math.sin(rad) * rr;
      if (full) {
        const halo = ctx.createRadialGradient(mx, my, 0, mx, my, 9);
        halo.addColorStop(0, rgba(pal.isLight ? pal.midRgb : pal.specRgb, 0.42 * moonAlpha));
        halo.addColorStop(1, rgba(pal.isLight ? pal.midRgb : pal.specRgb, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(mx, my, 9, 0, TWO_PI);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(mx, my, moonR, 0, TWO_PI);
      ctx.fillStyle = pal.isLight
        ? `rgba(${mixRgb(pal.peakRgb, pal.baseRgb, 0.2)}, ${(0.92 * moonAlpha).toFixed(3)})`
        : `rgba(${mixRgb(pal.specRgb, pal.peakRgb, 0.25)}, ${(0.95 * moonAlpha).toFixed(3)})`;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = pal.isLight ? rgba([255, 255, 255], 0.9 * moonAlpha) : rgba(pal.chassisRgb, 0.55 * moonAlpha);
      ctx.stroke();
      if (moonR + rr - rOuter > F.stats.maxRenderedHeight) F.stats.maxRenderedHeight = Math.min(MAX_OUTER_CREST_PX, rr - rOuter + moonR);
    }
  }

  function drawTideInner(F) {
    const { fxCtx, pal, timeSec, full, rInner, rOuter, tideLayers } = F;
    const lead = tideLayers[0];
    // Eccentric pools: rings centered slightly toward the cursor so water visibly gathers on the aimed side.
    const ecx = CENTER + Math.cos(lead.angle) * lead.bias * 14;
    const ecy = CENTER + Math.sin(lead.angle) * lead.bias * 14;
    const rings = full ? 3 : 2;
    for (let w = 0; w < rings; w++) {
      const phase = (timeSec * 0.16 + w / rings) % 1;
      const breathe = 0.5 - 0.5 * Math.cos(phase * TWO_PI);
      const rr = rInner + 14 + breathe * (rOuter - rInner - 22) * 0.5 + w * ((rOuter - rInner - 22) / (rings + 0.5));
      const alpha = (0.35 + 0.65 * Math.sin(phase * Math.PI)) * (pal.isLight ? 0.2 + lead.bias * 0.12 : 0.18 + lead.bias * 0.16);
      fxCtx.beginPath();
      fxCtx.arc(ecx, ecy, rr, 0, TWO_PI);
      fxCtx.strokeStyle = `rgba(${mixRgb(pal.baseRgb, pal.midRgb, 0.4 + lead.bias * 0.4)}, ${alpha.toFixed(3)})`;
      fxCtx.lineWidth = 1.1;
      fxCtx.stroke();
    }
  }

  // ─────────────────────────────── Effect: 琴弦拨响 (strings) ───────────────────────────────
  const STRING_FRACTIONS = Object.freeze([0.1, 0.36, 0.62, 0.88]);

  // Strings rest packed tightly against the rim like a wound bundle (never a detached outer ring) and
  // fan out across the full crest headroom only where the cursor leans.
  function stringLean(rad, bias, targetAngleRad, duck) {
    if (bias <= 0.01) return 0;
    const c = Math.cos(rad - targetAngleRad);
    return smoothstep(0, 1, bias * Math.pow((1 + c) / 2, 2.4) * duck);
  }

  function stringRest(k, bodyMorph, lean) {
    const headroom = Math.max(2.0, MAX_OUTER_CREST_PX - bodyMorph);
    const spread = 0.3 + 0.7 * lean;
    return bodyMorph + 1.3 + STRING_FRACTIONS[k] * (headroom - 1.3) * spread;
  }

  function drawStringsBack(F) {
    const { ctx, pal, bias, targetAngleRad, timeSec, mutedCorridorRad, full, rOuter, gradDirX, gradDirY, pluckField } = F;
    const ringSamples = full ? 120 : 72;
    const stringIdx = full ? [0, 1, 2, 3] : [0, 2, 3];
    const nStr = stringIdx.length;
    const innerCutoutPts = [];
    const strPts = stringIdx.map(() => []);
    let pickInfo = null;

    for (let i = 0; i < ringSamples; i++) {
      const rad = (i / ringSamples) * TWO_PI;
      const ux = Math.cos(rad);
      const uy = Math.sin(rad);
      const vib0 = pluckField(rad, timeSec, 0);
      const bodyMorph = computeStringMorph(rad, bias, targetAngleRad, timeSec, mutedCorridorRad, vib0);
      const duck = corridorDuckFactor(rad, mutedCorridorRad, 0.3);
      const rCut = rOuter + bodyMorph - 1.6;
      innerCutoutPts.push({ x: CENTER + ux * rCut, y: CENTER + uy * rCut });

      const c = bias > 0.01 ? Math.cos(rad - targetAngleRad) : 0;
      const cp = c > 0 ? c : 0;
      const lean = stringLean(rad, bias, targetAngleRad, duck);
      let prev = bodyMorph + 0.4;
      for (let j = 0; j < nStr; j++) {
        const k = stringIdx[j];
        const rest = stringRest(k, bodyMorph, lean);
        const bow = bias * duck * Math.pow(cp, 2.2) * (0.8 + 0.6 * k);
        const hum = bias * duck * Math.pow(cp, 5) * 0.9 * Math.sin(rad * 22 - timeSec * 11 + k * 1.3);
        const vib = (k === 0 ? vib0 : pluckField(rad, timeSec, k)) * duck * (0.45 + 0.55 * lean + 0.25 * k);
        const idle = (0.18 + 0.2 * lean) * Math.sin(rad * (5 + k) + timeSec * (1.2 + 0.3 * k) + k);
        let off = rest + bow + hum + vib + idle;
        off = clamp(off, Math.max(bodyMorph + 0.8, prev + 0.9), MAX_OUTER_CREST_PX - 0.4);
        prev = off;
        strPts[j].push({ x: CENTER + ux * (rOuter + off), y: CENTER + uy * (rOuter + off) });
        if (off > F.stats.maxRenderedHeight) F.stats.maxRenderedHeight = off;
        if (j === nStr - 1) {
          if (c > 0.5 && bow + Math.abs(vib) + Math.abs(hum) > 0.6) F.stats.leanedSideCount++;
          if (c < -0.5 && off > F.stats.oppositeSideMax) F.stats.oppositeSideMax = off;
        }
      }
    }
    F.innerCutoutPts = innerCutoutPts;

    // Soundboard: a thin grounding sheet up to the first string so the silhouette reads on light panes.
    const boardFill = pal.isLight
      ? dirGradient(ctx, gradDirX, gradDirY, rOuter + 8, rOuter + 12, [
          [0, rgba(pal.baseRgb, 0.12)],
          [1, rgba(pal.midRgb, 0.2 + bias * 0.12)],
        ])
      : dirGradient(ctx, gradDirX, gradDirY, rOuter + 8, rOuter + 12, [
          [0, rgba(pal.underWaveRgb, 0.58)],
          [1, `rgba(${mixRgb(pal.underWaveRgb, pal.baseRgb, 0.45 + bias * 0.3)}, ${(0.62 + bias * 0.14).toFixed(3)})`],
        ]);
    drawAnnularSheet(ctx, strPts[0], innerCutoutPts, boardFill, null, 0, { pal, full, shadowAlpha: 0.42 });

    // Strings: outermost first. Full tier adds a soft under-stroke for crisp contrast on any pane.
    ctx.save();
    ctx.lineCap = 'round';
    for (let j = nStr - 1; j >= 0; j--) {
      const k = stringIdx[j];
      const width = [1.6, 1.35, 1.15, 0.95][k];
      if (full) {
        ctx.beginPath();
        traceClosedSmoothPath(ctx, strPts[j], false);
        ctx.strokeStyle = rgba(pal.chassisRgb, pal.isLight ? 0.1 : 0.42);
        ctx.lineWidth = width + 1.8;
        ctx.stroke();
      }
      const g = dirGradient(ctx, gradDirX, gradDirY, rOuter + 18, rOuter + 18, pal.isLight
        ? [
            [0, rgba(pal.baseRgb, 0.5 - 0.06 * k)],
            [0.6, rgba(pal.midRgb, 0.66 - 0.05 * k + bias * 0.12)],
            [1, rgba(pal.peakRgb, 0.8 - 0.04 * k + bias * 0.16)],
          ]
        : [
            [0, rgba(pal.baseRgb, 0.48 - 0.07 * k)],
            [0.6, rgba(pal.midRgb, 0.66 - 0.06 * k + bias * 0.16)],
            [1, `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.2 + bias * 0.4)}, ${(0.78 - 0.05 * k + bias * 0.2).toFixed(3)})`],
          ]);
      ctx.beginPath();
      traceClosedSmoothPath(ctx, strPts[j], false);
      ctx.strokeStyle = g;
      ctx.lineWidth = width + bias * 0.25;
      ctx.stroke();
    }
    ctx.restore();

    // Pick marker: a short luminous bridge crossing the strings exactly where the cursor leans.
    if (bias > 0.2) {
      const a = targetAngleRad;
      const duck = corridorDuckFactor(a, mutedCorridorRad, 0.3);
      const bodyMorph = computeStringMorph(a, bias, targetAngleRad, timeSec, mutedCorridorRad, pluckField(a, timeSec, 0));
      const lean = stringLean(a, bias, targetAngleRad, duck);
      const r0 = rOuter + stringRest(0, bodyMorph, lean) - 1.4;
      const r1 = rOuter + Math.min(MAX_OUTER_CREST_PX - 0.6, stringRest(3, bodyMorph, lean) + (0.8 + 1.8) * bias * duck + 1.4);
      const alpha = smoothstep(0.2, 0.6, bias) * duck;
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(CENTER + ux * r0, CENTER + uy * r0);
      ctx.lineTo(CENTER + ux * r1, CENTER + uy * r1);
      ctx.strokeStyle = pal.isLight
        ? rgba(pal.peakRgb, 0.82 * alpha)
        : `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.35)}, ${(0.9 * alpha).toFixed(3)})`;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.restore();
      pickInfo = { r1 };
    }

    // Pluck nodes: a bead blooms where a string was struck and fades with the ring-down.
    if (full) {
      for (const p of F.plucks) {
        const tau = timeSec - p.t0;
        if (tau < 0 || tau > 1.4) continue;
        const env = Math.exp(-tau * 2.6);
        const a = p.angle;
        const bodyMorph = computeStringMorph(a, bias, targetAngleRad, timeSec, mutedCorridorRad, 0);
        const lean = stringLean(a, bias, targetAngleRad, corridorDuckFactor(a, mutedCorridorRad, 0.3));
        const rr = rOuter + Math.min(MAX_OUTER_CREST_PX - 2.4, stringRest(3, bodyMorph, lean) + 1.2);
        ctx.beginPath();
        ctx.arc(CENTER + Math.cos(a) * rr, CENTER + Math.sin(a) * rr, 1.1 + env * 1.2, 0, TWO_PI);
        ctx.fillStyle = `rgba(${mixRgb(pal.peakRgb, pal.specRgb, pal.isLight ? 0 : 0.55)}, ${(0.85 * env).toFixed(3)})`;
        ctx.fill();
      }
    }
    return pickInfo;
  }

  function drawStringsInner(F) {
    const { fxCtx, pal, bias, targetAngleRad, timeSec, full, rInner, rOuter, pluckField } = F;
    // Sympathetic rosette strings inside the dome, quietly resonating with the outer strings.
    const radii = full ? [rInner + 18, rInner + 32, rInner + 46] : [rInner + 30];
    const steps = full ? 72 : 48;
    for (let j = 0; j < radii.length; j++) {
      if (radii[j] > rOuter - 8) continue;
      fxCtx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const rad = (i / steps) * TWO_PI;
        const c = bias > 0.01 ? Math.max(0, Math.cos(rad - targetAngleRad)) : 0;
        const rr = radii[j] + 0.4 * Math.sin(rad * (6 + j) + timeSec * 1.4) + bias * Math.pow(c, 3) * 1.6 + pluckField(rad, timeSec, j) * 0.35;
        const x = CENTER + Math.cos(rad) * rr;
        const y = CENTER + Math.sin(rad) * rr;
        if (i === 0) fxCtx.moveTo(x, y);
        else fxCtx.lineTo(x, y);
      }
      fxCtx.closePath();
      fxCtx.strokeStyle = `rgba(${mixRgb(pal.baseRgb, pal.midRgb, 0.5)}, ${((pal.isLight ? 0.2 : 0.17) + bias * 0.12).toFixed(3)})`;
      fxCtx.lineWidth = 0.95;
      fxCtx.stroke();
    }
  }

  function mountWheelSoundwave(stageEl, options = {}) {
    if (!stageEl) return null;
    const doc = options.document || stageEl.ownerDocument || document;
    const win = doc.defaultView || globalThis;
    const S = Shared || globalThis.AnchorWheelNavShared;

    const uid = mountSeq++;
    const rInner = Number(options.rInner) || 46;
    const rOuter = Number(options.rOuter) || 142;
    const svg = options.svgEl || stageEl.querySelector('.aw-wheel-svg');
    const sectorSpecs = collectSectorSpecs(svg, rInner, rOuter);
    const stageHadSoundwaveAttr = stageEl.getAttribute?.('data-aw-soundwave') === '1';

    stageEl.querySelector('.aw-soundwave-canvas')?.remove();
    stageEl.querySelector('.aw-soundwave-fx-canvas')?.remove();

    const makeCanvas = (className, zIndex) => {
      const c = S?.markNode ? S.markNode(doc.createElement('canvas')) : doc.createElement('canvas');
      c.className = className;
      c.setAttribute('aria-hidden', 'true');
      c.style.cssText = `position:absolute;left:50%;top:50%;width:${CANVAS_SIZE}px;height:${CANVAS_SIZE}px;transform:translate(-50%,-50%);pointer-events:none;z-index:${zIndex};`;
      return c;
    };

    const canvas = makeCanvas('aw-soundwave-canvas', 0);
    if (stageEl.firstChild) {
      stageEl.insertBefore(canvas, stageEl.firstChild);
    } else {
      stageEl.appendChild(canvas);
    }

    const fxCanvas = makeCanvas('aw-soundwave-fx-canvas', 2);
    const labelsEl = stageEl.querySelector('.aw-wheel-labels');
    if (labelsEl && labelsEl.parentNode === stageEl) {
      stageEl.insertBefore(fxCanvas, labelsEl);
    } else if (svg && svg.nextSibling) {
      stageEl.insertBefore(fxCanvas, svg.nextSibling);
    } else {
      stageEl.appendChild(fxCanvas);
    }

    let destroyed = false;
    let rafId = 0;
    let targetDx = 0;
    let targetDy = 0;
    let smoothDx = 0;
    let smoothDy = 0;
    let mutedDeg = null;
    let lastFrameMs = 0;
    let lastDrawMs = 0;
    let offApplied = false;
    let lastEffect = null;
    let effectOverride = null;
    let levelOverride = null;
    const startMs = Date.now();

    // Tide inertia layers (0 = leads with the cursor, 2 = heaviest lag carrying the moon)
    const tideVec = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
    // Strings pluck state
    let plucks = [];
    let pluckArmed = false;
    let pluckLastIdx = -1;

    const prefersReducedMotion = Boolean(win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

    function currentEffect() {
      if (effectOverride) return effectOverride;
      const fromGetter = typeof options.getEffectStyle === 'function' ? options.getEffectStyle() : null;
      return normalizeEffectId(fromGetter || options.effectStyle);
    }

    function currentLevel() {
      if (levelOverride) return levelOverride;
      const fromGetter = typeof options.getMotionLevel === 'function' ? options.getMotionLevel() : null;
      return normalizeMotionLevel(fromGetter || options.motionLevel, 'full');
    }

    function syncCanvasResolution(c, dpr) {
      const pxSize = Math.round(CANVAS_SIZE * dpr);
      if (c.width !== pxSize || c.height !== pxSize) {
        c.width = pxSize;
        c.height = pxSize;
      }
    }

    function restorePlainWheel() {
      for (const spec of sectorSpecs) {
        try {
          if (spec.origD) spec.el.setAttribute('d', spec.origD);
        } catch {}
      }
      try { svg?.querySelector?.('.aw-sw-defs')?.remove(); } catch {}
      try { svg?.removeAttribute?.('data-aw-sw-pal'); } catch {}
      try {
        for (const v of STAGE_FILL_VARS) stageEl.style.removeProperty(v);
      } catch {}
    }

    function applyOffState() {
      if (offApplied) return;
      offApplied = true;
      restorePlainWheel();
      try {
        canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
        fxCanvas.getContext('2d')?.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
      } catch {}
      canvas.style.display = 'none';
      fxCanvas.style.display = 'none';
      if (stageHadSoundwaveAttr) stageEl.setAttribute('data-aw-soundwave', '0');
      stageEl.setAttribute('data-aw-motion', 'off');
    }

    function leaveOffState(level) {
      if (stageEl.getAttribute('data-aw-motion') !== level) stageEl.setAttribute('data-aw-motion', level);
      if (!offApplied) return;
      offApplied = false;
      canvas.style.display = '';
      fxCanvas.style.display = '';
      if (stageHadSoundwaveAttr) stageEl.setAttribute('data-aw-soundwave', '1');
    }

    function resetEffectState() {
      plucks = [];
      pluckArmed = false;
      pluckLastIdx = -1;
      for (const v of tideVec) {
        v.x = smoothDx;
        v.y = smoothDy;
      }
    }

    function addPluck(angle, t0, amp, maxCount) {
      plucks.push({ angle, t0, amp: amp * corridorDuckFactor(angle, mutedDeg == null ? null : degToRad(mutedDeg), 0.3) });
      while (plucks.length > maxCount) plucks.shift();
    }

    function updatePlucks(bias, targetAngleRad, timeSec, full) {
      plucks = plucks.filter((p) => timeSec - p.t0 <= 2.4 && timeSec - p.t0 >= -0.5);
      const maxCount = full ? 5 : 3;
      if (bias >= 0.32) {
        const idx = sectorIndexForAngle(targetAngleRad, sectorSpecs);
        if (!pluckArmed) {
          addPluck(targetAngleRad, timeSec, 1.6 + 1.4 * bias, maxCount);
          pluckArmed = true;
          pluckLastIdx = idx;
        } else if (idx !== pluckLastIdx) {
          addPluck(targetAngleRad, timeSec, 2.2 + 1.6 * bias, maxCount);
          pluckLastIdx = idx;
        }
      } else if (bias < 0.18) {
        pluckArmed = false;
        pluckLastIdx = -1;
      }
    }

    function pluckField(rad, timeSec, k) {
      if (!plucks.length) return 0;
      let v = 0;
      for (const p of plucks) {
        const tau = timeSec - p.t0;
        if (tau < 0 || tau > 2.4) continue;
        const d = Math.abs(wrapAngle(rad - p.angle));
        const w = 0.22 + 0.9 * tau;
        const packet = Math.exp(-(d * d) / (w * w));
        if (packet < 0.004) continue;
        const env = Math.exp(-tau * 2.1);
        const osc = Math.cos(tau * 34 + k * 0.9) * Math.cos(d * 9 - tau * 6);
        v += p.amp * env * packet * osc * (1 - 0.12 * k);
      }
      return clamp(v, -4.2, 4.2);
    }

    function drawFrame(explicitTimeSec = null, instantFollow = false, overrides = null) {
      if (destroyed || !canvas.isConnected) return null;
      const effect = overrides?.effect ? normalizeEffectId(overrides.effect) : currentEffect();
      const level = overrides?.level ? normalizeMotionLevel(overrides.level, 'full') : currentLevel();
      if (level === 'off') {
        applyOffState();
        return {
          bias: 0,
          maxRenderedHeight: 0,
          leanedSideCount: 0,
          oppositeSideMax: 0,
          ceilingPx: MAX_OUTER_CREST_PX,
          morphedSectorCount: 0,
          effect,
          level,
        };
      }
      leaveOffState(level);
      const full = level === 'full';
      if (stageEl.getAttribute('data-aw-effect') !== effect) stageEl.setAttribute('data-aw-effect', effect);
      if (effect !== lastEffect) {
        lastEffect = effect;
        resetEffectState();
      }

      const dpr = Math.min(full ? 2 : 1.5, Number(win?.devicePixelRatio) || 1);
      syncCanvasResolution(canvas, dpr);
      syncCanvasResolution(fxCanvas, dpr);
      const ctx = canvas.getContext('2d');
      const fxCtx = fxCanvas.getContext('2d');
      if (!ctx) return null;

      const nowMs = Date.now();
      const dtMs = lastFrameMs ? clamp(nowMs - lastFrameMs, 4, 100) : 16.67;
      lastFrameMs = nowMs;
      const frames = dtMs / 16.67;

      if (instantFollow) {
        smoothDx = targetDx;
        smoothDy = targetDy;
        for (const v of tideVec) {
          v.x = targetDx;
          v.y = targetDy;
        }
      } else {
        const k0 = 1 - Math.pow(0.78, frames);
        smoothDx += (targetDx - smoothDx) * k0;
        smoothDy += (targetDy - smoothDy) * k0;
        if (effect === 'tide') {
          tideVec[0].x = smoothDx;
          tideVec[0].y = smoothDy;
          const k1 = 1 - Math.pow(0.9, frames);
          const k2 = 1 - Math.pow(0.94, frames);
          tideVec[1].x += (tideVec[0].x - tideVec[1].x) * k1;
          tideVec[1].y += (tideVec[0].y - tideVec[1].y) * k1;
          tideVec[2].x += (tideVec[1].x - tideVec[2].x) * k2;
          tideVec[2].y += (tideVec[1].y - tideVec[2].y) * k2;
        }
      }

      const biasOf = (dx, dy) => clamp((Math.hypot(dx, dy) - rInner * 0.55) / Math.max(24, rOuter - rInner * 0.45), 0, 1);
      const bias = biasOf(smoothDx, smoothDy);
      const targetAngleRad = Math.atan2(smoothDy, smoothDx);
      const timeSec =
        typeof explicitTimeSec === 'number'
          ? explicitTimeSec
          : prefersReducedMotion
          ? 0.5
          : (nowMs - startMs) / 1000;

      const backdropEl = stageEl.closest?.('.aw-wheel-backdrop') || null;
      const palKey = resolvePaletteKey(doc, backdropEl, options.getTheme?.());
      const pal = PALETTES[palKey] || PALETTES.soundwave;

      syncSvgMaterialDefs(doc, svg, stageEl, uid, palKey, pal);

      const mutedCorridorRad =
        typeof mutedDeg === 'number' && Number.isFinite(mutedDeg)
          ? degToRad(mutedDeg)
          : null;

      if (effect === 'strings' && (!prefersReducedMotion || typeof explicitTimeSec === 'number')) {
        updatePlucks(bias, targetAngleRad, timeSec, full);
      }

      const tideLayers = tideVec.map((v) => ({ bias: biasOf(v.x, v.y), angle: Math.atan2(v.y, v.x) }));

      let bodyFn = computeBodyMorph;
      let innerScale = 1;
      if (effect === 'tide') {
        bodyFn = computeTideMorph;
        innerScale = 0.8;
      } else if (effect === 'strings') {
        bodyFn = (rad, b, tg, t, m) => computeStringMorph(rad, b, tg, t, m, pluckField(rad, t, 0));
        innerScale = 0.45;
      }

      // ── Step 1: Morph every actual SVG sector & cache exact Canvas coordinates ──
      const morphedSectors = [];
      for (const spec of sectorSpecs) {
        const isActive = spec.el.getAttribute('data-active') === '1';
        const geom = evaluateSectorGeometry(
          spec,
          bias,
          targetAngleRad,
          timeSec,
          mutedCorridorRad,
          isActive ? 1 : 0,
          bodyFn,
          { stepScale: full ? 1 : 0.6, innerScale }
        );
        if (geom) {
          spec.el.setAttribute('d', geom.d);
          morphedSectors.push(geom);
        }
      }

      const gradDirX = Math.cos(bias > 0.02 ? targetAngleRad : -Math.PI * 0.28);
      const gradDirY = Math.sin(bias > 0.02 ? targetAngleRad : -Math.PI * 0.28);

      const F = {
        ctx,
        fxCtx,
        pal,
        bias,
        targetAngleRad,
        timeSec,
        mutedCorridorRad,
        full,
        rInner,
        rOuter,
        gradDirX,
        gradDirY,
        sectorSpecs,
        tideLayers,
        plucks,
        pluckField,
        innerCutoutPts: null,
        stats: { maxRenderedHeight: 0, leanedSideCount: 0, oppositeSideMax: 0 },
      };

      // ── Step 2: Back canvas (grounding + effect voice) ──
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

      // B0. Grounding shadow strictly behind the ACTUAL morphed sectors (bilateral notches remain open)
      if (morphedSectors.length) {
        ctx.save();
        if (full) {
          ctx.beginPath();
          for (const ms of morphedSectors) {
            traceOpenSmoothCanvas(ctx, ms.canvasOuter, true);
            traceOpenSmoothCanvas(ctx, ms.canvasInner, false);
            ctx.closePath();
          }
          ctx.shadowColor = pal.isLight ? rgba(pal.chassisRgb, 0.24) : rgba(pal.chassisRgb, 0.72);
          ctx.shadowBlur = pal.isLight ? 20 : 28;
          ctx.shadowOffsetY = 7;
          ctx.fillStyle = pal.isLight ? rgba(pal.chassisRgb, 0.06) : rgba(pal.chassisRgb, 0.58);
          ctx.fill();
        } else {
          // Lite: zero-blur two-pass contour falloff hugging each sector rim (no shadowBlur cost)
          ctx.translate(0, 3);
          ctx.lineJoin = 'round';
          for (const [w, a] of [[10, pal.isLight ? 0.05 : 0.16], [4, pal.isLight ? 0.08 : 0.22]]) {
            ctx.beginPath();
            for (const ms of morphedSectors) traceOpenSmoothCanvas(ctx, ms.canvasOuter, true);
            ctx.strokeStyle = rgba(pal.chassisRgb, a);
            ctx.lineWidth = w;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      if (effect === 'tide') drawTideBack(F);
      else if (effect === 'strings') drawStringsBack(F);
      else drawSoundwaveBack(F);
      ctx.restore();

      // ── Step 3: Front FX canvas (sector-clipped inner voice + welded rims + resonant hub) ──
      if (fxCtx) {
        fxCtx.save();
        fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        fxCtx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

        // F1. Inner voice CLIPPED STRICTLY TO ACTUAL SECTORS (never leaks across empty notches)
        fxCtx.save();
        fxCtx.beginPath();
        if (morphedSectors.length) {
          for (const ms of morphedSectors) {
            traceOpenSmoothCanvas(fxCtx, ms.canvasOuter, true);
            traceOpenSmoothCanvas(fxCtx, ms.canvasInner, false);
            fxCtx.closePath();
          }
          fxCtx.clip();
        } else if (F.innerCutoutPts) {
          traceClosedSmoothPath(fxCtx, F.innerCutoutPts, false);
          fxCtx.arc(CENTER, CENTER, rInner + 5, 0, TWO_PI, true);
          fxCtx.clip('evenodd');
        }

        if (bias > 0.03) {
          const reach = effect === 'strings' ? 0.7 : 0.9;
          const strength = effect === 'tide' ? 0.24 : 0.3;
          const bloomX = CENTER + Math.cos(targetAngleRad) * (rOuter * 0.62);
          const bloomY = CENTER + Math.sin(targetAngleRad) * (rOuter * 0.62);
          const bloomGrad = fxCtx.createRadialGradient(bloomX, bloomY, 4, bloomX, bloomY, rOuter * reach);
          bloomGrad.addColorStop(0, `rgba(${mixRgb(pal.baseRgb, pal.peakRgb, effect === 'tide' ? 0.3 : 0.6)}, ${(strength * bias).toFixed(3)})`);
          bloomGrad.addColorStop(0.52, rgba(pal.baseRgb, 0.14 * bias));
          bloomGrad.addColorStop(1, rgba(pal.baseRgb, 0));
          fxCtx.fillStyle = bloomGrad;
          fxCtx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
        }

        if (effect === 'tide') drawTideInner(F);
        else if (effect === 'strings') drawStringsInner(F);
        else drawSoundwaveInner(F);
        fxCtx.restore();

        // F2. Welded luminous specular rim traced ONLY along each sector's morphed outer edge
        fxCtx.save();
        const rimGrad = dirGradient(fxCtx, gradDirX, gradDirY, rOuter, rOuter, [
          [0, rgba(pal.baseRgb, pal.rimStrokeAlpha * 0.65)],
          [0.55, rgba(pal.midRgb, pal.rimStrokeAlpha)],
          [1, `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.25 + bias * 0.45)}, ${Math.min(1, pal.rimStrokeAlpha + 0.08).toFixed(3)})`],
        ]);
        fxCtx.strokeStyle = rimGrad;
        fxCtx.lineCap = 'round';
        const rimBase = effect === 'tide' ? 1.6 : 1.85;
        if (morphedSectors.length) {
          for (const ms of morphedSectors) {
            fxCtx.beginPath();
            traceOpenSmoothCanvas(fxCtx, ms.canvasOuter, true);
            fxCtx.lineWidth = (ms.isActive ? rimBase + 0.65 : rimBase) + bias * 0.55;
            fxCtx.stroke();
          }
        } else if (F.innerCutoutPts) {
          fxCtx.beginPath();
          traceClosedSmoothPath(fxCtx, F.innerCutoutPts, false);
          fxCtx.lineWidth = rimBase + bias * 0.55;
          fxCtx.stroke();
        }
        fxCtx.restore();

        // F3. Center hub contour, each effect with its own temperament
        const hubPts = [];
        const hubSteps = full ? 84 : 48;
        for (let i = 0; i < hubSteps; i++) {
          const u = (i / hubSteps) * TWO_PI;
          const dirPull = bias > 0.01 ? Math.max(0, Math.cos(u - targetAngleRad)) : 0;
          let idleWave;
          let pullWave;
          if (effect === 'tide') {
            idleWave = 1.0 * Math.sin(u * 2 + timeSec * 0.9) + 0.6 * Math.sin(u * 3 - timeSec * 1.2);
            pullWave = bias * Math.pow(dirPull, 2.0) * 1.6;
          } else if (effect === 'strings') {
            idleWave = 0.5 * Math.sin(u * 4 + timeSec * 1.6) + 0.3 * Math.cos(u * 7 - timeSec * 2.2);
            pullWave = bias * Math.pow(dirPull, 3.0) * 1.2 + pluckField(u, timeSec, 1) * 0.25;
          } else {
            idleWave =
              1.45 * Math.sin(u * 3 + timeSec * 2.25) +
              0.9 * Math.sin(u * 5 - timeSec * 3.1) +
              0.48 * Math.cos(u * 8 + timeSec * 4.0);
            pullWave = bias * Math.pow(dirPull, 2.0) * (1.75 + 1.05 * Math.sin(u * 10 - timeSec * 6.2));
          }
          const r = rInner + 2.3 + clamp(idleWave * 0.62 + pullWave, -1.2, MAX_INNER_CREST_PX - 1.5);
          hubPts.push({ x: CENTER + Math.cos(u) * r, y: CENTER + Math.sin(u) * r });
        }
        fxCtx.save();
        fxCtx.beginPath();
        traceClosedSmoothPath(fxCtx, hubPts, false);
        fxCtx.strokeStyle = dirGradient(fxCtx, gradDirX, gradDirY, rInner, rInner, [
          [0, rgba(pal.baseRgb, pal.hubAlpha * 0.72)],
          [1, `rgba(${mixRgb(pal.midRgb, pal.peakRgb, 0.26 + bias * 0.68)}, ${pal.hubAlpha.toFixed(3)})`],
        ]);
        fxCtx.lineWidth = 1.85;
        fxCtx.stroke();

        // Delicate top-left convex glass specular crescent inside hub rim for spherical depth
        fxCtx.beginPath();
        fxCtx.arc(CENTER, CENTER, rInner - 2.6, -Math.PI * 0.82, -Math.PI * 0.22);
        fxCtx.strokeStyle = rgba(pal.specRgb, pal.isLight ? 0.68 : 0.26);
        fxCtx.lineWidth = 1.3;
        fxCtx.lineCap = 'round';
        fxCtx.stroke();

        // Directional emitter arc on hub rim channeling energy toward the aimed hemisphere
        if (bias > 0.06) {
          const arcSpan = 0.52 + bias * 0.42;
          fxCtx.beginPath();
          fxCtx.arc(CENTER, CENTER, rInner + 0.6, targetAngleRad - arcSpan, targetAngleRad + arcSpan);
          fxCtx.strokeStyle = `rgba(${mixRgb(pal.peakRgb, pal.specRgb, 0.42)}, ${(0.72 + bias * 0.26).toFixed(3)})`;
          fxCtx.lineWidth = effect === 'tide' ? 2.2 : 2.6;
          fxCtx.lineCap = 'round';
          if (effect === 'strings') fxCtx.setLineDash([3.2, 3.2]);
          fxCtx.stroke();
        }
        fxCtx.restore();

        fxCtx.restore();
      }

      return {
        bias,
        maxRenderedHeight: Math.min(MAX_OUTER_CREST_PX, F.stats.maxRenderedHeight),
        leanedSideCount: F.stats.leanedSideCount,
        oppositeSideMax: F.stats.oppositeSideMax,
        ceilingPx: MAX_OUTER_CREST_PX,
        morphedSectorCount: sectorSpecs.length,
        effect,
        level,
      };
    }

    function canAnimate() {
      return !prefersReducedMotion && typeof win?.requestAnimationFrame === 'function';
    }

    function tick() {
      rafId = 0;
      if (destroyed || !canvas.isConnected) return;
      const level = currentLevel();
      if (level === 'off') {
        applyOffState();
        return; // Off tier: loop fully parked, zero per-frame cost
      }
      const nowMs = Date.now();
      if (level === 'lite' && lastDrawMs && nowMs - lastDrawMs < LITE_FRAME_MS) {
        rafId = win.requestAnimationFrame(tick);
        return;
      }
      lastDrawMs = nowMs;
      drawFrame();
      if (canAnimate()) rafId = win.requestAnimationFrame(tick);
    }

    function ensureLoop() {
      if (destroyed || rafId) return;
      if (currentLevel() === 'off') {
        applyOffState();
        return;
      }
      if (canAnimate()) {
        rafId = win.requestAnimationFrame(tick);
      } else {
        drawFrame(0.5, true);
      }
    }

    drawFrame(0, true);
    if (canAnimate() && currentLevel() !== 'off') {
      rafId = win.requestAnimationFrame(tick);
    }

    return {
      setPointerOffset(dx, dy) {
        const scale = Number(options.getScale?.()) || 1;
        targetDx = (Number(dx) || 0) / scale;
        targetDy = (Number(dy) || 0) / scale;
        if (prefersReducedMotion) drawFrame(0.5, true);
        else ensureLoop();
      },
      setSubmenuAngle(degOrNull) {
        mutedDeg = typeof degOrNull === 'number' && Number.isFinite(degOrNull) ? degOrNull : null;
      },
      setEffectStyle(id) {
        effectOverride = normalizeEffectId(id);
        if (prefersReducedMotion) drawFrame(0.5, true);
        else {
          if (currentLevel() !== 'off') drawFrame();
          ensureLoop();
        }
      },
      setMotionLevel(lv) {
        levelOverride = normalizeMotionLevel(lv, 'full');
        lastDrawMs = 0;
        if (levelOverride === 'off') {
          if (rafId && typeof win?.cancelAnimationFrame === 'function') win.cancelAnimationFrame(rafId);
          rafId = 0;
          applyOffState();
          return;
        }
        if (prefersReducedMotion) drawFrame(0.5, true);
        else {
          drawFrame();
          ensureLoop();
        }
      },
      getEffectStyle: () => currentEffect(),
      getMotionLevel: () => currentLevel(),
      renderAtForTest({ dx = 0, dy = 0, timeSec = 0.6, effectStyle = null, motionLevel = null } = {}) {
        const scale = Number(options.getScale?.()) || 1;
        targetDx = dx / scale;
        targetDy = dy / scale;
        return drawFrame(timeSec, true, { effect: effectStyle || null, level: motionLevel || null });
      },
      destroy() {
        destroyed = true;
        if (rafId && typeof win?.cancelAnimationFrame === 'function') {
          win.cancelAnimationFrame(rafId);
        }
        rafId = 0;
        restorePlainWheel();
        try {
          if (stageHadSoundwaveAttr && stageEl.getAttribute('data-aw-soundwave') === '0') {
            stageEl.setAttribute('data-aw-soundwave', '1');
          }
          stageEl.removeAttribute('data-aw-motion');
          stageEl.removeAttribute('data-aw-effect');
        } catch {}
        try { canvas.remove(); } catch {}
        try { fxCanvas.remove(); } catch {}
      },
    };
  }

  return {
    MAX_OUTER_CREST_PX,
    MAX_INNER_CREST_PX,
    DYNAMIC_EFFECTS,
    VALID_EFFECT_IDS,
    VALID_MOTION_LEVELS,
    THEME_IDS,
    DEFAULT_MOTION_LEVEL_BY_THEME,
    normalizeEffectId,
    normalizeMotionLevel,
    resolveMotionLevelForTheme,
    resolveWheelDynamicConfig,
    isSoundwaveActiveForSettings,
    computeBarHeight,
    computeBodyMorph,
    computeTideMorph,
    computeStringMorph,
    mountWheelSoundwave,
  };
});
