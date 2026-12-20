import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './atomic_fs.mjs';
import { canonicalKey, normalizeFilePath } from './security.mjs';

const STORE_VERSION = 1;
const CHUNK_BYTES = 64 * 1024;
const MAX_RECORDS = 300;
export const MAX_ANNOTATIONS_PER_FILE = 200;
const MAX_ANCHORS_PER_ANNOTATION = 40;
const MAX_SHAPES_PER_ANCHOR = 60;
const MAX_LASSO_POINTS = 240;
const MAX_NOTE_CHARS = 4000;
const STALE_MISSING_MS = 30 * 24 * 60 * 60 * 1000;

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function round4(v) {
  return Math.round(clamp01(v) * 10000) / 10000;
}

function makeUid(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function sanitizeColor(raw) {
  const s = String(raw || '').trim();
  if (/^#[0-9a-f]{3,8}$/i.test(s)) return s;
  return '#ff5c5c';
}

function sanitizeShape(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type =
    raw.type === 'arrow' || raw.type === 'lasso_curve' || raw.type === 'ellipse' ? raw.type : 'rect';
  const id = String(raw.id || makeUid('sh')).slice(0, 64);
  const color = sanitizeColor(raw.color);
  if (type === 'lasso_curve') {
    const pts = Array.isArray(raw.points)
      ? raw.points
          .slice(0, MAX_LASSO_POINTS)
          .filter((p) => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
          .map((p) => ({ x: round4(p.x), y: round4(p.y) }))
      : [];
    if (pts.length < 2) return null;
    const segments = Array.isArray(raw.segments)
      ? raw.segments
          .slice(0, MAX_LASSO_POINTS)
          .filter(
            (seg) =>
              seg &&
              seg.p0 &&
              seg.c1 &&
              seg.c2 &&
              seg.p1 &&
              Number.isFinite(Number(seg.p0.x)) &&
              Number.isFinite(Number(seg.p0.y))
          )
          .map((seg) => ({
            p0: { x: round4(seg.p0.x), y: round4(seg.p0.y) },
            c1: { x: round4(seg.c1.x), y: round4(seg.c1.y) },
            c2: { x: round4(seg.c2.x), y: round4(seg.c2.y) },
            p1: { x: round4(seg.p1.x), y: round4(seg.p1.y) },
          }))
      : undefined;
    return segments && segments.length
      ? { id, type, color, points: pts, segments }
      : { id, type, color, points: pts };
  }
  return {
    id,
    type,
    color,
    x1: round4(raw.x1),
    y1: round4(raw.y1),
    x2: round4(raw.x2),
    y2: round4(raw.y2),
  };
}

const ALLOWED_MEDIA_KINDS = new Set(['video', 'audio', 'image', 'continuity', 'image_board', 'html']);
const DIRECTORY_TARGET_MEDIA_KINDS = new Set(['continuity', 'image_board']);

function isDirectoryTargetMediaKind(kind) {
  return DIRECTORY_TARGET_MEDIA_KINDS.has(kind);
}

function sanitizeMediaKind(raw) {
  const k = String(raw || '').trim().toLowerCase();
  return ALLOWED_MEDIA_KINDS.has(k) ? k : 'video';
}

// Copy only known primitives. Never spread page-controlled keys into an application object.
function copyHtmlAnchor(raw, out) {
  const str = (obj, key, limit) => Object.hasOwn(obj, key) && typeof obj[key] === 'string'
    ? obj[key].replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, limit) : undefined;
  for (const [key, limit] of Object.entries({selector:768,tagName:64,textSnippet:120,outerSnippet:200,
    elementId:120,ariaLabel:120,role:64,testId:120,pageSubPath:1024,capturePath:1024})) {
    const val = str(raw,key,limit);
    if (val !== undefined) out[key] = val;
  }
  if (['region','element'].includes(raw.boxKind)) out.boxKind = raw.boxKind;
  for (const [key,limit,count] of [['overlappedSelectors',768,8],['classList',100,16]]) {
    if (Array.isArray(raw[key])) out[key] = raw[key].slice(0,count).filter(v=>typeof v === 'string').map(v=>v.slice(0,limit));
  }
  for (const key of ['rect','viewportRect','ratioRect','viewport','scroll']) {
    const obj = raw[key];
    if (!obj || typeof obj !== 'object') continue;
    const dst = {};
    for (const prop of (key==='viewport'?['width','height']:key==='scroll'?['x','y']:['x','y','width','height'])) {
      if (Object.hasOwn(obj,prop) && Number.isFinite(obj[prop])) dst[prop] = Math.max(-1e8,Math.min(1e8,obj[prop]));
    }
    out[key] = dst;
  }
  if (raw.computedStyle && typeof raw.computedStyle === 'object') {
    out.computedStyle = {};
    for (const key of ['display','position','fontSize','color','backgroundColor','padding','margin','borderRadius','overflow','zIndex','opacity']) {
      const val = str(raw.computedStyle,key,100);
      if (val !== undefined) out.computedStyle[key] = val;
    }
  }
}

function sanitizeAnchor(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.boxKind === 'element' || raw.boxKind === 'region' || typeof raw.selector === 'string' || typeof raw.pageSubPath === 'string') {
    const out={id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0,64) : makeUid('anc'), timeSec:0};
    copyHtmlAnchor(raw,out);
    return out;
  }
  const timeNum = Number(raw.timeSec);
  const timeSec = Number.isFinite(timeNum) && timeNum >= 0 ? Math.round(timeNum * 1000) / 1000 : 0;
  const out = {
    id: String(raw.id || makeUid('anc')).slice(0, 64),
    timeSec,
  };
  if (raw.frameNo !== undefined && raw.frameNo !== null && Number.isFinite(Number(raw.frameNo))) {
    out.frameNo = Math.max(0, Math.round(Number(raw.frameNo)));
  }
  if (raw.loopEndSec !== undefined && raw.loopEndSec !== null && Number.isFinite(Number(raw.loopEndSec))) {
    const endSec = Math.round(Number(raw.loopEndSec) * 1000) / 1000;
    if (endSec > timeSec) out.loopEndSec = endSec;
  }
  if (Number.isFinite(Number(raw.width)) && Number(raw.width) > 0) {
    out.width = Math.round(Number(raw.width));
  }
  if (Number.isFinite(Number(raw.height)) && Number(raw.height) > 0) {
    out.height = Math.round(Number(raw.height));
  }
  if (typeof raw.imagePath === 'string' && raw.imagePath.trim()) {
    out.imagePath = raw.imagePath.trim().slice(0, 512);
  }
  if (typeof raw.compareRefPath === 'string' && raw.compareRefPath.trim()) {
    out.compareRefPath = raw.compareRefPath.trim().slice(0, 512);
  }
  if (raw.pane === 'single' || raw.pane === 'left' || raw.pane === 'right') {
    out.pane = raw.pane;
  }
  if (raw.cutScore !== undefined && raw.cutScore !== null && raw.cutScore !== '' && Number.isFinite(Number(raw.cutScore))) {
    out.cutScore = Math.round(Number(raw.cutScore) * 1000) / 1000;
  }
  if (Array.isArray(raw.shapes)) {
    out.shapes = raw.shapes.slice(0, MAX_SHAPES_PER_ANCHOR).map(sanitizeShape).filter(Boolean);
  }
  return out;
}

