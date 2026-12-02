import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeBuffer } from './encoding.mjs';
import {
  buildBasenameMultiIndex,
  extractRawMarkdownRefs,
  resolveMarkdownRef,
} from './md_ref_resolver.mjs';
import {
  canonicalKey,
  isBlockedUncPath,
  isSensitiveFilePath,
  normalizeFilePath,
  resolveSafeDirPath,
  resolveSafeReadPath,
} from './security.mjs';

function readFileBoundedSync(filePath, maxBytes) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > maxBytes) return null;
    const cap = maxBytes + 1;
    const buf = Buffer.allocUnsafe(Math.min(cap, Math.max(1, st.size + 1)));
    let offset = 0;
    while (offset < cap) {
      const n = fs.readSync(fd, buf, offset, buf.length - offset, null);
      if (n <= 0) break;
      offset += n;
      if (offset > maxBytes) return null;
      if (offset === buf.length && offset < cap) {
        // File grew between fstat and read — verify no extra bytes beyond maxBytes
        const probe = Buffer.allocUnsafe(1);
        const extra = fs.readSync(fd, probe, 0, 1, null);
        if (extra > 0) return null;
        break;
      }
    }
    return buf.subarray(0, offset);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

async function readFileBoundedAsync(filePath, maxBytes) {
  let fh = null;
  try {
    fh = await fsp.open(filePath, 'r');
    const st = await fh.stat();
    if (!st.isFile() || st.size > maxBytes) return null;
    const cap = maxBytes + 1;
    const buf = Buffer.allocUnsafe(Math.min(cap, Math.max(1, st.size + 1)));
    let offset = 0;
    while (offset < cap) {
      const { bytesRead } = await fh.read(buf, offset, buf.length - offset, null);
      if (bytesRead <= 0) break;
      offset += bytesRead;
      if (offset > maxBytes) return null;
      if (offset === buf.length && offset < cap) {
        const probe = Buffer.allocUnsafe(1);
        const { bytesRead: extra } = await fh.read(probe, 0, 1, null);
        if (extra > 0) return null;
        break;
      }
    }
    return buf.subarray(0, offset);
  } catch {
    return null;
  } finally {
    if (fh !== null) {
      try { await fh.close(); } catch {}
    }
  }
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.svn',
  '.hg',
  'dist',
  'build',
  'out',
  'backups',
  '.venv',
  'venv',
  '__pycache__',
  '.obsidian',
  '.next',
  'target',
  '.system_generated',
  'scratch',
  'browser_sandbox',
]);

const MAX_MD_BYTES = 2 * 1024 * 1024;
const MAX_SCAN_FILES = 12000;
const AUTO_RESCAN_COOLDOWN_MS = 60000;
const MD_FILE_EXT_RE = /\.(?:md|mdx|markdown)$/i;
const SKIP_BACKLINK_CATEGORIES = new Set([
  'wildcard_pattern',
  'blocked_sensitive',
  'blocked_unc_or_device',
  'invalid_path_syntax',
  'ambiguous_name',
  'remote_url',
  'anchor_link',
]);

