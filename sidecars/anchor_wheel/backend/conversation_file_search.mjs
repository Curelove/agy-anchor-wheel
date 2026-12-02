import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalKey,
  isBlockedUncPath,
  isSensitiveFilePath,
  normalizeFilePath,
  resolveSafeReadPath,
} from './security.mjs';

export const FILE_SEARCH_CATEGORIES = Object.freeze([
  { id: 'all', label: '全部' },
  { id: 'video', label: '视频' },
  { id: 'audio', label: '音频' },
  { id: 'image', label: '图片' },
  { id: 'doc', label: '文档' },
  { id: 'cad3d', label: '工程三维' },
  { id: 'archive', label: '压缩包' },
]);

const CATEGORY_EXTENSION_MAP = Object.freeze({
  video: new Set([
    'mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v', 'flv', 'wmv', 'ts', 'm2ts', 'mpg', 'mpeg', 'ogv', '3gp',
  ]),
  audio: new Set([
    'wav', 'mp3', 'flac', 'm4a', 'ogg', 'opus', 'aac', 'aif', 'aiff', 'wma', 'mid', 'midi', 'amr', 'alac',
  ]),
  image: new Set([
    'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'tif', 'tiff', 'psd', 'psb', 'exr', 'hdr',
    'ico', 'avif', 'heic', 'heif', 'tga', 'dds', 'raw', 'cr2', 'nef', 'dng',
  ]),
  doc: new Set([
    'md', 'mdx', 'markdown', 'txt', 'pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'csv',
    'rtf', 'epub', 'srt', 'ass', 'ssa', 'vtt', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml',
    'html', 'htm', 'log', 'ini', 'cfg',
  ]),
  cad3d: new Set([
    'blend', 'max', 'fbx', 'obj', 'glb', 'gltf', 'stl', 'abc', 'usd', 'usda', 'usdc', 'usdz',
    'dae', 'ztl', 'zpr', 'spp', 'sbs', 'sbsar', 'tbscene', 'c4d', 'ma', 'mb', 'ply', '3ds',
    'step', 'stp', 'iges', 'igs', 'aep', 'prproj', 'cmo3', 'can3', 'moc3', 'dwg', 'dxf', 'skp',
  ]),
  archive: new Set([
    'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', 'vsix', 'asar', 'cab', 'iso',
  ]),
});

const CATEGORY_LABEL_MAP = Object.freeze({
  video: '视频',
  audio: '音频',
  image: '图片',
  doc: '文档',
  cad3d: '工程三维',
  archive: '压缩包',
  other: '其他',
});

const SKIP_BRAIN_DIRS = new Set([
  '.system_generated',
  'scratch',
  'browser_sandbox',
  'node_modules',
  '.git',
  'tmp',
]);

const DEFAULT_CACHE_TTL_MS = 30_000;
const MAX_TRANSCRIPT_READ_BYTES = 256 * 1024;
const MAX_CANDIDATE_PATH_LEN = 320;
const DAY_MS = 24 * 60 * 60 * 1000;

export function getDefaultAntigravityDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

export function classifyFileExtension(filePathOrExt) {
  let ext = String(filePathOrExt || '').trim().toLowerCase();
  if (!ext) return { ext: '', category: 'other', categoryLabel: CATEGORY_LABEL_MAP.other };
  if (ext.includes('/') || ext.includes('\\') || ext.includes('.')) {
    const parsed = path.extname(ext).toLowerCase();
    ext = parsed ? parsed.slice(1) : ext.replace(/^\.+/, '');
  }
  for (const [cat, set] of Object.entries(CATEGORY_EXTENSION_MAP)) {
    if (set.has(ext)) {
      return { ext, category: cat, categoryLabel: CATEGORY_LABEL_MAP[cat] };
    }
  }
  return { ext, category: 'other', categoryLabel: CATEGORY_LABEL_MAP.other };
}

