import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './atomic_fs.mjs';
import { canonicalKey } from './security.mjs';
import { pruneDirectoryLru } from './waveform_service.mjs';

const LAYOUT_VERSION = 1;
const ALLOWED_SOURCE_TYPES = new Set(['directory', 'image', 'markdown', 'board', 'file']);
const ITEM_KINDS = new Set('image video audio html pdf markdown code rich_doc model3d adobe font archive directory file'.split(' '));
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_LAYOUT_ITEMS = 500;
const MAX_EXTRA_ITEMS = 120;
const MAX_REMOVED_KEYS = 500;
const MAX_LAYOUT_FILES = 200;
const MAX_LAYOUT_BYTES = 10 * 1024 * 1024;
const ALLOWED_BG_STYLES = new Set(['none', 'dots', 'grid']);

function finiteOr(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round2(value, fallback = 0) {
  const r = Math.round(finiteOr(value, fallback) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeSourceType(sourceType) {
  const s = String(sourceType || '').trim().toLowerCase();
  return ALLOWED_SOURCE_TYPES.has(s) ? s : 'directory';
}

function sanitizeViewport(raw) {
  const vp = raw && typeof raw === 'object' ? raw : {};
  return {
    panX: round2(vp.panX, 0),
    panY: round2(vp.panY, 0),
    zoom: clamp(round2(vp.zoom, 1), 0.05, 12),
  };
}

function sanitizeLayoutItemEntry(rawItem) {
  const zRaw = Math.round(finiteOr(rawItem.z, 0));
  return {
    path: String(rawItem.path || ''),
    x: round2(rawItem.x, 0),
    y: round2(rawItem.y, 0),
    w: clamp(round2(rawItem.w, 24), 24, 8192),
    h: clamp(round2(rawItem.h, 24), 24, 8192),
    z: Math.max(0, Object.is(zRaw, -0) ? 0 : zRaw),
    locked: Boolean(rawItem.locked),
  };
}

function sanitizeItems(rawItems) {
  const cleanItems = {};
  let count = 0;

  if (Array.isArray(rawItems)) {
    for (const item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      const mapKey = canonicalKey(item.path || item.key || '');
      if (!mapKey || FORBIDDEN_KEYS.has(mapKey)) continue;
      const isNew = !Object.prototype.hasOwnProperty.call(cleanItems, mapKey);
      if (isNew && count >= MAX_LAYOUT_ITEMS) break;
      cleanItems[mapKey] = sanitizeLayoutItemEntry(item);
      if (isNew) count += 1;
    }
    return cleanItems;
  }

  if (rawItems && typeof rawItems === 'object') {
    for (const [k, item] of Object.entries(rawItems)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      if (!item || typeof item !== 'object') continue;
      const mapKey = canonicalKey(item.path || k);
      if (!mapKey || FORBIDDEN_KEYS.has(mapKey)) continue;
      const isNew = !Object.prototype.hasOwnProperty.call(cleanItems, mapKey);
      if (isNew && count >= MAX_LAYOUT_ITEMS) break;
      cleanItems[mapKey] = sanitizeLayoutItemEntry(item);
      if (isNew) count += 1;
    }
  }

  return cleanItems;
}

function sanitizeExtraItems(rawExtra) {
  if (!Array.isArray(rawExtra)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of rawExtra) {
    const rawPath = typeof entry === 'string' ? entry : entry && typeof entry === 'object' ? entry.path : '';
    const cleanPath = String(rawPath || '').trim();
    if (!cleanPath) continue;
    const k = canonicalKey(cleanPath);
    if (!k || FORBIDDEN_KEYS.has(k) || seen.has(k)) continue;
    seen.add(k);
    const label = entry && typeof entry === 'object' && typeof entry.label === 'string' ? entry.label.slice(0, 160) : '';
    const addedAt = entry && typeof entry === 'object' ? Math.max(0, Math.round(finiteOr(entry.addedAt, 0))) : 0;
    out.push({
      path: cleanPath, label, addedAt,
      ...(ITEM_KINDS.has(entry?.itemKind) ? { itemKind: entry.itemKind } : {}),
      ...(typeof entry?.isDirectory === 'boolean' ? { isDirectory: entry.isDirectory } : {}),
    });
    if (out.length >= MAX_EXTRA_ITEMS) break;
  }
  return out;
}

function sanitizeRemovedKeys(rawRemoved) {
  if (!Array.isArray(rawRemoved)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of rawRemoved) {
    const k = canonicalKey(String(raw || '').trim());
    if (!k || FORBIDDEN_KEYS.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= MAX_REMOVED_KEYS) break;
  }
  return out;
}

function sanitizeBoardPrefs(rawPrefs) {
  if (!rawPrefs || typeof rawPrefs !== 'object' || Array.isArray(rawPrefs)) return undefined;
  const out = {};
  if (typeof rawPrefs.bgStyle === 'string') {
    const s = rawPrefs.bgStyle.trim().toLowerCase();
    if (ALLOWED_BG_STYLES.has(s)) out.bgStyle = s;
  }
  return Object.keys(out).length ? out : undefined;
}

export class CanvasLayoutStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(String(dataDir || process.cwd()));
    this.layoutsDir = path.join(this.dataDir, 'canvas_layouts');
  }

  makeBoardKey(resolvedPath, sourceType) {
    const effType = normalizeSourceType(sourceType);
    const sourceKey = `${effType}|${canonicalKey(resolvedPath)}`;
    const fileHash = crypto.createHash('sha1').update(sourceKey).digest('hex').slice(0, 24);
    return {
      sourceKey,
      fileHash,
      filePath: path.join(this.layoutsDir, `${fileHash}.json`),
    };
  }

  loadLayout(resolvedPath, sourceType) {
    const effType = normalizeSourceType(sourceType);
    const { filePath } = this.makeBoardKey(resolvedPath, effType);

    if (!fs.existsSync(filePath)) {
      return { ok: true, found: false, layout: null, corrupt: false };
    }

    let rawText = '';
    try {
      rawText = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return { ok: true, found: false, layout: null, corrupt: false };
      }
      return { ok: true, found: false, layout: null, corrupt: true };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { ok: true, found: false, layout: null, corrupt: true };
    }

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.version !== LAYOUT_VERSION ||
      !parsed.items ||
      typeof parsed.items !== 'object' ||
      Array.isArray(parsed.items)
    ) {
      return { ok: true, found: false, layout: null, corrupt: true };
    }

    const updatedNum = finiteOr(parsed.updatedAt, 0);
    const extraItems = sanitizeExtraItems(parsed.extraItems);
    const removedKeys = sanitizeRemovedKeys(parsed.removedKeys);
    const prefs = sanitizeBoardPrefs(parsed.prefs);
    const sanitizedLayout = {
      version: LAYOUT_VERSION,
      sourceType: normalizeSourceType(parsed.sourceType || effType),
      sourcePath: String(parsed.sourcePath || resolvedPath || ''),
      updatedAt: Math.max(0, Math.round(updatedNum)),
      viewport: sanitizeViewport(parsed.viewport),
      items: sanitizeItems(parsed.items),
      ...(extraItems.length ? { extraItems } : {}),
      ...(removedKeys.length ? { removedKeys } : {}),
      ...(prefs ? { prefs } : {}),
    };

    return {
      ok: true,
      found: true,
      layout: sanitizedLayout,
      corrupt: false,
    };
  }

  saveLayout(resolvedPath, sourceType, payload = {}) {
    const effType = normalizeSourceType(sourceType);
    const { filePath } = this.makeBoardKey(resolvedPath, effType);
    const safePayload = payload && typeof payload === 'object' ? payload : {};
    const viewport = sanitizeViewport(safePayload.viewport);
    const cleanItems = sanitizeItems(safePayload.items);
    const extraItems = sanitizeExtraItems(safePayload.extraItems);
    const removedKeys = sanitizeRemovedKeys(safePayload.removedKeys);
    const prefs = sanitizeBoardPrefs(safePayload.prefs);
    const updatedAt = Date.now();

    const doc = {
      version: LAYOUT_VERSION,
      sourceType: effType,
      sourcePath: String(resolvedPath || ''),
      updatedAt,
      viewport,
      items: cleanItems,
      ...(extraItems.length ? { extraItems } : {}),
      ...(removedKeys.length ? { removedKeys } : {}),
      ...(prefs ? { prefs } : {}),
    };

    const json = JSON.stringify(doc, null, 2);
    const byteSize = Buffer.byteLength(json, 'utf8');

    try {
      atomicWriteFileSync(filePath, json, { encoding: 'utf8', mode: 0o600 });
      pruneDirectoryLru(this.layoutsDir, {
        maxFiles: MAX_LAYOUT_FILES,
        maxBytes: MAX_LAYOUT_BYTES,
        skipSuffixes: ['.tmp'],
      });
      return {
        ok: true,
        updatedAt,
        byteSize,
        itemCount: Object.keys(cleanItems).length,
      };
    } catch (err) {
      return {
        ok: false,
        error: `保存画板布局失败：${String(err?.message || err)}`,
      };
    }
  }

  resetLayout(resolvedPath, sourceType) {
    const effType = normalizeSourceType(sourceType);
    const { filePath } = this.makeBoardKey(resolvedPath, effType);
    if (!fs.existsSync(filePath)) {
      return { ok: true, existed: false };
    }
    try {
      fs.unlinkSync(filePath);
      return { ok: true, existed: true };
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return { ok: true, existed: false };
      }
      return {
        ok: false,
        error: `重置画板布局失败：${String(err?.message || err)}`,
      };
    }
  }
}