export function sanitizeAnnotationsList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  const seenIds = new Set();
  for (let i = 0; i < rawList.length && out.length < MAX_ANNOTATIONS_PER_FILE; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    let id = String(item.id || makeUid('ann')).slice(0, 64);
    if (seenIds.has(id)) id = makeUid('ann');
    seenIds.add(id);
    const seqNum = Number(item.seq);
    const seq = Number.isFinite(seqNum) && seqNum >= 1 ? Math.round(seqNum) : out.length + 1;
    const status = item.status === 'sent' ? 'sent' : 'pending';
    const sentAt = status === 'sent' && Number.isFinite(Number(item.sentAt)) ? Math.max(0, Math.round(Number(item.sentAt))) : 0;
    const anchors = Array.isArray(item.anchors)
      ? item.anchors.slice(0, MAX_ANCHORS_PER_ANNOTATION).map(sanitizeAnchor).filter(Boolean)
      : [];
    out.push({
      id,
      seq,
      color: sanitizeColor(item.color),
      note: String(item.note || '').slice(0, MAX_NOTE_CHARS),
      status,
      sentAt,
      anchors,
    });
  }
  return out;
}

export function computeMediaFingerprint(rawPath) {
  const norm = normalizeFilePath(rawPath);
  if (!norm) return { exists: false, sizeBytes: 0, mtimeMs: 0, fingerprint: '' };
  let st = null;
  try {
    st = fs.statSync(norm);
  } catch {
    return { exists: false, sizeBytes: 0, mtimeMs: 0, fingerprint: '' };
  }
  if (!st || !st.isFile()) {
    return { exists: false, sizeBytes: 0, mtimeMs: 0, fingerprint: '' };
  }
  const sizeBytes = Number(st.size || 0);
  const mtimeMs = Math.round(Number(st.mtimeMs || 0));
  if (sizeBytes <= 0) {
    // Zero-byte files must not match each other via content fingerprint
    return { exists: true, sizeBytes: 0, mtimeMs, fingerprint: '' };
  }
  let fd = null;
  try {
    fd = fs.openSync(norm, 'r');
    const hash = crypto.createHash('sha256');
    hash.update(`v1:${sizeBytes}:`);
    if (sizeBytes <= CHUNK_BYTES * 3) {
      const buf = Buffer.alloc(sizeBytes);
      const n = fs.readSync(fd, buf, 0, sizeBytes, 0);
      hash.update(buf.subarray(0, n));
    } else {
      const head = Buffer.alloc(CHUNK_BYTES);
      const mid = Buffer.alloc(CHUNK_BYTES);
      const tail = Buffer.alloc(CHUNK_BYTES);
      const n1 = fs.readSync(fd, head, 0, CHUNK_BYTES, 0);
      const midOffset = Math.max(0, Math.floor(sizeBytes / 2 - CHUNK_BYTES / 2));
      const n2 = fs.readSync(fd, mid, 0, CHUNK_BYTES, midOffset);
      const tailOffset = Math.max(0, sizeBytes - CHUNK_BYTES);
      const n3 = fs.readSync(fd, tail, 0, CHUNK_BYTES, tailOffset);
      hash.update(head.subarray(0, n1));
      hash.update(mid.subarray(0, n2));
      hash.update(tail.subarray(0, n3));
    }
    return {
      exists: true,
      sizeBytes,
      mtimeMs,
      fingerprint: hash.digest('hex'),
    };
  } catch {
    return { exists: true, sizeBytes, mtimeMs, fingerprint: '' };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

function safeFileExists(p, mediaKind = '') {
  if (!p) return false;
  try {
    const st = fs.statSync(p);
    if (st.isFile()) return true;
    if (isDirectoryTargetMediaKind(mediaKind) && st.isDirectory()) return true;
    return false;
  } catch {
    return false;
  }
}

function summarizeRecord(rec, { checkExists = true } = {}) {
  const list = Array.isArray(rec.annotations) ? rec.annotations : [];
  const pending = list.filter((a) => a.status !== 'sent');
  const sent = list.filter((a) => a.status === 'sent');
  const firstNote =
    pending.find((a) => String(a.note || '').trim())?.note ||
    list.find((a) => String(a.note || '').trim())?.note ||
    '';
  const kind = sanitizeMediaKind(rec.mediaKind);
  const fileExists = checkExists ? safeFileExists(rec.filePath, kind) : Boolean(rec.fileExists);
  return {
    recordId: rec.recordId,
    filePath: rec.filePath,
    canonicalPath: rec.canonicalPath,
    dirPath: rec.dirPath,
    fileName: rec.fileName || path.basename(rec.filePath || ''),
    mediaKind: kind,
    sizeBytes: Number(rec.sizeBytes || 0),
    fingerprint: rec.fingerprint || '',
    pendingCount: pending.length,
    sentCount: sent.length,
    totalCount: list.length,
    previewNote: String(firstNote || '').trim().slice(0, 80),
    updatedAt: Number(rec.updatedAt || 0),
    lastSeenAt: Number(rec.lastSeenAt || 0),
    fileExists,
    previousFileName: rec.previousFileName || '',
  };
}

function cloneAnnotationsWithFreshIds(rawList, startSeq = 1) {
  const clean = sanitizeAnnotationsList(rawList);
  let seq = Math.max(1, Math.round(Number(startSeq) || 1));
  return clean.map((ann) => ({
    ...ann,
    id: makeUid('ann'),
    seq: seq++,
    anchors: (ann.anchors || []).map((anc) => ({
      ...anc,
      id: makeUid('anc'),
      shapes: Array.isArray(anc.shapes)
        ? anc.shapes.map((sh) => ({ ...sh, id: makeUid('sh') }))
        : undefined,
    })),
  }));
}

export class AnnotationStore {
  constructor(dataDir) {
    this.dataDir = path.resolve(String(dataDir || '.'));
    this.storePath = path.join(this.dataDir, 'media_annotations.json');
    this.records = new Map();
    this.#load();
  }

  #ensureDir() {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
    } catch {}
  }

  #load() {
    this.records.clear();
    if (!fs.existsSync(this.storePath)) return;
    let rawText = '';
    try {
      rawText = fs.readFileSync(this.storePath, 'utf8');
      if (!rawText.trim()) return;
      const parsed = JSON.parse(rawText);
      const mapObj = parsed && typeof parsed === 'object' && parsed.records && typeof parsed.records === 'object' ? parsed.records : {};
      for (const [k, rec] of Object.entries(mapObj)) {
        if (!rec || typeof rec !== 'object') continue;
        const normPath = normalizeFilePath(rec.filePath || '');
        if (!normPath) continue;
        const anns = sanitizeAnnotationsList(rec.annotations);
        if (!anns.length) continue;
        const maxSeq = anns.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0);
        const recordId = String(rec.recordId || k || makeUid('annrec')).slice(0, 64);
        this.records.set(recordId, {
          recordId,
          filePath: normPath,
          canonicalPath: canonicalKey(normPath),
          dirPath: path.dirname(normPath),
          fileName: String(rec.fileName || path.basename(normPath)),
          mediaKind: sanitizeMediaKind(rec.mediaKind),
          sizeBytes: Math.max(0, Number(rec.sizeBytes || 0)),
          mtimeMs: Math.max(0, Number(rec.mtimeMs || 0)),
          fingerprint: String(rec.fingerprint || ''),
          nextSeq: Math.max(maxSeq + 1, Number(rec.nextSeq || 1)),
          annotations: anns,
          updatedAt: Number(rec.updatedAt || Date.now()),
          lastSeenAt: Number(rec.lastSeenAt || rec.updatedAt || Date.now()),
          previousFileName: String(rec.previousFileName || ''),
          previousFilePath: String(rec.previousFilePath || ''),
        });
      }
    } catch {
      // Self-heal corrupted store file by backing it up cleanly
      try {
        const bak = path.join(this.dataDir, `media_annotations.corrupt.${Date.now()}.json`);
        fs.copyFileSync(this.storePath, bak);
      } catch {}
      this.records.clear();
    }
  }

  #enforceRetentionCapOnMap(targetMap) {
    const now = Date.now();
    // 1. Remove any empty records immediately
    for (const [id, rec] of targetMap.entries()) {
      if (!Array.isArray(rec.annotations) || rec.annotations.length === 0) {
        targetMap.delete(id);
      }
    }
    // 2. Remove stale missing records older than 30 days
    for (const [id, rec] of targetMap.entries()) {
      const age = now - Number(rec.lastSeenAt || rec.updatedAt || 0);
      if (age > STALE_MISSING_MS && !safeFileExists(rec.filePath, rec.mediaKind)) {
        targetMap.delete(id);
      }
    }
    if (targetMap.size <= MAX_RECORDS) return;
    // 3. Evict oldest sent-only records first, then oldest pending records
    const entries = Array.from(targetMap.values()).sort((a, b) => {
      const aHasPending = a.annotations.some((x) => x.status !== 'sent') ? 1 : 0;
      const bHasPending = b.annotations.some((x) => x.status !== 'sent') ? 1 : 0;
      if (aHasPending !== bHasPending) return aHasPending - bHasPending;
      return Number(a.updatedAt || 0) - Number(b.updatedAt || 0);
    });
    const excess = entries.length - MAX_RECORDS;
    for (let i = 0; i < excess; i++) {
      targetMap.delete(entries[i].recordId);
    }
  }

  #commitMap(candidateMap) {
    this.#ensureDir();
    this.#enforceRetentionCapOnMap(candidateMap);
    const obj = {
      version: STORE_VERSION,
      savedAt: Date.now(),
      records: Object.fromEntries(candidateMap.entries()),
    };
    const json = JSON.stringify(obj, null, 2);
    atomicWriteFileSync(this.storePath, json, { encoding: 'utf8', mode: 0o600 });
    this.records = candidateMap;
  }

  #save() {
    this.#commitMap(new Map(this.records));
  }

  #findByCanonicalPath(canon) {
    if (!canon) return null;
    for (const rec of this.records.values()) {
      if (rec.canonicalPath === canon) return rec;
    }
    return null;
  }

  loadForFile(rawPath, { mediaKind = '' } = {}) {
    const normPath = normalizeFilePath(rawPath);
    if (!normPath) {
      return { ok: false, error: 'Invalid media path', matchType: 'none', fileExists: false, record: null, duplicateCandidates: [] };
    }
    const canon = canonicalKey(normPath);
    const fpInfo = computeMediaFingerprint(normPath);
    const now = Date.now();

    // Case 1: Exact canonical path match
    const exact = this.#findByCanonicalPath(canon);
    if (exact) {
      let nextExact = exact;
      const targetExists =
        fpInfo.exists || (isDirectoryTargetMediaKind(exact.mediaKind) && safeFileExists(normPath, exact.mediaKind));
      if (fpInfo.exists) {
        if (exact.sizeBytes !== fpInfo.sizeBytes || exact.mtimeMs !== fpInfo.mtimeMs || (fpInfo.fingerprint && exact.fingerprint !== fpInfo.fingerprint)) {
          nextExact = {
            ...exact,
            lastSeenAt: now,
            sizeBytes: fpInfo.sizeBytes,
            mtimeMs: fpInfo.mtimeMs,
            fingerprint: fpInfo.fingerprint || exact.fingerprint,
          };
          const candidate = new Map(this.records);
          candidate.set(exact.recordId, nextExact);
          try {
            this.#commitMap(candidate);
          } catch {
            nextExact = exact;
          }
        } else {
          exact.lastSeenAt = now;
        }
      } else {
        exact.lastSeenAt = now;
      }
      return {
        ok: true,
        matchType: 'exact',
        fileExists: targetExists,
        record: JSON.parse(JSON.stringify(nextExact)),
        duplicateCandidates: [],
      };
    }

    // Case 2: Path miss — attempt content fingerprint recovery if file exists and is non-empty
    if (fpInfo.exists && fpInfo.fingerprint) {
      const fpMatches = Array.from(this.records.values())
        .filter((r) => r.fingerprint && r.fingerprint === fpInfo.fingerprint && r.annotations.length > 0)
        .filter((r) => !mediaKind || r.mediaKind === mediaKind)
        .sort((a, b) => {
          const aPend = a.annotations.some((x) => x.status !== 'sent') ? 1 : 0;
          const bPend = b.annotations.some((x) => x.status !== 'sent') ? 1 : 0;
          if (aPend !== bPend) return bPend - aPend;
          return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
        });

      if (fpMatches.length > 0) {
        const missingMatches = [];
        const existingMatches = [];
        for (const rec of fpMatches) {
          if (safeFileExists(rec.filePath)) existingMatches.push(rec);
          else missingMatches.push(rec);
        }

        // Subcase 2a: Unambiguous rename or move (old path is gone and unique fingerprint match)
        if (missingMatches.length === 1 && existingMatches.length === 0) {
          const target = missingMatches[0];
          const oldFilePath = target.filePath;
          const oldFileName = target.fileName || path.basename(oldFilePath);
          const migrated = {
            ...target,
            previousFilePath: oldFilePath,
            previousFileName: oldFileName,
            filePath: normPath,
            canonicalPath: canon,
            dirPath: path.dirname(normPath),
            fileName: path.basename(normPath),
            sizeBytes: fpInfo.sizeBytes,
            mtimeMs: fpInfo.mtimeMs,
            lastSeenAt: now,
            updatedAt: now,
          };
          const candidate = new Map(this.records);
          candidate.set(target.recordId, migrated);
          try {
            this.#commitMap(candidate);
          } catch (err) {
            return {
              ok: false,
              error: `批注自动迁移写盘失败（原记录已保留）：${err?.message || err}`,
              matchType: 'none',
              fileExists: true,
              record: null,
              duplicateCandidates: [],
            };
          }
          return {
            ok: true,
            matchType: 'renamed_auto',
            fileExists: true,
            migratedFrom: { filePath: oldFilePath, fileName: oldFileName },
            record: JSON.parse(JSON.stringify(migrated)),
            duplicateCandidates: [],
          };
        }

        // Subcase 2b: Duplicate copy (original file still exists) or ambiguous multiple matches -> prompt safely
        return {
          ok: true,
          matchType: 'duplicate_prompt',
          fileExists: true,
          record: null,
          duplicateCandidates: fpMatches.map((r) => summarizeRecord(r, { checkExists: true })),
        };
      }
    }

    // Case 3/4: No match (whether file exists or is missing)
    const fallbackExists =
      fpInfo.exists || (isDirectoryTargetMediaKind(mediaKind) && safeFileExists(normPath, mediaKind));
    return {
      ok: true,
      matchType: 'none',
      fileExists: fallbackExists,
      record: null,
      duplicateCandidates: [],
    };
  }

  saveForFile(rawPath, { mediaKind = 'video', annotations = [], nextSeq = 1 } = {}) {
    const normPath = normalizeFilePath(rawPath);
    if (!normPath) return { ok: false, error: 'Invalid media path' };
    const canon = canonicalKey(normPath);
    const clean = sanitizeAnnotationsList(annotations);
    const existing = this.#findByCanonicalPath(canon);

    if (clean.length === 0) {
      if (existing) {
        const candidate = new Map(this.records);
        candidate.delete(existing.recordId);
        try {
          this.#commitMap(candidate);
        } catch (err) {
          return { ok: false, error: `批注清空写盘失败（原记录已保留）：${err?.message || err}` };
        }
        return { ok: true, deleted: true, pendingCount: 0, sentCount: 0, totalCount: 0 };
      }
      return { ok: true, deleted: false, pendingCount: 0, sentCount: 0, totalCount: 0 };
    }

    const now = Date.now();
    // Avoid re-hashing unchanged files on frequent keystroke saves
    let fpInfo = null;
    if (existing && existing.fingerprint) {
      try {
        const st = fs.statSync(normPath);
        if (st.isFile() && Number(st.size) === existing.sizeBytes && Math.round(Number(st.mtimeMs)) === existing.mtimeMs) {
          fpInfo = { exists: true, sizeBytes: existing.sizeBytes, mtimeMs: existing.mtimeMs, fingerprint: existing.fingerprint };
        }
      } catch {
        fpInfo = { exists: false, sizeBytes: existing.sizeBytes, mtimeMs: existing.mtimeMs, fingerprint: existing.fingerprint };
      }
    }
    if (!fpInfo) {
      const computed = computeMediaFingerprint(normPath);
      fpInfo = {
        exists: computed.exists,
        sizeBytes: computed.exists ? computed.sizeBytes : (existing?.sizeBytes || 0),
        mtimeMs: computed.exists ? computed.mtimeMs : (existing?.mtimeMs || 0),
        fingerprint: computed.fingerprint || existing?.fingerprint || '',
      };
    }

    const maxSeq = clean.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0);
    const safeNextSeq = Math.max(maxSeq + 1, Number(nextSeq || 1));
    const recordId = existing ? existing.recordId : makeUid('annrec');
    const safeKind = sanitizeMediaKind(mediaKind);
    const targetExists =
      fpInfo.exists || (isDirectoryTargetMediaKind(safeKind) && safeFileExists(normPath, safeKind));
    const rec = {
      recordId,
      filePath: normPath,
      canonicalPath: canon,
      dirPath: path.dirname(normPath),
      fileName: path.basename(normPath),
      mediaKind: safeKind,
      sizeBytes: fpInfo.sizeBytes,
      mtimeMs: fpInfo.mtimeMs,
      fingerprint: fpInfo.fingerprint,
      nextSeq: safeNextSeq,
      annotations: clean,
      updatedAt: now,
      lastSeenAt: now,
      previousFileName: existing?.previousFileName || '',
      previousFilePath: existing?.previousFilePath || '',
    };
    const candidate = new Map(this.records);
    candidate.set(recordId, rec);
    try {
      this.#commitMap(candidate);
    } catch (err) {
      return { ok: false, error: `批注保存写盘失败（原记录已保留）：${err?.message || err}` };
    }

    const pendingCount = clean.filter((a) => a.status !== 'sent').length;
    const sentCount = clean.length - pendingCount;
    return {
      ok: true,
      recordId,
      fileExists: targetExists,
      pendingCount,
      sentCount,
      totalCount: clean.length,
      updatedAt: now,
    };
  }

  listRecords({ checkExists = true, mediaKind = '' } = {}) {
    const out = [];
    for (const rec of this.records.values()) {
      if (mediaKind && rec.mediaKind !== mediaKind) continue;
      if (!rec.annotations || !rec.annotations.length) continue;
      out.push(summarizeRecord(rec, { checkExists }));
    }
    out.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
    return { ok: true, records: out };
  }

  getRecordById(recordId) {
    const rec = this.records.get(String(recordId || ''));
    if (!rec) return null;
    return JSON.parse(JSON.stringify(rec));
  }

  relinkRecord(recordId, targetRawPath, { mode = 'move' } = {}) {
    const src = this.records.get(String(recordId || ''));
    if (!src) return { ok: false, error: 'Annotation record not found' };
    const normTarget = normalizeFilePath(targetRawPath);
    if (!normTarget) return { ok: false, error: 'Invalid target media path' };
    const targetCanon = canonicalKey(normTarget);
    const fpInfo = computeMediaFingerprint(normTarget);
    const now = Date.now();

    const existingTarget = this.#findByCanonicalPath(targetCanon);
    const incomingAnns = Array.isArray(src.annotations) ? src.annotations : [];

    if (mode === 'copy') {
      const baseAnns = existingTarget ? existingTarget.annotations.slice() : [];
      if (baseAnns.length + incomingAnns.length > MAX_ANNOTATIONS_PER_FILE) {
        return {
          ok: false,
          capacityExceeded: true,
          currentCount: baseAnns.length,
          incomingCount: incomingAnns.length,
          maxAnnotations: MAX_ANNOTATIONS_PER_FILE,
          error: `复制合并后批注总数（${baseAnns.length + incomingAnns.length}）超过单文件上限（${MAX_ANNOTATIONS_PER_FILE}），已取消操作以保留原批注记录`,
        };
      }
      const startSeq = existingTarget
        ? Math.max(Number(existingTarget.nextSeq || 1), baseAnns.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0) + 1)
        : 1;
      const cloned = cloneAnnotationsWithFreshIds(incomingAnns, startSeq);
      const merged = sanitizeAnnotationsList([...baseAnns, ...cloned]);
      const maxSeq = merged.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0);
      const destId = existingTarget ? existingTarget.recordId : makeUid('annrec');
      const destRec = {
        recordId: destId,
        filePath: normTarget,
        canonicalPath: targetCanon,
        dirPath: path.dirname(normTarget),
        fileName: path.basename(normTarget),
        mediaKind: sanitizeMediaKind(src.mediaKind),
        sizeBytes: fpInfo.exists ? fpInfo.sizeBytes : (existingTarget?.sizeBytes || 0),
        mtimeMs: fpInfo.exists ? fpInfo.mtimeMs : (existingTarget?.mtimeMs || 0),
        fingerprint: fpInfo.fingerprint || existingTarget?.fingerprint || '',
        nextSeq: maxSeq + 1,
        annotations: merged,
        updatedAt: now,
        lastSeenAt: now,
        previousFileName: src.fileName || '',
        previousFilePath: src.filePath || '',
      };
      const candidate = new Map(this.records);
      candidate.set(destId, destRec);
      try {
        this.#commitMap(candidate);
      } catch (err) {
        return { ok: false, error: `批注存档写入失败（原记录未变动）：${err?.message || err}` };
      }
      return { ok: true, mode: 'copy', record: JSON.parse(JSON.stringify(destRec)) };
    }

    // mode === 'move'
    if (existingTarget && existingTarget.recordId !== src.recordId) {
      const baseAnns = Array.isArray(existingTarget.annotations) ? existingTarget.annotations : [];
      if (baseAnns.length + incomingAnns.length > MAX_ANNOTATIONS_PER_FILE) {
        return {
          ok: false,
          capacityExceeded: true,
          currentCount: baseAnns.length,
          incomingCount: incomingAnns.length,
          maxAnnotations: MAX_ANNOTATIONS_PER_FILE,
          error: `合并后批注总数（${baseAnns.length + incomingAnns.length}）超过单文件上限（${MAX_ANNOTATIONS_PER_FILE}），已取消迁移以防源批注丢失`,
        };
      }
      const startSeq = Math.max(
        Number(existingTarget.nextSeq || 1),
        baseAnns.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0) + 1
      );
      const movedAnns = cloneAnnotationsWithFreshIds(incomingAnns, startSeq);
      const mergedAnns = sanitizeAnnotationsList([...baseAnns, ...movedAnns]);
      const maxSeq = mergedAnns.reduce((m, a) => Math.max(m, Number(a.seq || 0)), 0);
      const nextTarget = {
        ...existingTarget,
        annotations: mergedAnns,
        nextSeq: maxSeq + 1,
        sizeBytes: fpInfo.exists ? fpInfo.sizeBytes : existingTarget.sizeBytes,
        mtimeMs: fpInfo.exists ? fpInfo.mtimeMs : existingTarget.mtimeMs,
        fingerprint: fpInfo.exists && fpInfo.fingerprint ? fpInfo.fingerprint : existingTarget.fingerprint,
        updatedAt: now,
        lastSeenAt: now,
      };
      const candidate = new Map(this.records);
      candidate.set(existingTarget.recordId, nextTarget);
      candidate.delete(src.recordId);
      try {
        this.#commitMap(candidate);
      } catch (err) {
        return { ok: false, error: `批注合并写入失败（源记录已保留）：${err?.message || err}` };
      }
      return { ok: true, mode: 'move', merged: true, record: JSON.parse(JSON.stringify(nextTarget)) };
    }

    const nextSrc = {
      ...src,
      previousFilePath: src.filePath,
      previousFileName: src.fileName,
      filePath: normTarget,
      canonicalPath: targetCanon,
      dirPath: path.dirname(normTarget),
      fileName: path.basename(normTarget),
      sizeBytes: fpInfo.exists ? fpInfo.sizeBytes : src.sizeBytes,
      mtimeMs: fpInfo.exists ? fpInfo.mtimeMs : src.mtimeMs,
      fingerprint: fpInfo.exists && fpInfo.fingerprint ? fpInfo.fingerprint : src.fingerprint,
      updatedAt: now,
      lastSeenAt: now,
    };
    const candidate = new Map(this.records);
    candidate.set(src.recordId, nextSrc);
    try {
      this.#commitMap(candidate);
    } catch (err) {
      return { ok: false, error: `批注重绑写入失败（原记录已保留）：${err?.message || err}` };
    }
    return { ok: true, mode: 'move', merged: false, record: JSON.parse(JSON.stringify(nextSrc)) };
  }

  deleteRecord(recordId) {
    const id = String(recordId || '');
    if (!this.records.has(id)) return { ok: true, deleted: false };
    const candidate = new Map(this.records);
    candidate.delete(id);
    try {
      this.#commitMap(candidate);
    } catch (err) {
      return { ok: false, error: `删除批注写盘失败（原记录已保留）：${err?.message || err}` };
    }
    return { ok: true, deleted: true };
  }

  pruneMissingRecords() {
    const candidate = new Map(this.records);
    let removedCount = 0;
    for (const [id, rec] of candidate.entries()) {
      if (!safeFileExists(rec.filePath, rec.mediaKind)) {
        candidate.delete(id);
        removedCount += 1;
      }
    }
    if (removedCount > 0) {
      try {
        this.#commitMap(candidate);
      } catch (err) {
        return { ok: false, error: `清理失效批注写盘失败（原记录已保留）：${err?.message || err}` };
      }
    }
    return { ok: true, removedCount };
  }

  getStats() {
    let pendingRecords = 0;
    let missingRecords = 0;
    for (const rec of this.records.values()) {
      if (rec.annotations.some((a) => a.status !== 'sent')) pendingRecords += 1;
      if (!safeFileExists(rec.filePath, rec.mediaKind)) missingRecords += 1;
    }
    return {
      totalRecords: this.records.size,
      pendingRecords,
      missingRecords,
    };
  }
}