export function parseCustomExtensions(input) {
  if (!input) return [];
  const raw = Array.isArray(input) ? input.join(',') : String(input);
  const out = [];
  const seen = new Set();
  for (const token of raw.split(/[\s,;|]+/)) {
    const clean = token.trim().toLowerCase().replace(/^\*+/, '').replace(/^\.+/, '');
    if (!clean || !/^[a-z0-9]{1,16}$/i.test(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function parseTimestampMs(raw) {
  if (raw === null || raw === undefined || raw === '') return 0;
  if (typeof raw === 'bigint') {
    if (raw > 1000000000000000n) return Number(raw / 1000000n);
    if (raw > 1000000000000n) return Number(raw);
    if (raw > 1000000000n) return Number(raw * 1000n);
    return Number(raw);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    if (raw > 1e15) return Math.floor(raw / 1e6);
    if (raw > 1e12) return Math.floor(raw);
    if (raw > 1e9) return Math.floor(raw * 1000);
    return Math.floor(raw);
  }
  const s = String(raw).trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) {
    try {
      return parseTimestampMs(BigInt(s));
    } catch {
      return 0;
    }
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseWorkspaceUris(raw) {
  if (!raw) return [];
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else {
    const s = String(raw).trim();
    if (!s) return [];
    if (s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [s];
      }
    } else {
      list = [s];
    }
  }
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const norm = normalizeFilePath(item);
    if (!norm || !path.isAbsolute(norm) || isBlockedUncPath(norm)) continue;
    const key = canonicalKey(norm);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

function getWorkspaceLabel(wsPath) {
  const norm = normalizeFilePath(wsPath);
  if (!norm) return '';
  const trimmed = norm.replace(/[\\/]+$/, '');
  const base = path.basename(trimmed);
  return base || trimmed;
}

function cleanCandidateToken(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/^["'`(<[\u300c\u300e\u3010\u300a]+/, '');
  s = s.replace(/["'`>\],.;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u300d\u300f\u3011\u300b]+$/, '');
  // Strip unbalanced trailing parentheses
  while (s.endsWith(')') && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) {
    s = s.slice(0, -1);
  }
  s = s.trim();
  if (!s || s.length > MAX_CANDIDATE_PATH_LEN) return '';
  if (/[\r\n\t\u0000]/.test(s)) return '';
  return s;
}

function isPlausibleFilePath(normPath) {
  if (!normPath || !path.isAbsolute(normPath)) return false;
  if (isBlockedUncPath(normPath) || isSensitiveFilePath(normPath)) return false;
  // Reject malformed paths with embedded second drive colon (e.g. e:\C:\foo)
  if (/^[A-Za-z]:[\\/].*:/.test(normPath)) return false;
  const base = path.basename(normPath);
  if (!base || base === '.' || base === '..') return false;
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx >= base.length - 1) return false;
  const ext = base.slice(dotIdx + 1);
  if (!/^[a-z0-9]{1,12}$/i.test(ext)) return false;
  if (/^\d+$/.test(ext)) return false;
  // Filter noisy internal metadata/versioned brain files
  if (/\.metadata\.json$/i.test(base) || /\.resolved(?:\.\d+)?$/i.test(base)) return false;
  return true;
}

function isRelativeFileToken(token) {
  if (!token || token.length < 3 || token.length > 220) return false;
  if (/^(?:https?|ftp|mailto|data|javascript|blob|chrome|devtools|edge|about|sidecar|plugin|conversation):/i.test(token)) {
    return false;
  }
  if (/^[A-Za-z]:[\\/]/.test(token) || token.startsWith('/') || token.startsWith('\\\\') || token.startsWith('file://')) {
    return false;
  }
  if (!/[\\/]/.test(token)) return false;
  if (token.includes('..') || /[\s"'<>|*?]/.test(token)) return false;
  const base = path.basename(token);
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx >= base.length - 1) return false;
  const ext = base.slice(dotIdx + 1);
  return /^[a-z0-9]{1,12}$/i.test(ext) && !/^\d+$/.test(ext);
}

export function extractFileCandidatesFromText(text, workspacePaths = []) {
  const input = String(text || '');
  if (!input) return [];
  const results = [];
  const seen = new Set();

  const pushAbs = (rawToken) => {
    const cleaned = cleanCandidateToken(rawToken);
    if (!cleaned) return;
    if (/^(?:https?|ftp|mailto|data|javascript|blob|chrome|devtools|edge|about|sidecar|plugin|conversation):/i.test(cleaned)) {
      return;
    }
    const norm = normalizeFilePath(cleaned);
    if (!isPlausibleFilePath(norm)) return;
    const key = canonicalKey(norm);
    if (!key || seen.has(key)) return;
    seen.add(key);
    results.push(norm);
  };

  const pushRelative = (rawToken) => {
    if (!workspacePaths.length) return;
    const cleaned = cleanCandidateToken(rawToken).replace(/^\.[\\/]/, '');
    if (!isRelativeFileToken(cleaned)) return;
    for (const ws of workspacePaths) {
      const joined = path.resolve(ws, cleaned);
      if (isPlausibleFilePath(joined)) {
        const key = canonicalKey(joined);
        if (key && !seen.has(key)) {
          seen.add(key);
          results.push(joined);
        }
      }
    }
  };

  // 1. Markdown links: [label](target)
  const mdLinkRe = /\[[^\]]{0,160}\]\(([^)\r\n]{3,320})\)/g;
  let m;
  while ((m = mdLinkRe.exec(input)) !== null) {
    const target = m[1].trim();
    if (/^file:\/\//i.test(target) || /^[A-Za-z]:[\\/]/.test(target) || target.startsWith('/')) {
      pushAbs(target);
    } else {
      pushRelative(target);
    }
  }

  // 2. Quoted or backtick spans (supports spaces inside file paths)
  const quotedRe = /[`"]([A-Za-z]:[\\/][^`"\r\n]{2,300}\.[A-Za-z0-9]{1,12}|file:\/\/\/[^`"\r\n]{3,300}|\/[^`"\r\n\s]{2,260}\.[A-Za-z0-9]{1,12})[`"]/gi;
  while ((m = quotedRe.exec(input)) !== null) {
    pushAbs(m[1]);
  }

  // 3. file:// URIs anywhere in text
  const fileUriRe = /file:\/\/\/[^\s"'<>`)\]}]+/gi;
  while ((m = fileUriRe.exec(input)) !== null) {
    pushAbs(m[0]);
  }

  // 4. Unquoted Windows absolute paths (including Chinese chars, avoiding matching inside file:///...)
  const winAbsRe = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/][^\s"'<>|`*?)\]}]{2,260}\.[A-Za-z0-9]{1,12}(?:#L\d+(?:-L?\d+)?)?/g;
  while ((m = winAbsRe.exec(input)) !== null) {
    pushAbs(m[0]);
  }

  // 5. Unquoted POSIX absolute paths (avoid matching after :// or word chars)
  const posixAbsRe = /(?:^|[\s([{"'`])(\/(?:Users|home|tmp|var|opt|mnt|Volumes|workspace|srv|data|app|root)\/[^\s"'<>|`*?)\]}]{2,240}\.[A-Za-z0-9]{1,12})/g;
  while ((m = posixAbsRe.exec(input)) !== null) {
    pushAbs(m[1]);
  }

  // 6. Backtick workspace-relative paths like `sidecars/anchor_wheel/main.mjs`
  if (workspacePaths.length) {
    const relBacktickRe = /`([^`\r\n\s]{3,200}\.[A-Za-z0-9]{1,12})`/g;
    while ((m = relBacktickRe.exec(input)) !== null) {
      pushRelative(m[1]);
    }
  }

  return results;
}

function isRealPathInsideDir(realFilePath, rootDir) {
  if (!rootDir) return true;
  try {
    const realRoot = fs.realpathSync(rootDir);
    const rootKey = canonicalKey(realRoot);
    const fileKey = canonicalKey(realFilePath);
    if (!rootKey || !fileKey) return false;
    return fileKey === rootKey || fileKey.startsWith(`${rootKey}/`);
  } catch {
    return false;
  }
}

function readTitleFromMarkdownFile(filePath, allowedRoot = '') {
  let fd = null;
  try {
    const safe = resolveSafeReadPath(filePath);
    if (!safe.ok || !isRealPathInsideDir(safe.filePath, allowedRoot)) return '';
    fd = fs.openSync(safe.filePath, 'r');
    const buf = Buffer.alloc(1024);
    const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
    const text = buf.subarray(0, bytes).toString('utf8');
    const heading = /^#\s+(.+)$/m.exec(text);
    if (heading) return heading[1].trim().slice(0, 100);
  } catch {} finally {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
  }
  return '';
}

function readBoundedFileText(filePath, maxBytes = MAX_TRANSCRIPT_READ_BYTES, allowedRoot = '') {
  try {
    const safe = resolveSafeReadPath(filePath);
    if (!safe.ok || !isRealPathInsideDir(safe.filePath, allowedRoot)) return '';
    const st = safe.stat;
    if (!st.isFile() || st.size === 0) return '';
    if (st.size <= maxBytes) {
      return fs.readFileSync(safe.filePath, 'utf8');
    }
    const fd = fs.openSync(safe.filePath, 'r');
    try {
      const headLen = Math.floor(maxBytes / 2);
      const tailLen = maxBytes - headLen;
      const headBuf = Buffer.alloc(headLen);
      const tailBuf = Buffer.alloc(tailLen);
      const hRead = fs.readSync(fd, headBuf, 0, headLen, 0);
      const tRead = fs.readSync(fd, tailBuf, 0, tailLen, Math.max(0, st.size - tailLen));
      return `${headBuf.subarray(0, hRead).toString('utf8')}\n${tailBuf.subarray(0, tRead).toString('utf8')}`;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

let _sqliteModPromise = null;
async function loadNodeSqlite() {
  if (!_sqliteModPromise) {
    _sqliteModPromise = import('node:sqlite').catch(() => null);
  }
  return _sqliteModPromise;
}

export class ConversationFileSearchService {
  constructor(options = {}) {
    const baseDir =
      options.antigravityDir ||
      process.env.AGY_ANTIGRAVITY_DIR ||
      getDefaultAntigravityDir();
    this.antigravityDir = normalizeFilePath(baseDir) || getDefaultAntigravityDir();
    this.dbPath =
      normalizeFilePath(options.dbPath || process.env.AGY_CONVERSATION_DB_PATH) ||
      path.join(this.antigravityDir, 'conversation_summaries.db');
    this.brainDir =
      normalizeFilePath(options.brainDir || process.env.AGY_BRAIN_DIR) ||
      path.join(this.antigravityDir, 'brain');
    this.cacheTtlMs = Math.max(1000, Number(options.cacheTtlMs) || DEFAULT_CACHE_TTL_MS);
    this._cache = null;
  }

  invalidateCache() {
    this._cache = null;
  }

  _scanBrainArtifacts(convMap, addFileOccurrence) {
    if (!this.brainDir) return;
    let dirs = [];
    try {
      if (!fs.existsSync(this.brainDir)) return;
      dirs = fs.readdirSync(this.brainDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const dirent of dirs) {
      if (!dirent.isDirectory()) continue;
      const cid = dirent.name;
      if (!cid || cid.startsWith('.') || SKIP_BRAIN_DIRS.has(cid)) continue;
      const cidDir = path.join(this.brainDir, cid);
      let children = [];
      try {
        children = fs.readdirSync(cidDir, { withFileTypes: true });
      } catch {
        continue;
      }

      let conv = convMap.get(cid);
      if (!conv) {
        let dirMtime = 0;
        try {
          dirMtime = fs.statSync(cidDir).mtimeMs || 0;
        } catch {}
        conv = {
          conversationId: cid,
          title: '',
          updatedAtMs: dirMtime,
          workspacePaths: [],
        };
        convMap.set(cid, conv);
      }

      for (const child of children) {
        if (child.isDirectory()) {
          // Only inspect top-level artifact files per spec (skip .system_generated, scratch, browser_sandbox, etc.)
          continue;
        }
        const name = child.name;
        if (!name || name.startsWith('.')) continue;
        if (/\.metadata\.json$/i.test(name) || /\.resolved(?:\.\d+)?$/i.test(name)) continue;
        const fullPath = path.join(cidDir, name);
        if (!isPlausibleFilePath(fullPath)) continue;
        if (!conv.title && /\.md$/i.test(name)) {
          const h = readTitleFromMarkdownFile(fullPath, cidDir);
          if (h) conv.title = h;
        }
        addFileOccurrence(fullPath, conv, 'artifact');
      }
    }
  }

  _scanBrainTranscriptsFallback(convMap, addFileOccurrence) {
    if (!this.brainDir) return;
    let dirs = [];
    try {
      if (!fs.existsSync(this.brainDir)) return;
      dirs = fs.readdirSync(this.brainDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const dirent of dirs) {
      if (!dirent.isDirectory()) continue;
      const cid = dirent.name;
      if (!cid || cid.startsWith('.') || SKIP_BRAIN_DIRS.has(cid)) continue;
      const cidDir = path.join(this.brainDir, cid);
      const transcriptPath = path.join(cidDir, '.system_generated', 'logs', 'transcript.jsonl');
      let conv = convMap.get(cid);
      if (!conv) {
        let dirMtime = 0;
        try {
          dirMtime = fs.statSync(cidDir).mtimeMs || 0;
        } catch {}
        conv = {
          conversationId: cid,
          title: '',
          updatedAtMs: dirMtime,
          workspacePaths: [],
        };
        convMap.set(cid, conv);
      }

      if (fs.existsSync(transcriptPath)) {
        try {
          const st = fs.statSync(transcriptPath);
          if (st.mtimeMs > conv.updatedAtMs) conv.updatedAtMs = st.mtimeMs;
        } catch {}
        const raw = readBoundedFileText(transcriptPath, MAX_TRANSCRIPT_READ_BYTES, cidDir);
        if (raw) {
          if (!conv.title) {
            const lines = raw.split(/\r?\n/);
            for (const line of lines) {
              if (!line.includes('USER_INPUT')) continue;
              try {
                const obj = JSON.parse(line);
                if (obj?.type === 'USER_INPUT' && typeof obj.content === 'string' && obj.content.trim()) {
                  conv.title = obj.content.replace(/\s+/g, ' ').trim().slice(0, 96);
                  break;
                }
              } catch {}
            }
          }
          const candidates = extractFileCandidatesFromText(raw, conv.workspacePaths);
          for (const p of candidates) {
            addFileOccurrence(p, conv, 'mention');
          }
        }
      }
    }
  }

  async _buildSnapshot() {
    const convMap = new Map(); // cid -> { conversationId, title, updatedAtMs, workspacePaths }
    const fileMap = new Map(); // canonicalKey -> { path, key, name, dir, ext, category, categoryLabel, occurrences: Map<cid, ...> }
    let source = 'sqlite';
    let warning = '';

    const addFileOccurrence = (absPath, conv, origin = 'mention') => {
      const norm = normalizeFilePath(absPath);
      if (!isPlausibleFilePath(norm)) return;
      const key = canonicalKey(norm);
      if (!key) return;
      let entry = fileMap.get(key);
      if (!entry) {
        const cls = classifyFileExtension(norm);
        entry = {
          path: norm,
          key,
          name: path.basename(norm),
          dir: path.dirname(norm),
          ext: cls.ext,
          category: cls.category,
          categoryLabel: cls.categoryLabel,
          occurrences: new Map(),
        };
        fileMap.set(key, entry);
      }
      const prev = entry.occurrences.get(conv.conversationId);
      const nextOrigin = prev?.origin === 'artifact' || origin === 'artifact' ? 'artifact' : 'mention';
      entry.occurrences.set(conv.conversationId, {
        conversationId: conv.conversationId,
        origin: nextOrigin,
      });
    };

    const sqliteMod = await loadNodeSqlite();
    const canTrySqlite = Boolean(sqliteMod?.DatabaseSync && this.dbPath && fs.existsSync(this.dbPath));

    if (canTrySqlite) {
      let db = null;
      try {
        db = new sqliteMod.DatabaseSync(this.dbPath, { readOnly: true, readBigInts: true });
        const summaryStmt = db.prepare(
          'SELECT conversation_id, title, preview, last_modified_time, workspace_uris FROM conversation_summaries'
        );
        summaryStmt.setReadBigInts?.(true);
        const summaryRows = summaryStmt.all();
        for (const row of summaryRows) {
          const cid = String(row?.conversation_id || '').trim();
          if (!cid) continue;
          const wsPaths = parseWorkspaceUris(row?.workspace_uris);
          const updatedAtMs = parseTimestampMs(row?.last_modified_time);
          const title = String(row?.title || '').trim();
          const conv = {
            conversationId: cid,
            title,
            updatedAtMs,
            workspacePaths: wsPaths,
          };
          convMap.set(cid, conv);
          if (row?.preview) {
            for (const p of extractFileCandidatesFromText(String(row.preview), wsPaths)) {
              addFileOccurrence(p, conv, 'mention');
            }
          }
        }

        // FTS chunks provide deep file references from conversation turns
        try {
          const ftsStmt = db.prepare(
            'SELECT conversation_id, title, workspace, user_body, agent_body FROM conversations_fts'
          );
          ftsStmt.setReadBigInts?.(true);
          const ftsRows = ftsStmt.all();
          for (const row of ftsRows) {
            const cid = String(row?.conversation_id || '').trim();
            if (!cid) continue;
            let conv = convMap.get(cid);
            const extraWs = parseWorkspaceUris(row?.workspace);
            if (!conv) {
              conv = {
                conversationId: cid,
                title: String(row?.title || '').trim(),
                updatedAtMs: 0,
                workspacePaths: extraWs,
              };
              convMap.set(cid, conv);
            } else {
              if (!conv.title && row?.title) conv.title = String(row.title).trim();
              for (const w of extraWs) {
                const wk = canonicalKey(w);
                if (!conv.workspacePaths.some((existing) => canonicalKey(existing) === wk)) {
                  conv.workspacePaths.push(w);
                }
              }
            }
            const combined = `${row?.user_body ? String(row.user_body) : ''}\n${row?.agent_body ? String(row.agent_body) : ''}`;
            if (combined.trim()) {
              for (const p of extractFileCandidatesFromText(combined, conv.workspacePaths)) {
                addFileOccurrence(p, conv, 'mention');
              }
            }
          }
        } catch (ftsErr) {
          warning = `FTS 索引读取跳过：${String(ftsErr?.message || ftsErr)}`;
        }
      } catch (err) {
        source = 'brain_fallback';
        warning = `对话数据库暂不可读，已自动切换为本地对话目录降级扫描（${String(err?.message || err)}）`;
      } finally {
        if (db) {
          try { db.close(); } catch {}
        }
      }
    } else {
      source = 'brain_fallback';
      if (!this.dbPath || !fs.existsSync(this.dbPath)) {
        warning = '未检测到宿主对话索引库，已自动切换为本地对话产物目录扫描';
      } else {
        warning = '当前运行环境不支持内置 SQLite，已自动切换为本地对话产物目录扫描';
      }
    }

    // Always include top-level brain/<cid>/ artifacts
    this._scanBrainArtifacts(convMap, addFileOccurrence);
    if (source === 'brain_fallback') {
      this._scanBrainTranscriptsFallback(convMap, addFileOccurrence);
    }

    // Build workspace directory summary from discovered conversations
    const wsCounts = new Map(); // key -> { path, key, label, count }
    for (const conv of convMap.values()) {
      for (const ws of conv.workspacePaths) {
        const key = canonicalKey(ws);
        if (!key) continue;
        const prev = wsCounts.get(key);
        if (prev) {
          prev.count += 1;
        } else {
          wsCounts.set(key, {
            path: ws,
            key,
            label: getWorkspaceLabel(ws),
            count: 1,
          });
        }
      }
    }

    const workspaces = Array.from(wsCounts.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN')
    );

    const files = [];
    for (const entry of fileMap.values()) {
      const convRefs = [];
      for (const occ of entry.occurrences.values()) {
        const conv = convMap.get(occ.conversationId);
        if (!conv) continue;
        convRefs.push({
          conversationId: conv.conversationId,
          title: conv.title || `对话 ${conv.conversationId.slice(0, 8)}`,
          updatedAtMs: conv.updatedAtMs || 0,
          workspacePaths: conv.workspacePaths || [],
          workspaceKeys: (conv.workspacePaths || []).map((w) => canonicalKey(w)),
          origin: occ.origin,
        });
      }
      if (!convRefs.length) continue;
      convRefs.sort((a, b) => b.updatedAtMs - a.updatedAtMs || a.conversationId.localeCompare(b.conversationId));
      files.push({
        path: entry.path,
        key: entry.key,
        name: entry.name,
        dir: entry.dir,
        ext: entry.ext,
        category: entry.category,
        categoryLabel: entry.categoryLabel,
        conversations: convRefs,
      });
    }

    return {
      builtAt: Date.now(),
      source,
      warning,
      conversationsScanned: convMap.size,
      workspaces,
      files,
      statCache: new Map(),
    };
  }

  async _getSnapshot(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this._cache && now - this._cache.builtAt < this.cacheTtlMs) {
      return { snapshot: this._cache, cached: true };
    }
    const snapshot = await this._buildSnapshot();
    this._cache = snapshot;
    return { snapshot, cached: false };
  }

  async search(params = {}) {
    const refresh = params.refresh === true || params.refresh === '1' || params.refresh === 'true';
    const category = String(params.category || 'all').trim().toLowerCase() || 'all';
    const customExts = parseCustomExtensions(params.extensions || params.ext || '');
    const customExtSet = customExts.length ? new Set(customExts) : null;
    const onlyExisting =
      params.onlyExisting === undefined || params.onlyExisting === ''
        ? true
        : params.onlyExisting !== false &&
          params.onlyExisting !== 'false' &&
          params.onlyExisting !== '0';
    const workspaceFilterRaw = String(params.workspace || '').trim();
    const workspaceFilterKey = workspaceFilterRaw ? canonicalKey(workspaceFilterRaw) : '';
    const timeRange = String(params.timeRange || 'all').trim().toLowerCase() || 'all';
    const queryRaw = String(params.query || params.q || '').trim().toLowerCase();
    const queryTokens = queryRaw ? queryRaw.split(/\s+/).filter(Boolean) : [];
    const sortBy = ['recent', 'size', 'name'].includes(String(params.sortBy || '').toLowerCase())
      ? String(params.sortBy).toLowerCase()
      : 'recent';
    const parsedLimit = Number(params.limit);
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(500, Math.floor(parsedLimit)) : 120;

    const { snapshot, cached } = await this._getSnapshot(refresh);

    const now = Date.now();
    const minTimeMs =
      timeRange === '7d' ? now - 7 * DAY_MS : timeRange === '30d' ? now - 30 * DAY_MS : 0;

    const matched = [];
    for (const file of snapshot.files) {
      if (customExtSet) {
        if (!customExtSet.has(file.ext)) continue;
      } else if (category !== 'all' && file.category !== category) {
        continue;
      }

      // Select best matching conversation (respecting workspace filter if active)
      let eligibleConvs = file.conversations;
      if (workspaceFilterKey) {
        eligibleConvs = eligibleConvs.filter(
          (c) =>
            c.workspaceKeys.includes(workspaceFilterKey) ||
            file.key.startsWith(`${workspaceFilterKey}/`)
        );
        if (!eligibleConvs.length) continue;
      }

      const primaryConv = eligibleConvs[0];

      // Query filter (filename, full path, extension, or conversation title)
      if (queryTokens.length) {
        const haystack = [
          file.name,
          file.path,
          file.ext,
          primaryConv.title,
          ...eligibleConvs.slice(1, 3).map((c) => c.title),
        ]
          .join(' ')
          .toLowerCase();
        let allHit = true;
        for (const tok of queryTokens) {
          if (!haystack.includes(tok)) {
            allHit = false;
            break;
          }
        }
        if (!allHit) continue;
      }

      // Check local filesystem status lazily after cheap filters (memoized per snapshot TTL)
      let statEntry = snapshot.statCache.get(file.key);
      if (!statEntry) {
        statEntry = { exists: false, sizeBytes: null, mtimeMs: null };
        try {
          const st = fs.statSync(file.path);
          if (st.isFile()) {
            statEntry = { exists: true, sizeBytes: st.size, mtimeMs: st.mtimeMs };
          }
        } catch {}
        snapshot.statCache.set(file.key, statEntry);
      }
      const { exists, sizeBytes, mtimeMs } = statEntry;

      if (onlyExisting && !exists) continue;

      const activeMs = Math.max(primaryConv.updatedAtMs || 0, mtimeMs || 0);
      if (minTimeMs > 0 && activeMs < minTimeMs) continue;

      const wsPath = primaryConv.workspacePaths[0] || '';
      matched.push({
        path: file.path,
        key: file.key,
        name: file.name,
        dir: file.dir,
        ext: file.ext,
        category: file.category,
        categoryLabel: file.categoryLabel,
        exists,
        sizeBytes,
        mtimeMs,
        conversationId: primaryConv.conversationId,
        conversationTitle: primaryConv.title,
        conversationUpdatedAtMs: primaryConv.updatedAtMs || mtimeMs || 0,
        conversationCount: eligibleConvs.length,
        workspacePath: wsPath,
        workspaceLabel: wsPath ? getWorkspaceLabel(wsPath) : '',
        origin: primaryConv.origin,
      });
    }

    if (sortBy === 'size') {
      matched.sort(
        (a, b) =>
          (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) ||
          b.conversationUpdatedAtMs - a.conversationUpdatedAtMs ||
          a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      );
    } else if (sortBy === 'name') {
      matched.sort(
        (a, b) =>
          a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) ||
          b.conversationUpdatedAtMs - a.conversationUpdatedAtMs
      );
    } else {
      matched.sort(
        (a, b) =>
          b.conversationUpdatedAtMs - a.conversationUpdatedAtMs ||
          (b.mtimeMs || 0) - (a.mtimeMs || 0) ||
          a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      );
    }

    const totalMatched = matched.length;
    const truncated = totalMatched > limit;
    const items = truncated ? matched.slice(0, limit) : matched;

    return {
      ok: true,
      source: snapshot.source,
      warning: snapshot.warning,
      scannedAt: snapshot.builtAt,
      cached,
      totalMatched,
      truncated,
      limit,
      conversationsScanned: snapshot.conversationsScanned,
      workspaces: snapshot.workspaces,
      items,
    };
  }
}