function extractMarkdownTitle(text, fallbackPath) {
  const lines = String(text || '').split(/\r?\n/, 25);
  for (const line of lines) {
    const m = /^\s*#\s+(.+?)\s*$/.exec(line);
    if (m && m[1]) return m[1].replace(/[*_`]/g, '').trim().slice(0, 80);
  }
  return path.basename(fallbackPath || 'Untitled.md');
}

const fsp = fs.promises;

function yieldToEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function dedupeRoots(roots = []) {
  const out = [];
  const seen = new Set();
  for (const raw of roots) {
    const norm = normalizeFilePath(raw);
    if (!norm) continue;
    const key = canonicalKey(norm);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

function outlinkSortRank(item) {
  if (!item) return 9;
  if (item.openable) return 0;
  if (item.exists) return 1;
  if (item.category === 'wildcard_pattern' && Array.isArray(item.matchedFiles) && item.matchedFiles.length > 0) return 2;
  if (item.category === 'ambiguous_name') return 3;
  if (item.category === 'missing_file') return 4;
  return 5;
}

export class BacklinkIndex {
  constructor(options = {}) {
    this.workspaceRoots = dedupeRoots(Array.isArray(options.workspaceRoots) ? options.workspaceRoots : []);
    this.extraScanDirs = dedupeRoots(Array.isArray(options.extraScanDirs) ? options.extraScanDirs : []);
    this.scanWorkspace = options.scanWorkspace !== false;
    this.scanArtifacts = options.scanArtifacts !== false;
    this.brainDir = options.brainDir || path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

    this.fileCache = new Map(); // canonicalKey -> { mtimeMs, size, path, title, isArtifact, convId, rawRefs }
    this.outlinksBySource = new Map(); // canonicalKey -> array
    this.backlinksByTarget = new Map(); // canonicalKey -> array
    this.allFiles = new Map(); // canonicalKey -> { path, name, ext, isArtifact, convId, mtimeMs }
    this.lastScanMs = 0;
    this.scanning = false;
    this.configDirty = false;
    this.scanCapped = false;
    this.disposed = false;
    this._bgRescanTimer = null;
    this._activeScanPromise = null;
    this._activeScanConfigVersion = -1;
    this._activeScanForce = false;
    this._scanWaiters = new Set();
    this._pendingRescan = null;
    this._configVersion = 0;
    this._scanEpoch = 0;
  }

  dispose() {
    this.disposed = true;
    this._pendingRescan = null;
    if (this._bgRescanTimer) {
      clearTimeout(this._bgRescanTimer);
      this._bgRescanTimer = null;
    }
    this.#notifyScanWaiters();
  }

  #notifyScanWaiters() {
    if (!this._scanWaiters.size) return;
    const waiters = Array.from(this._scanWaiters);
    this._scanWaiters.clear();
    for (const fn of waiters) {
      try { fn(); } catch {}
    }
  }

  updateConfig({ workspaceRoots, extraScanDirs, scanWorkspace, scanArtifacts, brainDir } = {}) {
    let changed = false;
    if (Array.isArray(workspaceRoots)) {
      const next = dedupeRoots(workspaceRoots);
      if (next.join('|') !== this.workspaceRoots.join('|')) {
        this.workspaceRoots = next;
        changed = true;
      }
    }
    if (Array.isArray(extraScanDirs)) {
      const next = dedupeRoots(extraScanDirs);
      if (next.join('|') !== this.extraScanDirs.join('|')) {
        this.extraScanDirs = next;
        changed = true;
      }
    }
    if (typeof scanWorkspace === 'boolean' && scanWorkspace !== this.scanWorkspace) {
      this.scanWorkspace = scanWorkspace;
      changed = true;
    }
    if (typeof scanArtifacts === 'boolean' && scanArtifacts !== this.scanArtifacts) {
      this.scanArtifacts = scanArtifacts;
      changed = true;
    }
    if (typeof brainDir === 'string' && brainDir) {
      const next = normalizeFilePath(brainDir);
      if (next !== this.brainDir) {
        this.brainDir = next;
        changed = true;
      }
    }
    if (changed) {
      this.configDirty = true;
      this._configVersion += 1;
    }
    return changed;
  }

  scheduleBackgroundRescan({ cooldownMs = AUTO_RESCAN_COOLDOWN_MS, force = false } = {}) {
    if (this.disposed) return;
    const stale =
      force ||
      this.configDirty ||
      this.lastScanMs === 0 ||
      Date.now() - this.lastScanMs > cooldownMs;
    if (!stale) return;
    if (this._activeScanPromise) {
      if (force || this.configDirty) {
        this._pendingRescan = { force: Boolean(this._pendingRescan?.force || force) };
      }
      return;
    }
    if (this.scanning || this._bgRescanTimer) return;
    this._bgRescanTimer = setTimeout(() => {
      this._bgRescanTimer = null;
      if (this.disposed) return;
      void this.rescanAsync({ force }).catch(() => {});
    }, 15);
    this._bgRescanTimer.unref?.();
  }

  async ensureFreshAsync({ maxWaitMs = 220, force = false } = {}) {
    if (this.disposed) return this.getStats();
    const needsImmediateScan = force || this.configDirty || this.lastScanMs === 0;
    if (!needsImmediateScan) {
      this.scheduleBackgroundRescan();
      return this.getStats();
    }
    const scanPromise = this.rescanAsync({ force });
    void scanPromise.catch(() => {});
    const waitMs = Math.max(0, Number(maxWaitMs) || 0);
    if (waitMs <= 0 || !this._activeScanPromise) {
      return this.getStats();
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this._scanWaiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, waitMs);
      timer.unref?.();
      this._scanWaiters.add(finish);
      if (!this._activeScanPromise) finish();
    });
    return this.getStats();
  }

  #walkDir(
    dirPath,
    {
      isArtifact = false,
      convId = '',
      maxDepth = 8,
      depth = 0,
      outFiles = [],
      allFilesMap = this.allFiles,
      visitedDirs = new Map(),
      capState = null,
    } = {}
  ) {
    if (depth > maxDepth || !dirPath || allFilesMap.size >= MAX_SCAN_FILES) {
      if (allFilesMap.size >= MAX_SCAN_FILES) {
        if (capState) capState.capped = true;
        else this.scanCapped = true;
      }
      return;
    }
    const remainingDepth = maxDepth - depth;
    const dirKey = canonicalKey(dirPath);
    if ((visitedDirs.get(dirKey) ?? -1) >= remainingDepth) return;
    visitedDirs.set(dirKey, remainingDepth);

    let entries;
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (allFilesMap.size >= MAX_SCAN_FILES) {
        if (capState) capState.capped = true;
        else this.scanCapped = true;
        return;
      }
      if (SKIP_DIRS.has(ent.name)) continue;
      if (ent.name.startsWith('.') && ent.name !== '.agents') continue;
      const full = path.join(dirPath, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        this.#walkDir(full, {
          isArtifact,
          convId,
          maxDepth,
          depth: depth + 1,
          outFiles,
          allFilesMap,
          visitedDirs,
          capState,
        });
      } else if (ent.isFile()) {
        if (isSensitiveFilePath(full)) continue;
        let st;
        try {
          st = fs.statSync(full);
        } catch {
          continue;
        }
        const key = canonicalKey(full);
        const ext = path.extname(ent.name).toLowerCase();
        allFilesMap.set(key, {
          path: full,
          key,
          name: ent.name,
          ext,
          isArtifact,
          convId,
          mtimeMs: st.mtimeMs,
          size: st.size,
        });
        if (MD_FILE_EXT_RE.test(ent.name) && st.size <= MAX_MD_BYTES) {
          outFiles.push({ path: full, key, mtimeMs: st.mtimeMs, size: st.size, isArtifact, convId });
        }
      }
    }
  }

  async #walkDirAsync(
    dirPath,
    {
      isArtifact = false,
      convId = '',
      maxDepth = 8,
      depth = 0,
      outFiles = [],
      allFilesMap,
      visitedDirs,
      capState,
      maybeYield,
    }
  ) {
    if (this.disposed || depth > maxDepth || !dirPath || allFilesMap.size >= MAX_SCAN_FILES) {
      if (allFilesMap.size >= MAX_SCAN_FILES) capState.capped = true;
      return;
    }
    const remainingDepth = maxDepth - depth;
    const dirKey = canonicalKey(dirPath);
    if ((visitedDirs.get(dirKey) ?? -1) >= remainingDepth) return;
    visitedDirs.set(dirKey, remainingDepth);

    let entries;
    try {
      entries = await fsp.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (this.disposed) return;
      if (allFilesMap.size >= MAX_SCAN_FILES) {
        capState.capped = true;
        return;
      }
      if (SKIP_DIRS.has(ent.name)) continue;
      if (ent.name.startsWith('.') && ent.name !== '.agents') continue;
      const full = path.join(dirPath, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        await this.#walkDirAsync(full, {
          isArtifact,
          convId,
          maxDepth,
          depth: depth + 1,
          outFiles,
          allFilesMap,
          visitedDirs,
          capState,
          maybeYield,
        });
      } else if (ent.isFile()) {
        if (isSensitiveFilePath(full)) continue;
        let st;
        try {
          st = await fsp.stat(full);
        } catch {
          continue;
        }
        const key = canonicalKey(full);
        const ext = path.extname(ent.name).toLowerCase();
        allFilesMap.set(key, {
          path: full,
          key,
          name: ent.name,
          ext,
          isArtifact,
          convId,
          mtimeMs: st.mtimeMs,
          size: st.size,
        });
        if (MD_FILE_EXT_RE.test(ent.name) && st.size <= MAX_MD_BYTES) {
          outFiles.push({ path: full, key, mtimeMs: st.mtimeMs, size: st.size, isArtifact, convId });
        }
      }
      await maybeYield();
    }
  }

  #collectMarkdownTargets({ allFilesMap = this.allFiles, capState = null } = {}) {
    allFilesMap.clear();
    if (capState) capState.capped = false;
    else this.scanCapped = false;
    const mdFiles = [];
    const seenKeys = new Set();
    const visitedDirs = new Map();

    const pushUnique = (item) => {
      if (!seenKeys.has(item.key)) {
        seenKeys.add(item.key);
        mdFiles.push(item);
      }
    };

    const roots = dedupeRoots([
      ...(this.scanWorkspace ? this.workspaceRoots : []),
      ...this.extraScanDirs,
    ]);

    for (const root of roots) {
      const safeRoot = root ? resolveSafeDirPath(root) : { ok: false };
      if (!safeRoot.ok) continue;
      const batch = [];
      this.#walkDir(safeRoot.dirPath, {
        isArtifact: false,
        maxDepth: 8,
        outFiles: batch,
        allFilesMap,
        visitedDirs,
        capState,
      });
      batch.forEach(pushUnique);
    }

    const safeBrain = this.scanArtifacts && this.brainDir ? resolveSafeDirPath(this.brainDir) : { ok: false };
    if (safeBrain.ok) {
      let convDirs = [];
      try {
        convDirs = fs.readdirSync(safeBrain.dirPath, { withFileTypes: true });
      } catch {}
      for (const d of convDirs) {
        if (!d.isDirectory() || SKIP_DIRS.has(d.name)) continue;
        const convPath = path.join(safeBrain.dirPath, d.name);
        const batch = [];
        this.#walkDir(convPath, {
          isArtifact: true,
          convId: d.name,
          maxDepth: 3,
          outFiles: batch,
          allFilesMap,
          visitedDirs,
          capState,
        });
        batch.forEach(pushUnique);
      }
    }

    return mdFiles;
  }

  async #collectMarkdownTargetsAsync({ roots, scanArtifacts, brainDir, allFilesMap, capState, maybeYield }) {
    const mdFiles = [];
    const seenKeys = new Set();
    const visitedDirs = new Map();

    const pushUnique = (item) => {
      if (!seenKeys.has(item.key)) {
        seenKeys.add(item.key);
        mdFiles.push(item);
      }
    };

    for (const root of roots) {
      if (this.disposed) return mdFiles;
      const safeRoot = root ? resolveSafeDirPath(root) : { ok: false };
      if (!safeRoot.ok) continue;
      const batch = [];
      await this.#walkDirAsync(safeRoot.dirPath, {
        isArtifact: false,
        maxDepth: 8,
        outFiles: batch,
        allFilesMap,
        visitedDirs,
        capState,
        maybeYield,
      });
      batch.forEach(pushUnique);
    }

    const safeBrain = !this.disposed && scanArtifacts && brainDir ? resolveSafeDirPath(brainDir) : { ok: false };
    if (safeBrain.ok) {
      let convDirs = [];
      try {
        convDirs = await fsp.readdir(safeBrain.dirPath, { withFileTypes: true });
      } catch {}
      for (const d of convDirs) {
        if (this.disposed) return mdFiles;
        if (!d.isDirectory() || SKIP_DIRS.has(d.name)) continue;
        const convPath = path.join(safeBrain.dirPath, d.name);
        const batch = [];
        await this.#walkDirAsync(convPath, {
          isArtifact: true,
          convId: d.name,
          maxDepth: 3,
          outFiles: batch,
          allFilesMap,
          visitedDirs,
          capState,
          maybeYield,
        });
        batch.forEach(pushUnique);
        await maybeYield();
      }
    }

    return mdFiles;
  }

  #extractRawRefs(text, { sourceDir = '' } = {}) {
    return extractRawMarkdownRefs(text, {
      sourceDir,
      allowExistingDir: true,
      allowWildcard: true,
    });
  }

  #buildBasenameMap(allFilesMap = this.allFiles) {
    const basenameMap = new Map();
    for (const f of allFilesMap.values()) {
      const lower = f.name.toLowerCase();
      if (!basenameMap.has(lower)) basenameMap.set(lower, f.path);
    }
    return basenameMap;
  }

  #resolveOutlinksForRefs(
    mdPath,
    rawRefs,
    basenameMap,
    resolveMemo = null,
    basenameMultiMap = null,
    { searchRoots = null, allFilesMap = this.allFiles } = {}
  ) {
    const sourceDir = path.dirname(mdPath);
    const effectiveRoots = searchRoots || dedupeRoots([...this.workspaceRoots, ...this.extraScanDirs]);
    const effectiveMulti = basenameMultiMap || buildBasenameMultiIndex(allFilesMap);
    const outlinks = [];
    const dedupOut = new Set();

    for (const ref of rawRefs) {
      const memoKey = `${sourceDir}|${ref.kind}|${ref.rawTarget}`;
      let baseResolved = resolveMemo?.get(memoKey);
      if (!baseResolved) {
        baseResolved = resolveMarkdownRef({
          rawTarget: ref.rawTarget,
          kind: ref.kind,
          label: ref.label,
          line: ref.line,
          snippet: ref.snippet,
          sourcePath: mdPath,
          sourceDir,
          searchRoots: effectiveRoots,
          allFilesMap,
          basenameMultiMap: effectiveMulti,
          basenameMap,
        });
        if (resolveMemo) resolveMemo.set(memoKey, baseResolved);
      }
      if (!baseResolved) continue;
      const outKey = `${baseResolved.resolvedKey || baseResolved.rawTarget}|${ref.line}`;
      if (dedupOut.has(outKey)) continue;
      dedupOut.add(outKey);

      outlinks.push({
        ...baseResolved,
        kind: ref.kind,
        label: ref.label || baseResolved.label || path.basename(baseResolved.resolvedPath || ref.rawTarget),
        line: ref.line,
        lineStart: baseResolved.explicitLineStart || ref.line,
        snippet: ref.snippet,
      });
    }
    return outlinks;
  }

  async #resolveOutlinksForRefsAsync(
    mdPath,
    rawRefs,
    basenameMap,
    resolveMemo,
    basenameMultiMap,
    { searchRoots, allFilesMap, maybeYield }
  ) {
    const sourceDir = path.dirname(mdPath);
    const effectiveMulti = basenameMultiMap || buildBasenameMultiIndex(allFilesMap);
    const outlinks = [];
    const dedupOut = new Set();

    for (const ref of rawRefs) {
      if (this.disposed) return outlinks;
      const memoKey = `${sourceDir}|${ref.kind}|${ref.rawTarget}`;
      let baseResolved = resolveMemo?.get(memoKey);
      if (!baseResolved) {
        baseResolved = resolveMarkdownRef({
          rawTarget: ref.rawTarget,
          kind: ref.kind,
          label: ref.label,
          line: ref.line,
          snippet: ref.snippet,
          sourcePath: mdPath,
          sourceDir,
          searchRoots,
          allFilesMap,
          basenameMultiMap: effectiveMulti,
          basenameMap,
        });
        if (resolveMemo) resolveMemo.set(memoKey, baseResolved);
      }
      if (!baseResolved) continue;
      const outKey = `${baseResolved.resolvedKey || baseResolved.rawTarget}|${ref.line}`;
      if (dedupOut.has(outKey)) continue;
      dedupOut.add(outKey);

      outlinks.push({
        ...baseResolved,
        kind: ref.kind,
        label: ref.label || baseResolved.label || path.basename(baseResolved.resolvedPath || ref.rawTarget),
        line: ref.line,
        lineStart: baseResolved.explicitLineStart || ref.line,
        snippet: ref.snippet,
      });
      await maybeYield();
    }
    return outlinks;
  }

  rescan({ force = false } = {}) {
    if (this.scanning && !this._activeScanPromise) return this.getStats();
    const myEpoch = ++this._scanEpoch;
    const startConfigVersion = this._configVersion;
    const prevScanning = this.scanning;
    this.scanning = true;
    try {
      const nextAllFiles = new Map();
      const capState = { capped: false };
      const mdFiles = this.#collectMarkdownTargets({ allFilesMap: nextAllFiles, capState });
      const activeKeys = new Set(mdFiles.map((f) => f.key));
      const nextFileCache = new Map();

      for (const [cachedKey, cachedVal] of this.fileCache.entries()) {
        if (activeKeys.has(cachedKey)) nextFileCache.set(cachedKey, cachedVal);
      }

      const basenameMap = this.#buildBasenameMap(nextAllFiles);
      const basenameMultiMap = buildBasenameMultiIndex(nextAllFiles);
      const searchRoots = dedupeRoots([...this.workspaceRoots, ...this.extraScanDirs]);
      const resolveMemo = new Map();

      for (const f of mdFiles) {
        const cached = nextFileCache.get(f.key);
        if (!force && cached && cached.mtimeMs === f.mtimeMs && cached.size === f.size) {
          nextFileCache.set(f.key, {
            mtimeMs: f.mtimeMs,
            size: f.size,
            path: f.path,
            key: f.key,
            title: cached.title,
            isArtifact: f.isArtifact,
            convId: f.convId,
            rawRefs: cached.rawRefs,
          });
          continue;
        }
        const rawBuf = readFileBoundedSync(f.path, MAX_MD_BYTES);
        if (!rawBuf) continue;
        const decoded = decodeBuffer(rawBuf);
        if (decoded.isBinary) continue;
        const title = extractMarkdownTitle(decoded.text, f.path);
        const rawRefs = this.#extractRawRefs(decoded.text, { sourceDir: path.dirname(f.path) });
        nextFileCache.set(f.key, {
          mtimeMs: f.mtimeMs,
          size: f.size,
          path: f.path,
          key: f.key,
          title,
          isArtifact: f.isArtifact,
          convId: f.convId,
          rawRefs,
        });
      }

      const nextOutlinks = new Map();
      const nextBacklinks = new Map();

      for (const entry of nextFileCache.values()) {
        const outlinks = this.#resolveOutlinksForRefs(entry.path, entry.rawRefs, basenameMap, resolveMemo, basenameMultiMap, {
          searchRoots,
          allFilesMap: nextAllFiles,
        });
        for (const outItem of outlinks) {
          if (!outItem.resolvedKey || SKIP_BACKLINK_CATEGORIES.has(outItem.category)) continue;
          if (!nextBacklinks.has(outItem.resolvedKey)) {
            nextBacklinks.set(outItem.resolvedKey, []);
          }
          nextBacklinks.get(outItem.resolvedKey).push({
            sourcePath: entry.path,
            sourceKey: entry.key,
            sourceTitle: entry.title,
            isArtifact: entry.isArtifact,
            convId: entry.convId,
            line: outItem.line,
            label: outItem.label,
            snippet: outItem.snippet,
          });
        }
        nextOutlinks.set(entry.key, outlinks);
      }

      if (this._scanEpoch === myEpoch) {
        this.allFiles = nextAllFiles;
        this.fileCache = nextFileCache;
        this.outlinksBySource = nextOutlinks;
        this.backlinksByTarget = nextBacklinks;
        this.scanCapped = capState.capped;
        this.lastScanMs = Date.now();
        if (this._configVersion === startConfigVersion) {
          this.configDirty = false;
        }
      }
      return this.getStats();
    } finally {
      this.scanning = prevScanning && Boolean(this._activeScanPromise);
    }
  }

  async rescanAsync({ force = false, budgetMs = 8 } = {}) {
    if (this.disposed) return this.getStats();
    if (this._activeScanPromise) {
      const activeSatisfies =
        this._activeScanConfigVersion === this._configVersion && (!force || this._activeScanForce);
      if (activeSatisfies) {
        return this._activeScanPromise;
      }
      this._pendingRescan = { force: Boolean(this._pendingRescan?.force || force) };
      for (let pass = 0; pass < 4 && this._activeScanPromise && !this.disposed; pass++) {
        try {
          await this._activeScanPromise;
        } catch {}
        if (!this._activeScanPromise) {
          return this.rescanAsync({ force, budgetMs });
        }
        if (this._activeScanConfigVersion === this._configVersion && (!force || this._activeScanForce)) {
          return this._activeScanPromise;
        }
      }
      return this.getStats();
    }

    const sliceBudget = Math.max(2, Number(budgetMs) || 8);
    const startConfigVersion = this._configVersion;
    const myForce = Boolean(force);
    this._activeScanConfigVersion = startConfigVersion;
    this._activeScanForce = myForce;

    const job = (async () => {
      const myEpoch = ++this._scanEpoch;
      const rootsSnapshot = dedupeRoots([
        ...(this.scanWorkspace ? this.workspaceRoots : []),
        ...this.extraScanDirs,
      ]);
      const searchRoots = dedupeRoots([...this.workspaceRoots, ...this.extraScanDirs]);
      const scanArtifacts = this.scanArtifacts;
      const brainDir = this.brainDir;
      this.scanning = true;

      const isStaleRun = () =>
        this.disposed || this._scanEpoch !== myEpoch || this._configVersion !== startConfigVersion;

      let sliceStart = performance.now();
      const maybeYield = async () => {
        if (performance.now() - sliceStart >= sliceBudget) {
          await yieldToEventLoop();
          sliceStart = performance.now();
        }
      };

      try {
        const nextAllFiles = new Map();
        const capState = { capped: false };
        const mdFiles = await this.#collectMarkdownTargetsAsync({
          roots: rootsSnapshot,
          scanArtifacts,
          brainDir,
          allFilesMap: nextAllFiles,
          capState,
          maybeYield,
        });
        if (isStaleRun()) return this.getStats();

        const activeKeys = new Set(mdFiles.map((f) => f.key));
        const nextFileCache = new Map();
        for (const [cachedKey, cachedVal] of this.fileCache.entries()) {
          if (activeKeys.has(cachedKey)) nextFileCache.set(cachedKey, cachedVal);
        }

        const basenameMap = this.#buildBasenameMap(nextAllFiles);
        const basenameMultiMap = buildBasenameMultiIndex(nextAllFiles);
        const resolveMemo = new Map();

        for (const f of mdFiles) {
          if (isStaleRun()) return this.getStats();
          const cached = nextFileCache.get(f.key);
          if (!myForce && cached && cached.mtimeMs === f.mtimeMs && cached.size === f.size) {
            nextFileCache.set(f.key, {
              mtimeMs: f.mtimeMs,
              size: f.size,
              path: f.path,
              key: f.key,
              title: cached.title,
              isArtifact: f.isArtifact,
              convId: f.convId,
              rawRefs: cached.rawRefs,
            });
            await maybeYield();
            continue;
          }
          const rawBuf = await readFileBoundedAsync(f.path, MAX_MD_BYTES);
          if (!rawBuf) continue;
          if (isStaleRun()) return this.getStats();
          const decoded = decodeBuffer(rawBuf);
          if (!decoded.isBinary) {
            const title = extractMarkdownTitle(decoded.text, f.path);
            const rawRefs = this.#extractRawRefs(decoded.text, { sourceDir: path.dirname(f.path) });
            nextFileCache.set(f.key, {
              mtimeMs: f.mtimeMs,
              size: f.size,
              path: f.path,
              key: f.key,
              title,
              isArtifact: f.isArtifact,
              convId: f.convId,
              rawRefs,
            });
          }
          await maybeYield();
        }

        const nextOutlinks = new Map();
        const nextBacklinks = new Map();

        for (const entry of nextFileCache.values()) {
          if (isStaleRun()) return this.getStats();
          const outlinks = await this.#resolveOutlinksForRefsAsync(
            entry.path,
            entry.rawRefs,
            basenameMap,
            resolveMemo,
            basenameMultiMap,
            { searchRoots, allFilesMap: nextAllFiles, maybeYield }
          );
          for (const outItem of outlinks) {
            if (!outItem.resolvedKey || SKIP_BACKLINK_CATEGORIES.has(outItem.category)) continue;
            if (!nextBacklinks.has(outItem.resolvedKey)) {
              nextBacklinks.set(outItem.resolvedKey, []);
            }
            nextBacklinks.get(outItem.resolvedKey).push({
              sourcePath: entry.path,
              sourceKey: entry.key,
              sourceTitle: entry.title,
              isArtifact: entry.isArtifact,
              convId: entry.convId,
              line: outItem.line,
              label: outItem.label,
              snippet: outItem.snippet,
            });
          }
          nextOutlinks.set(entry.key, outlinks);
          await maybeYield();
        }

        if (!isStaleRun()) {
          this.allFiles = nextAllFiles;
          this.fileCache = nextFileCache;
          this.outlinksBySource = nextOutlinks;
          this.backlinksByTarget = nextBacklinks;
          this.scanCapped = capState.capped;
          this.lastScanMs = Date.now();
          this.configDirty = false;
        }
        return this.getStats();
      } finally {
        if (this._activeScanPromise === job) {
          this._activeScanPromise = null;
          this._activeScanConfigVersion = -1;
          this._activeScanForce = false;
        }
        this.scanning = false;
        this.#notifyScanWaiters();
        const queued = this._pendingRescan;
        this._pendingRescan = null;
        if (!this.disposed && (queued || this.configDirty)) {
          this.scheduleBackgroundRescan({ cooldownMs: 0, force: Boolean(queued?.force) });
        }
      }
    })();

    this._activeScanPromise = job;
    return job;
  }

  getStats() {
    let totalBacklinks = 0;
    for (const arr of this.backlinksByTarget.values()) totalBacklinks += arr.length;
    return {
      markdownFiles: this.fileCache.size,
      totalIndexedFiles: this.allFiles.size,
      totalLinks: totalBacklinks,
      lastScanMs: this.lastScanMs,
      scanCapped: this.scanCapped,
      workspaceRoots: [...this.workspaceRoots],
      extraScanDirs: [...this.extraScanDirs],
    };
  }

  getSearchRoots(extraRoots = []) {
    return dedupeRoots([...this.workspaceRoots, ...this.extraScanDirs, ...(Array.isArray(extraRoots) ? extraRoots : [])]);
  }

  resolveReference(sourcePath, rawTarget, { kind = 'inline_path', label = '', workspaceRoots = [] } = {}) {
    const normSource = normalizeFilePath(sourcePath || '');
    const sourceDir = normSource ? path.dirname(normSource) : '';
    const searchRoots = this.getSearchRoots(workspaceRoots);
    const basenameMultiMap = buildBasenameMultiIndex(this.allFiles);
    return resolveMarkdownRef({
      rawTarget,
      kind,
      label,
      sourcePath: normSource,
      sourceDir,
      searchRoots,
      allFilesMap: this.allFiles,
      basenameMultiMap,
    });
  }

  getLinksForFile(rawFilePath) {
    const norm = normalizeFilePath(rawFilePath);
    const key = canonicalKey(norm);
    const backlinks = this.backlinksByTarget.get(key) || [];
    let outlinks = this.outlinksBySource.get(key);
    const meta = this.fileCache.get(key);
    let title = meta?.title || path.basename(norm || '');
    const exists = norm && !isBlockedUncPath(norm) && !isSensitiveFilePath(norm) ? fs.existsSync(norm) : false;

    // On-demand outlink parsing for Markdown files opened outside workspace/brain roots
    if (!outlinks) {
      outlinks = [];
      if (norm && MD_FILE_EXT_RE.test(norm) && !isBlockedUncPath(norm) && !isSensitiveFilePath(norm)) {
        const safe = resolveSafeReadPath(norm);
        if (safe.ok && safe.stat.size <= MAX_MD_BYTES) {
          const rawBuf = readFileBoundedSync(safe.filePath, MAX_MD_BYTES);
          if (rawBuf) {
            const decoded = decodeBuffer(rawBuf);
            if (!decoded.isBinary) {
              title = extractMarkdownTitle(decoded.text, safe.filePath);
              const rawRefs = this.#extractRawRefs(decoded.text, { sourceDir: path.dirname(safe.filePath) });
              outlinks = this.#resolveOutlinksForRefs(
                safe.filePath,
                rawRefs,
                this.#buildBasenameMap(),
                new Map(),
                buildBasenameMultiIndex(this.allFiles)
              );
            }
          }
        }
      }
    }

    const sortedOutlinks = [...outlinks].sort(
      (a, b) => outlinkSortRank(a) - outlinkSortRank(b) || (a.line || 0) - (b.line || 0)
    );

    return {
      path: norm,
      key,
      title,
      exists,
      backlinks: [...backlinks].sort((a, b) => Number(b.isArtifact) - Number(a.isArtifact) || a.sourceTitle.localeCompare(b.sourceTitle)),
      outlinks: sortedOutlinks,
      stats: this.getStats(),
    };
  }

  listFiles({ filter = 'all', query = '', limit = 120 } = {}) {
    const q = String(query || '').trim().toLowerCase();
    const items = [];
    for (const f of this.allFiles.values()) {
      const isMd = MD_FILE_EXT_RE.test(f.name);
      if (filter === 'md' && !isMd) continue;
      if (filter === 'artifact' && !f.isArtifact) continue;
      const meta = this.fileCache.get(f.key);
      const backCount = (this.backlinksByTarget.get(f.key) || []).length;
      const outCount = (this.outlinksBySource.get(f.key) || []).length;
      const title = meta?.title || f.name;
      if (q && !title.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) {
        continue;
      }
      items.push({
        path: f.path,
        name: f.name,
        title,
        ext: f.ext,
        isArtifact: f.isArtifact,
        convId: f.convId,
        mtimeMs: f.mtimeMs,
        size: f.size,
        backlinkCount: backCount,
        outlinkCount: outCount,
      });
    }
    items.sort((a, b) => {
      if (a.isArtifact !== b.isArtifact) return a.isArtifact ? -1 : 1;
      if (b.outlinkCount !== a.outlinkCount) return b.outlinkCount - a.outlinkCount;
      return b.mtimeMs - a.mtimeMs;
    });
    return items.slice(0, Math.max(1, Math.min(500, Number(limit) || 120)));
  }
}
