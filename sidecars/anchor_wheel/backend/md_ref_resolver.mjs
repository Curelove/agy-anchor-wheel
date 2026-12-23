import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalKey,
  isBlockedUncPath,
  isSensitiveFilePath,
  normalizeFilePath,
  splitPathAndLineRange,
} from './security.mjs';
import { AUDIO_EXTENSIONS, VIDEO_EXTENSIONS, formatBytesShort } from './video_service.mjs';

const fsp = fs.promises;

export const MAX_SIDEBAR_TEXT_BYTES = 16 * 1024 * 1024;
export const MAX_SIDEBAR_DOC_BYTES = 32 * 1024 * 1024;
export const MAX_SIDEBAR_ZIP_DOC_BYTES = 512 * 1024 * 1024;
export const SIDEBAR_ZIP_DOC_EXTS = Object.freeze(
  new Set([
    '.docx', '.docm', '.dotx',
    '.xlsx', '.xlsm', '.xltx',
    '.pptx', '.ppsx', '.potx',
    '.odt', '.ods', '.odp',
    '.epub', '.zip',
  ])
);
const MAX_WILDCARD_SCAN_ENTRIES = 500;
const MAX_WILDCARD_MATCHES = 20;
const MAX_AMBIGUOUS_CANDIDATES = 12;
const MAX_MD_REFS_PER_FILE = 600;

export const SIDEBAR_IMAGE_EXTS = Object.freeze(
  new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.ico', '.svg'])
);

export const SIDEBAR_TEXT_CODE_EXTS = Object.freeze(
  new Set([
    '.md', '.mdx', '.markdown', '.txt', '.log', '.rst',
    '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf',
    '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.vue', '.svelte',
    '.py', '.pyw', '.rb', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.lua',
    '.sh', '.bash', '.zsh', '.ps1', '.bat', '.cmd', '.sql',
    '.css', '.scss', '.less', '.html', '.htm', '.xml',
    '.csv', '.tsv', '.jsonl', '.ndjson',
    '.srt', '.ass', '.ssa', '.vtt', '.lrc',
  ])
);

export const SIDEBAR_BOUNDED_DOC_EXTS = Object.freeze(
  new Set([
    '.psd', '.psb', '.aep', '.aepx', '.prproj', '.ai', '.mogrt', '.prtextstyle', '.sesx', '.indd', '.cube',
    '.sqlite', '.sqlite3', '.db',
  ])
);

export const SIDEBAR_PLUGIN_DOC_EXTS = Object.freeze(
  new Set([
    '.docx', '.docm', '.dotx', '.doc', '.odt', '.rtf', '.epub', '.eml',
    '.xlsx', '.xlsm', '.xltx', '.xls', '.ods',
    '.pptx', '.ppsx', '.potx', '.ppt', '.odp',
    '.ipynb', '.glb', '.stl', '.obj',
    '.ttf', '.otf', '.woff', '.woff2',
    '.zip', '.tar', '.tgz', '.tar.gz', '.tar.xz', '.tar.bz2', '.tar.zst', '.7z', '.rar',
    '.pdf',
    ...SIDEBAR_BOUNDED_DOC_EXTS,
  ])
);

export const SAFE_EXTERNAL_DATA_EXTS = Object.freeze(
  new Set([
    '.blend', '.fbx', '.max', '.c4d', '.ma', '.mb', '.zpr', '.ztl', '.spp', '.sbsar',
    '.gltf', '.usd', '.usda', '.usdc', '.usdz', '.dae', '.3ds',
    '.tif', '.tiff', '.tga', '.exr', '.hdr', '.heic', '.heif', '.raw', '.cr2', '.nef', '.arw', '.dng',
    '.cmo3', '.can3', '.moc3', '.uasset', '.unitypackage',
    '.sketch', '.fig', '.xd', '.pages', '.numbers', '.key',
    '.gz', '.xz', '.bz2', '.zst',
  ])
);

export const EXECUTABLE_BINARY_EXTS = Object.freeze(
  new Set([
    '.exe', '.msi', '.msix', '.dll', '.sys', '.drv', '.ocx', '.cpl', '.scr', '.com', '.pif', '.lnk',
    '.so', '.dylib', '.apk', '.ipa', '.deb', '.rpm', '.dmg', '.pkg', '.appimage', '.iso', '.img', '.bin',
  ])
);

const SENSITIVE_HINT_EXTS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.env']);

const COMPOUND_ARCHIVE_EXTS = ['.tar.gz', '.tar.xz', '.tar.bz2', '.tar.zst'];

export const ALL_KNOWN_REF_EXTS = Object.freeze(
  new Set([
    ...SIDEBAR_IMAGE_EXTS,
    ...SIDEBAR_TEXT_CODE_EXTS,
    ...VIDEO_EXTENSIONS,
    ...AUDIO_EXTENSIONS,
    ...SIDEBAR_PLUGIN_DOC_EXTS,
    ...SAFE_EXTERNAL_DATA_EXTS,
    ...EXECUTABLE_BINARY_EXTS,
    ...SENSITIVE_HINT_EXTS,
  ])
);

const BARE_EXT_ONLY_RE = /^\.[a-z0-9]{1,10}(?:\.[a-z0-9]{1,6})?$/i;
const SENSITIVE_DOTFILES_RE = /^(?:\.env(?:\.[A-Za-z0-9._-]+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials)$/i;
const WILD_CHARS_RE = /[*?]/;
const TEMPLATE_PLACEHOLDER_RE = /<[^<>\\/\r\n]{1,40}>|\{[^{}\\/\r\n]{1,40}\}/;
const ILLEGAL_WIN_PATH_CHARS_RE = /["<>|]/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

export function getCompoundExt(filePath) {
  const clean = String(filePath || '').trim().replace(/[\\/]+$/, '');
  const low = clean.toLowerCase();
  for (const ce of COMPOUND_ARCHIVE_EXTS) {
    if (low.endsWith(ce)) return ce;
  }
  return path.extname(clean).toLowerCase();
}

export function isRemoteOrAnchorTarget(raw) {
  const s = String(raw || '').trim();
  if (!s) return true;
  if (s.startsWith('#')) return true;
  if (/^(?:https?|mailto|tel|data|javascript|blob|customization|sidecar):/i.test(s)) return true;
  return false;
}

export function isRemoteWebUrl(raw) {
  const s = String(raw || '').trim();
  return /^(?:https?:\/\/|mailto:)/i.test(s);
}

export function isBareExtensionToken(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (SENSITIVE_DOTFILES_RE.test(s)) return false;
  return BARE_EXT_ONLY_RE.test(s);
}

export function hasKnownFileExtension(rawPath) {
  const clean = String(rawPath || '').trim().replace(/[\\/]+$/, '');
  if (!clean || isBareExtensionToken(clean)) return false;
  const base = path.basename(clean);
  if (SENSITIVE_DOTFILES_RE.test(base)) return true;
  if (!base || base === '.' || base === '..') return false;
  const ext = getCompoundExt(clean);
  if (!ext) return false;
  // Require at least 1 non-dot char before extension (avoid bare `.mp4`)
  if (base.length <= ext.length) return false;
  return ALL_KNOWN_REF_EXTS.has(ext);
}

export function looksLikeWildcardFilePattern(token) {
  const s = String(token || '').trim();
  if (!s || s.length > 260) return false;
  if (isRemoteOrAnchorTarget(s) || /\s{2,}|&&|\|\|/.test(s)) return false;
  // Exclude arithmetic expressions like `2 * 3` or `a * b`
  if (/\s\*\s/.test(s)) return false;
  if (WILD_CHARS_RE.test(s)) {
    // Allow patterns with a known extension (`*_图1_*.png`, `*.mp4`), an explicit path separator (`./shots/*`),
    // or a clean filename prefix glob (`S06_*`, `shot_?`)
    if (hasKnownFileExtension(s)) return true;
    if ((s.includes('/') || s.includes('\\')) && !/\s/.test(s)) return true;
    if (/^[A-Za-z0-9_\u4e00-\u9fff.-]+[*?][A-Za-z0-9_\u4e00-\u9fff.*?_-]*$/.test(s)) return true;
    return false;
  }
  if (TEMPLATE_PLACEHOLDER_RE.test(s)) {
    const substituted = s.replace(/<[^<>\\/\r\n]{1,40}>|\{[^{}\\/\r\n]{1,40}\}/g, 'placeholder');
    if (hasKnownFileExtension(substituted) && !/\s/.test(substituted)) return true;
  }
  return false;
}

/**
 * Checks whether an inline code token or bare token is a plausible local file, folder,
 * wildcard pattern, or blocked local path candidate (avoiding normal parameters like `16:9`, `7s`, `.mp4`, `@图1`).
 */
export function looksLikeLocalFileCandidate(token, { sourceDir = '', allowExistingDir = false, allowWildcard = false } = {}) {
  const s = String(token || '').trim().replace(/^['"]|['"]$/g, '');
  if (!s || s.length > 320) return false;
  if (isRemoteOrAnchorTarget(s)) return false;
  if (/\s{2,}|&&|\|\|/.test(s)) return false;
  if (isBareExtensionToken(s)) return false;

  if (isBlockedUncPath(s)) return true;

  const { pathPart } = splitPathAndLineRange(s);
  if (!pathPart || isBareExtensionToken(pathPart)) return false;

  if (allowWildcard && looksLikeWildcardFilePattern(pathPart)) {
    return true;
  }

  // Reject wildcard tokens when caller only wants concrete file paths (e.g. legacy strict check)
  if (!allowWildcard && (WILD_CHARS_RE.test(pathPart) || TEMPLATE_PLACEHOLDER_RE.test(pathPart))) {
    return false;
  }

  const base = path.basename(pathPart.replace(/[\\/]+$/, ''));
  if (SENSITIVE_DOTFILES_RE.test(base) || /^(?:id_rsa|id_ed25519|id_ecdsa|authorized_keys|known_hosts)$/i.test(base)) {
    return true;
  }

  if (/^file:\/\//i.test(pathPart) || /^[A-Za-z]:[\\/]/.test(pathPart)) {
    if (hasKnownFileExtension(pathPart)) return true;
    if (/[\\/]$/.test(pathPart)) return true;
    // Absolute path without extension (could be a folder like C:\Users\...\已生成待替换)
    if (allowExistingDir && !/\s{2,}/.test(pathPart)) return true;
    return false;
  }

  if (/^(?:\/(?:Users|home|tmp|var|opt|etc|mnt|Volumes|Applications|Library)\/)/i.test(pathPart)) {
    return hasKnownFileExtension(pathPart) || /[\\/]$/.test(pathPart) || allowExistingDir;
  }

  if (pathPart.includes('/') || pathPart.includes('\\')) {
    if (hasKnownFileExtension(pathPart)) return true;
    if (/^\.\.?[\\/]/.test(pathPart) && !/\s/.test(pathPart)) return true;
    if (/[\\/]$/.test(pathPart) && !/\s/.test(pathPart)) return true;
    if (allowExistingDir && sourceDir && !/\s{2,}/.test(pathPart)) {
      const cand = path.resolve(sourceDir, pathPart);
      try {
        if (!isSensitiveFilePath(cand) && fs.existsSync(cand)) return true;
      } catch {}
    }
    return false;
  }

  if (hasKnownFileExtension(pathPart)) {
    if (!pathPart.includes(' ')) return true;
    // Allow filenames with single spaces (e.g. `Final Cut 2026.mp4`) when they actually exist in sourceDir
    if (sourceDir && !/[<>|?*]/.test(pathPart)) {
      const cand = path.resolve(sourceDir, pathPart);
      try {
        if (!isSensitiveFilePath(cand) && fs.existsSync(cand)) return true;
      } catch {}
    }
  }

  // Plain subfolder name in inline code (e.g. `_backup_v9` or `已生成待替换`) — ONLY when it actually exists in sourceDir!
  if (
    allowExistingDir &&
    sourceDir &&
    pathPart.length >= 2 &&
    pathPart.length <= 120 &&
    !/[\s:;'"<>|?*]/.test(pathPart) &&
    pathPart !== '.' &&
    pathPart !== '..'
  ) {
    const cand = path.resolve(sourceDir, pathPart);
    try {
      if (!isSensitiveFilePath(cand)) {
        const st = fs.statSync(cand);
        if (st.isDirectory()) return true;
      }
    } catch {}
  }

  return false;
}

/**
 * Linear-time glob matcher supporting `*` and `?` (case-insensitive on win32/darwin).
 * Zero RegExp construction => immune to ReDoS regardless of pattern length or repeated `*`.
 */
export function matchGlobLinear(pattern, text, { caseInsensitive = process.platform !== 'linux' } = {}) {
  const p = caseInsensitive ? String(pattern || '').toLowerCase() : String(pattern || '');
  const s = caseInsensitive ? String(text || '').toLowerCase() : String(text || '');
  let pi = 0;
  let si = 0;
  let starPi = -1;
  let starSi = -1;

  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
      pi++;
      si++;
    } else if (pi < p.length && p[pi] === '*') {
      starPi = pi++;
      starSi = si;
    } else if (starPi !== -1) {
      pi = starPi + 1;
      si = ++starSi;
    } else {
      return false;
    }
  }
  while (pi < p.length && p[pi] === '*') pi++;
  return pi === p.length;
}

function findWildcardMatches(rawPattern, sourceDir, searchRoots = []) {
  const cleaned = String(rawPattern || '').trim().replace(/^['"]|['"]$/g, '');
  if (!cleaned) return { dirPath: '', matches: [] };
  // Convert `<placeholder>` / `{placeholder}` templates to `*` for helpful directory matching
  const globStr = cleaned.replace(/<[^<>\\/\r\n]{1,40}>|\{[^{}\\/\r\n]{1,40}\}/g, '*');
  const slashIdx = Math.max(globStr.lastIndexOf('/'), globStr.lastIndexOf('\\'));
  const dirPart = slashIdx >= 0 ? globStr.slice(0, slashIdx) : '';
  const namePattern = slashIdx >= 0 ? globStr.slice(slashIdx + 1) : globStr;
  if (!namePattern) return { dirPath: '', matches: [] };

  const dirCandidates = [];
  if (dirPart) {
    if (path.isAbsolute(dirPart)) {
      dirCandidates.push(normalizeFilePath(dirPart));
    } else {
      if (sourceDir) dirCandidates.push(path.resolve(sourceDir, dirPart));
      for (const r of searchRoots) {
        if (r) dirCandidates.push(path.resolve(r, dirPart.replace(/^[\\/]+/, '')));
      }
    }
  } else if (sourceDir) {
    dirCandidates.push(sourceDir);
  }

  for (const dirCand of dirCandidates) {
    if (!dirCand || isBlockedUncPath(dirCand) || isSensitiveFilePath(dirCand)) continue;
    let realDir;
    try {
      realDir = fs.realpathSync(dirCand);
      if (isBlockedUncPath(realDir) || isSensitiveFilePath(realDir)) continue;
      if (!fs.statSync(realDir).isDirectory()) continue;
    } catch {
      continue;
    }
    let dirHandle;
    try {
      dirHandle = fs.opendirSync(realDir);
    } catch {
      continue;
    }
    const matches = [];
    let scannedCount = 0;
    try {
      let ent;
      while (scannedCount < MAX_WILDCARD_SCAN_ENTRIES && (ent = dirHandle.readSync()) !== null) {
        scannedCount++;
        if (!ent.name || ent.name.startsWith('.')) continue;
        if (!matchGlobLinear(namePattern, ent.name)) continue;
        const full = path.join(realDir, ent.name);
        if (isBlockedUncPath(full) || isSensitiveFilePath(full)) continue;
        let isDir = ent.isDirectory();
        if (ent.isSymbolicLink()) {
          try {
            const rp = fs.realpathSync(full);
            if (isBlockedUncPath(rp) || isSensitiveFilePath(rp)) continue;
            const st = fs.statSync(rp);
            if (!st.isFile() && !st.isDirectory()) continue;
            isDir = st.isDirectory();
          } catch {
            continue;
          }
        } else if (!isDir && !ent.isFile()) {
          continue;
        }
        matches.push({
          path: full,
          name: ent.name,
          isDirectory: isDir,
          ext: isDir ? '' : getCompoundExt(full).replace(/^\./, ''),
        });
        if (matches.length >= MAX_WILDCARD_MATCHES) break;
      }
    } catch {
      // Ignore partial read errors
    } finally {
      try { dirHandle.closeSync(); } catch {}
    }
    matches.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    return { dirPath: realDir, matches };
  }
  return { dirPath: sourceDir || '', matches: [] };
}

function classifyExistingFileCapability(realPath, stat) {
  const ext = getCompoundExt(realPath);
  const extNoDot = ext.replace(/^\./, '');
  const base = path.basename(realPath);

  if (stat.isDirectory()) {
    return {
      category: 'local_dir',
      openable: true,
      canOpenExternal: false,
      canReveal: true,
      isDirectory: true,
      ext: '',
      previewHint: 'directory',
      badge: '文件夹',
      reasonCode: 'local_dir',
      reasonTitle: '本地文件夹（支持侧边栏目录浏览）',
      reasonDetail: `本地目录「${base}」真实存在，点击可在右侧边栏新标签页中直接浏览目录文件。`,
    };
  }

  if (EXECUTABLE_BINARY_EXTS.has(ext)) {
    return {
      category: 'local_file_executable',
      openable: false,
      canOpenExternal: false,
      canReveal: true,
      isDirectory: false,
      ext: extNoDot,
      previewHint: 'none',
      badge: '可执行保护',
      reasonCode: 'local_file_executable',
      reasonTitle: '本地存在，出于安全防护禁止预览或直接运行',
      reasonDetail: `文件「${base}」在本地真实存在，但 ${ext || '该类型'} 属于可执行程序或系统二进制模块；为防止误触发本机执行，插件禁止预览与一键运行，可点击下方按钮在文件夹中定位。`,
    };
  }

  const isVideo = VIDEO_EXTENSIONS.has(ext);
  const isAudio = AUDIO_EXTENSIONS.has(ext);
  if (isVideo || isAudio) {
    return {
      category: 'local_file_previewable',
      openable: true,
      canOpenExternal: true,
      canReveal: true,
      isDirectory: false,
      ext: extNoDot,
      previewHint: 'plugin_media',
      badge: isVideo ? '视频' : '音频',
      reasonCode: 'local_file_previewable',
      reasonTitle: `本地${isVideo ? '视频' : '音频'}（支持侧边栏直接播放）`,
      reasonDetail: `文件「${base}」（${formatBytesShort(stat.size)}）在本地真实存在，点击可在右侧边栏直接打开。`,
    };
  }

  if (SIDEBAR_IMAGE_EXTS.has(ext)) {
    return {
      category: 'local_file_previewable',
      openable: true,
      canOpenExternal: true,
      canReveal: true,
      isDirectory: false,
      ext: extNoDot,
      previewHint: 'native',
      badge: '图片',
      reasonCode: 'local_file_previewable',
      reasonTitle: '本地图片（支持侧边栏直接打开）',
      reasonDetail: `图片「${base}」（${formatBytesShort(stat.size)}）在本地真实存在，点击可在右侧边栏直接打开。`,
    };
  }

  if (SIDEBAR_BOUNDED_DOC_EXTS.has(ext)) {
    return {
      category: 'local_file_previewable',
      openable: true,
      canOpenExternal: true,
      canReveal: true,
      isDirectory: false,
      ext: extNoDot,
      previewHint: 'plugin_doc',
      badge: extNoDot.toUpperCase(),
      reasonCode: 'local_file_previewable',
      reasonTitle: '本地工程/数据文件（支持插件预览）',
      reasonDetail: `文件「${base}」（${formatBytesShort(stat.size)}）在本地真实存在，采用有界安全读取，点击可在侧边栏直接预览。`,
    };
  }

  if (SIDEBAR_PLUGIN_DOC_EXTS.has(ext)) {
    const docLimit = SIDEBAR_ZIP_DOC_EXTS.has(ext) ? MAX_SIDEBAR_ZIP_DOC_BYTES : MAX_SIDEBAR_DOC_BYTES;
    if (stat.size > docLimit) {
      return {
        category: 'local_file_oversized',
        openable: false,
        canOpenExternal: true,
        canReveal: true,
        isDirectory: false,
        ext: extNoDot,
        previewHint: 'external',
        badge: '体积过大',
        reasonCode: 'local_file_oversized',
        reasonTitle: '本地存在，但体积超出侧边栏渲染上限',
        reasonDetail: `文件「${base}」体积为 ${formatBytesShort(stat.size)}，超过了文档插件内嵌解析的安全上限（${formatBytesShort(docLimit)}）；建议改用系统默认软件打开或在文件夹中定位。`,
      };
    }
    return {
      category: 'local_file_previewable',
      openable: true,
      canOpenExternal: true,
      canReveal: true,
      isDirectory: false,
      ext: extNoDot,
      previewHint: 'plugin_doc',
      badge: extNoDot.toUpperCase(),
      reasonCode: 'local_file_previewable',
      reasonTitle: '本地文档（支持插件预览）',
      reasonDetail: `文档「${base}」（${formatBytesShort(stat.size)}）在本地真实存在，点击可在右侧边栏直接打开预览。`,
    };
  }

  if (SIDEBAR_TEXT_CODE_EXTS.has(ext)) {
    if (stat.size > MAX_SIDEBAR_TEXT_BYTES) {
      return {
        category: 'local_file_oversized',
        openable: false,
        canOpenExternal: false,
        canReveal: true,
        isDirectory: false,
        ext: extNoDot,
        previewHint: 'external',
        badge: '体积过大',
        reasonCode: 'local_file_oversized',
        reasonTitle: '本地存在，但文本文件过大',
        reasonDetail: `文本文件「${base}」体积达 ${formatBytesShort(stat.size)}，超出侧边栏安全直览上限（${formatBytesShort(MAX_SIDEBAR_TEXT_BYTES)}），为避免卡顿未直接展开；可在资源管理器中定位查看。`,
      };
    }
    return {
      category: 'local_file_previewable',
      openable: true,
      canOpenExternal:
        ext === '.md' ||
        ext === '.mdx' ||
        ext === '.markdown' ||
        ext === '.txt' ||
        ext === '.csv' ||
        ext === '.tsv' ||
        ext === '.srt' ||
        ext === '.ass' ||
        ext === '.vtt' ||
        ext === '.lrc',
      canReveal: true,
      isDirectory: false,
      ext: extNoDot,
      previewHint: 'native',
      badge: ext === '.md' || ext === '.mdx' || ext === '.markdown' ? '文档' : '文本/代码',
      reasonCode: 'local_file_previewable',
      reasonTitle: '本地文本/代码文件（支持侧边栏打开）',
      reasonDetail: `文件「${base}」在本地真实存在，点击可在右侧边栏新标签页直接打开。`,
    };
  }

  const canSafeExt = SAFE_EXTERNAL_DATA_EXTS.has(ext);
  return {
    category: 'local_file_external_only',
    openable: false,
    canOpenExternal: canSafeExt,
    canReveal: true,
    isDirectory: false,
    ext: extNoDot,
    previewHint: 'external',
    badge: '外部软件打开',
    reasonCode: 'local_file_external_only',
    reasonTitle: '本地存在，暂不支持侧边栏内嵌预览',
    reasonDetail: `文件「${base}」（${formatBytesShort(stat.size)}）在本地真实存在，但 ${ext || '无扩展名'} 格式暂不支持在侧边栏直接渲染；${canSafeExt ? '可点击下方按钮调用系统默认软件打开，或在文件夹中定位。' : '可点击下方按钮在系统资源管理器中定位查看。'}`,
  };
}

function inspectPathOnDisk(candidatePath) {
  if (!candidatePath) return { state: 'invalid', code: 'EMPTY' };
  if (isBlockedUncPath(candidatePath)) return { state: 'blocked_unc' };
  if (isSensitiveFilePath(candidatePath)) return { state: 'blocked_sensitive' };

  let lst;
  try {
    lst = fs.lstatSync(candidatePath);
  } catch (err) {
    const code = err?.code || '';
    if (code === 'ENOENT' || code === 'ENOTDIR') return { state: 'missing', code };
    if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') return { state: 'permission_denied', code };
    if (code === 'EINVAL' || code === 'ENAMETOOLONG') return { state: 'invalid', code };
    return { state: 'missing', code };
  }

  let real;
  try {
    real = fs.realpathSync(candidatePath);
  } catch (err) {
    const code = err?.code || '';
    if (lst.isSymbolicLink() && (code === 'ENOENT' || code === 'ELOOP' || code === 'ENOTDIR')) {
      return { state: 'broken_symlink', code };
    }
    if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') {
      return { state: 'permission_denied', code };
    }
    return { state: 'missing', code };
  }

  if (isBlockedUncPath(real)) return { state: 'blocked_unc' };
  if (isSensitiveFilePath(real)) return { state: 'blocked_sensitive' };

  try {
    const st = fs.statSync(real);
    if (!st.isFile() && !st.isDirectory()) {
      return { state: 'invalid', code: 'NOT_REGULAR' };
    }
    // Check read permission explicitly when possible
    try {
      fs.accessSync(real, fs.constants.R_OK);
    } catch (accErr) {
      const code = accErr?.code || 'EACCES';
      if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') {
        return { state: 'permission_denied', code, realPath: real };
      }
    }
    return { state: 'ok', realPath: real, stat: st };
  } catch (err) {
    const code = err?.code || '';
    if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') {
      return { state: 'permission_denied', code, realPath: real };
    }
    return { state: 'missing', code };
  }
}

function findExistingParentDir(candidatePath) {
  if (!candidatePath || !path.isAbsolute(candidatePath)) return { exists: false, dirPath: '' };
  const parent = path.dirname(candidatePath);
  if (!parent || parent === candidatePath || isBlockedUncPath(parent) || isSensitiveFilePath(parent)) {
    return { exists: false, dirPath: '' };
  }
  try {
    const real = fs.realpathSync(parent);
    if (isBlockedUncPath(real) || isSensitiveFilePath(real)) return { exists: false, dirPath: '' };
    if (fs.statSync(real).isDirectory()) return { exists: true, dirPath: real };
  } catch {}
  return { exists: false, dirPath: '' };
}

function buildBasenameMultiIndex(allFilesMap) {
  const map = new Map();
  if (!allFilesMap) return map;
  for (const f of allFilesMap.values()) {
    if (!f?.name || !f?.path) continue;
    const lower = f.name.toLowerCase();
    let arr = map.get(lower);
    if (!arr) {
      arr = [];
      map.set(lower, arr);
    }
    if (arr.length < MAX_AMBIGUOUS_CANDIDATES + 2) {
      arr.push(f.path);
    }
  }
  return map;
}

/**
 * Resolves a single Markdown reference token with full fine-grained categorization
 * and accurate human-readable reason diagnostics.
 */
export function resolveMarkdownRef({
  rawTarget,
  kind = 'inline_path',
  label = '',
  line = null,
  snippet = '',
  sourcePath = '',
  sourceDir = '',
  searchRoots = [],
  allFilesMap = null,
  basenameMultiMap = null,
  basenameMap = null,
} = {}) {
  const origRaw = String(rawTarget || '').trim();
  const effSourceDir = sourceDir || (sourcePath ? path.dirname(normalizeFilePath(sourcePath)) : '');

  let resolvedExplicitLineStart = null;
  const baseResult = (overrides = {}) => ({
    kind,
    label: label || origRaw,
    rawTarget: origRaw,
    resolvedPath: '',
    resolvedKey: '',
    exists: false,
    isDirectory: false,
    ext: '',
    line,
    lineStart: line || null,
    explicitLineStart: resolvedExplicitLineStart,
    lineEnd: null,
    snippet,
    category: 'invalid_path_syntax',
    openable: false,
    canOpenExternal: false,
    canReveal: false,
    previewHint: 'none',
    badge: '路径非法',
    reasonCode: 'invalid_path_syntax',
    reasonTitle: '路径格式无效',
    reasonDetail: '无法识别为有效的本地文件路径。',
    matchedFiles: [],
    candidates: [],
    parentDirExists: false,
    parentDirPath: '',
    ...overrides,
  });

  if (!origRaw || CONTROL_CHARS_RE.test(origRaw)) {
    return baseResult({
      reasonDetail: '目标路径为空或包含非法控制字符。',
    });
  }

  // Strip optional angle brackets and markdown link titles: `foo.md "Title"`
  let clean = origRaw;
  if (clean.startsWith('<') && clean.endsWith('>')) clean = clean.slice(1, -1).trim();
  const titleMatch = /^([^\s"]+(?:\\ [^\s"]+)*)\s+["'][^"']*["']$/.exec(clean);
  if (titleMatch) clean = titleMatch[1];

  if (isRemoteWebUrl(clean)) {
    return baseResult({
      category: 'remote_url',
      openable: false,
      canOpenExternal: false,
      canReveal: false,
      isRemote: true,
      previewHint: 'remote',
      badge: '网页链接',
      reasonCode: 'remote_url',
      reasonTitle: '外部网页链接（非本地文件）',
      reasonDetail: `这是外部网址「${clean}」，不属于本机文件；点击将由系统默认浏览器打开。`,
    });
  }

  if (clean.startsWith('#')) {
    return baseResult({
      category: 'anchor_link',
      openable: false,
      previewHint: 'anchor',
      badge: '页内锚点',
      reasonCode: 'anchor_link',
      reasonTitle: '文档内部标题锚点',
      reasonDetail: '指向当前 Markdown 文档内部章节。',
    });
  }

  if (isBlockedUncPath(clean)) {
    return baseResult({
      category: 'blocked_unc_or_device',
      badge: '网络路径拦截',
      reasonCode: 'blocked_unc_or_device',
      reasonTitle: '网络共享或系统设备路径，已被安全策略拦截',
      reasonDetail: `出于安全防护（防止 UNC 凭据泄露与设备路径越界），插件已拦截「${clean}」，仅允许访问本机常规磁盘路径。`,
    });
  }

  const split = splitPathAndLineRange(clean);
  let pathPart = split.pathPart;
  const lineStart = split.lineStart;
  const lineEnd = split.lineEnd;
  resolvedExplicitLineStart = lineStart || null;
  let anchorFragment = '';
  // Strip optional heading anchor after a file extension (e.g. `./guide.md#install`)
  if (pathPart && !lineStart) {
    const hashIdx = pathPart.indexOf('#');
    if (hashIdx > 0 && /\.[A-Za-z0-9]{1,10}$/.test(pathPart.slice(0, hashIdx))) {
      anchorFragment = pathPart.slice(hashIdx + 1);
      pathPart = pathPart.slice(0, hashIdx);
    }
  }
  if (!pathPart) {
    return baseResult({
      reasonDetail: '链接目标未包含有效路径部分。',
    });
  }

  // Wildcard / template pattern check BEFORE filesystem resolution
  if (looksLikeWildcardFilePattern(pathPart)) {
    const { dirPath, matches } = findWildcardMatches(pathPart, effSourceDir, searchRoots);
    const hasMatches = matches.length > 0;
    return baseResult({
      label: label || pathPart,
      lineStart: lineStart || line || null,
      lineEnd: lineEnd || null,
      category: 'wildcard_pattern',
      badge: hasMatches ? `模板 · 匹配 ${matches.length} 项` : '通配符模板',
      reasonCode: 'wildcard_pattern',
      reasonTitle: '通配符 / 命名模板，不是单个具体文件',
      reasonDetail: hasMatches
        ? `「${pathPart}」包含通配符或占位模板，无法直接作为单个文件打开；已在对应目录匹配到 ${matches.length} 个真实本地文件，可直接点击下方任一项打开。`
        : `「${pathPart}」是文件名通配符/命名模板，且在对应目录${dirPath ? `（${dirPath}）` : ''}中暂未找到匹配的本地文件。`,
      matchedFiles: matches,
      parentDirExists: Boolean(dirPath),
      parentDirPath: dirPath,
      canReveal: Boolean(dirPath),
    });
  }

  // Illegal Windows path syntax check (skip drive colon like C:\; on POSIX allow if it literally exists on disk)
  const checkIllegalPart = /^[A-Za-z]:[\\/]/.test(pathPart)
    ? pathPart.slice(2)
    : /^file:\/\//i.test(pathPart)
    ? ''
    : pathPart;
  const hasIllegalWinChars = Boolean(checkIllegalPart && (ILLEGAL_WIN_PATH_CHARS_RE.test(checkIllegalPart) || /[?*]/.test(checkIllegalPart)));
  if (hasIllegalWinChars) {
    let existsPosix = false;
    if (process.platform !== 'win32' && effSourceDir) {
      try {
        const directPosix = path.isAbsolute(pathPart) ? pathPart : path.resolve(effSourceDir, pathPart);
        existsPosix = !isSensitiveFilePath(directPosix) && fs.existsSync(directPosix);
      } catch {}
    }
    if (!existsPosix) {
      return baseResult({
        label: label || pathPart,
        lineStart: lineStart || line || null,
        explicitLineStart: lineStart || null,
        lineEnd: lineEnd || null,
        category: 'invalid_path_syntax',
        badge: '路径非法',
        reasonCode: 'invalid_path_syntax',
        reasonTitle: '路径格式包含非法字符',
        reasonDetail: `「${pathPart}」包含操作系统路径不允许的特殊字符，无法定位本地文件。`,
      });
    }
  }

  const targetPath = normalizeFilePath(pathPart);
  if (!targetPath) {
    return baseResult({
      label: label || pathPart,
      reasonDetail: `无法解析路径「${pathPart}」。`,
    });
  }

  if (isBlockedUncPath(targetPath)) {
    return baseResult({
      label: label || pathPart,
      category: 'blocked_unc_or_device',
      badge: '网络路径拦截',
      reasonCode: 'blocked_unc_or_device',
      reasonTitle: '网络共享或系统设备路径，已被安全策略拦截',
      reasonDetail: `出于安全防护，插件已拦截解码后的网络共享或系统设备路径「${pathPart}」。`,
    });
  }

  // Sensitive file check BEFORE any existence probe so we never leak sensitive file existence
  if (isSensitiveFilePath(targetPath)) {
    return baseResult({
      label: label || path.basename(targetPath),
      lineStart: lineStart || line || null,
      lineEnd: lineEnd || null,
      category: 'blocked_sensitive',
      badge: '安全拦截',
      reasonCode: 'blocked_sensitive',
      reasonTitle: '敏感凭据文件，已被安全策略拦截',
      reasonDetail: `「${path.basename(targetPath)}」属于敏感凭据、私钥或受保护配置范围；出于本地隐私与安全保护，插件禁止读取、预览或跳转此类文件。`,
    });
  }

  const finalizeDiskInspection = (candPath, insp) => {
    const cleanLabel = label || path.basename(candPath) || pathPart;
    if (insp.state === 'blocked_unc') {
      return baseResult({
        label: cleanLabel,
        lineStart: lineStart || line || null,
        lineEnd: lineEnd || null,
        category: 'blocked_unc_or_device',
        badge: '网络路径拦截',
        reasonCode: 'blocked_unc_or_device',
        reasonTitle: '网络共享或系统设备路径，已被安全策略拦截',
        reasonDetail: '目标指向 UNC 网络共享或系统设备路径，已被安全策略拦截。',
      });
    }
    if (insp.state === 'blocked_sensitive') {
      return baseResult({
        label: cleanLabel,
        lineStart: lineStart || line || null,
        lineEnd: lineEnd || null,
        category: 'blocked_sensitive',
        badge: '安全拦截',
        reasonCode: 'blocked_sensitive',
        reasonTitle: '敏感凭据文件，已被安全策略拦截',
        reasonDetail: `「${path.basename(candPath)}」或其符号链接目标属于敏感凭据/密钥文件，已被安全策略拦截。`,
      });
    }
    if (insp.state === 'broken_symlink') {
      const parent = findExistingParentDir(candPath);
      return baseResult({
        label: cleanLabel,
        resolvedPath: candPath,
        resolvedKey: canonicalKey(candPath),
        lineStart: lineStart || line || null,
        lineEnd: lineEnd || null,
        category: 'broken_symlink',
        badge: '失效软链',
        reasonCode: 'broken_symlink',
        reasonTitle: '失效的符号链接（目标已缺失）',
        reasonDetail: `路径「${candPath}」是符号链接或快捷方式，但其指向的目标文件已不存在或形成循环引用。`,
        canReveal: parent.exists,
        parentDirExists: parent.exists,
        parentDirPath: parent.dirPath,
      });
    }
    if (insp.state === 'permission_denied') {
      return baseResult({
        label: cleanLabel,
        resolvedPath: insp.realPath || candPath,
        resolvedKey: canonicalKey(insp.realPath || candPath),
        exists: true,
        lineStart: lineStart || line || null,
        lineEnd: lineEnd || null,
        category: 'permission_denied',
        badge: '无权访问',
        reasonCode: 'permission_denied',
        reasonTitle: '无读取权限或文件正被其他程序占用',
        reasonDetail: `本地路径「${insp.realPath || candPath}」无法读取（系统返回 ${insp.code || 'EACCES'}），可能受系统权限限制或正被其他程序独占锁定。`,
        canReveal: true,
      });
    }
    if (insp.state === 'ok') {
      const cap = classifyExistingFileCapability(insp.realPath, insp.stat);
      return baseResult({
        label: cleanLabel,
        resolvedPath: insp.realPath,
        resolvedKey: canonicalKey(insp.realPath),
        exists: true,
        lineStart: lineStart || line || null,
        lineEnd: lineEnd || null,
        ...cap,
        ...(anchorFragment ? { anchorFragment } : {}),
      });
    }
    return null;
  };

  // 1. Absolute path
  if (path.isAbsolute(targetPath)) {
    const insp = inspectPathOnDisk(targetPath);
    const done = finalizeDiskInspection(targetPath, insp);
    if (done) return done;
    const parent = findExistingParentDir(targetPath);
    return baseResult({
      label: label || path.basename(targetPath),
      resolvedPath: targetPath,
      resolvedKey: canonicalKey(targetPath),
      lineStart: lineStart || line || null,
      lineEnd: lineEnd || null,
      category: 'missing_file',
      badge: '文件不存在',
      reasonCode: 'missing_file',
      reasonTitle: '本地未找到该文件',
      reasonDetail: `在本地磁盘未找到「${path.basename(targetPath)}」（路径：${targetPath}）。该文件可能尚未生成、已被删除、重命名或移动到了其他位置。`,
      canReveal: parent.exists,
      parentDirExists: parent.exists,
      parentDirPath: parent.dirPath,
    });
  }

  // 2. Relative to source markdown directory
  const relCandidate = effSourceDir ? path.resolve(effSourceDir, targetPath) : '';
  if (relCandidate) {
    const insp = inspectPathOnDisk(relCandidate);
    const done = finalizeDiskInspection(relCandidate, insp);
    if (done) return done;
    // Also check `.md` extension shorthand for wikilinks `[[note]]`
    if (kind === 'wikilink' && !path.extname(relCandidate)) {
      const mdCand = `${relCandidate}.md`;
      const mdInsp = inspectPathOnDisk(mdCand);
      const mdDone = finalizeDiskInspection(mdCand, mdInsp);
      if (mdDone) return mdDone;
    }
  }

  // 3. Relative to workspace / extra scan roots
  const trimmedRel = targetPath.replace(/^[\\/]+/, '');
  for (const root of searchRoots) {
    if (!root) continue;
    const rootCand = path.resolve(root, trimmedRel);
    const insp = inspectPathOnDisk(rootCand);
    const done = finalizeDiskInspection(rootCand, insp);
    if (done) return done;
    if (kind === 'wikilink' && !path.extname(rootCand)) {
      const mdCand = `${rootCand}.md`;
      const mdInsp = inspectPathOnDisk(mdCand);
      const mdDone = finalizeDiskInspection(mdCand, mdInsp);
      if (mdDone) return mdDone;
    }
  }

  // 4. Bare filename / wikilink fallback via indexed basename map (with ambiguity detection!)
  const hasDirSep = targetPath.includes('/') || targetPath.includes('\\');
  const baseLower = path.basename(targetPath).toLowerCase();
  const multiMap = basenameMultiMap || (allFilesMap ? buildBasenameMultiIndex(allFilesMap) : null);

  if (!hasDirSep && multiMap) {
    const rawBase = path.basename(targetPath);
    let hits = multiMap.get(baseLower) || [];
    if (!hits.length && !path.extname(baseLower)) {
      hits = multiMap.get(`${baseLower}.md`) || [];
    }
    // Prefer exact case-sensitive basename matches first (critical on Linux / case-sensitive volumes)
    if (hits.length > 1) {
      const exactHits = hits.filter((h) => {
        const b = path.basename(h);
        return b === rawBase || (!path.extname(rawBase) && b === `${rawBase}.md`);
      });
      if (exactHits.length > 0) hits = exactHits;
    }
    // Filter only existing non-sensitive hits
    const validHits = [];
    for (const h of hits) {
      const insp = inspectPathOnDisk(h);
      if (insp.state === 'ok') {
        validHits.push({ path: insp.realPath, insp });
      }
      if (validHits.length >= MAX_AMBIGUOUS_CANDIDATES) break;
    }
    if (validHits.length === 1) {
      const done = finalizeDiskInspection(validHits[0].path, validHits[0].insp);
      if (done) return done;
    } else if (validHits.length > 1) {
      return baseResult({
        label: label || path.basename(targetPath),
        resolvedPath: relCandidate || targetPath,
        resolvedKey: canonicalKey(relCandidate || targetPath),
        lineStart: lineStart || line || null,
        lineEnd: lineEnd || null,
        category: 'ambiguous_name',
        badge: `同名 ${validHits.length} 项`,
        reasonCode: 'ambiguous_name',
        reasonTitle: '仅写了文件名，且存在多个同名候选文件',
        reasonDetail: `「${path.basename(targetPath)}」不在当前文档同级目录中，但工作区索引中存在 ${validHits.length} 个同名文件，无法自动确定要打开哪一个；请直接点击下方目标路径。`,
        candidates: validHits.map((vh) => ({
          path: vh.path,
          name: path.basename(vh.path),
          isDirectory: vh.insp.stat.isDirectory(),
          ext: vh.insp.stat.isDirectory() ? '' : getCompoundExt(vh.path).replace(/^\./, ''),
        })),
      });
    }
  } else if (!hasDirSep && basenameMap) {
    const hit = basenameMap.get(baseLower) || (!path.extname(baseLower) ? basenameMap.get(`${baseLower}.md`) : '');
    if (hit) {
      const insp = inspectPathOnDisk(hit);
      const done = finalizeDiskInspection(hit, insp);
      if (done) return done;
    }
  }

  // 5. Missing file fallback (check whether enclosing folder exists for helpful action!)
  const expectedPath = relCandidate || targetPath;
  const parent = findExistingParentDir(expectedPath);
  return baseResult({
    label: label || path.basename(targetPath) || pathPart,
    resolvedPath: expectedPath,
    resolvedKey: canonicalKey(expectedPath),
    lineStart: lineStart || line || null,
    lineEnd: lineEnd || null,
    category: 'missing_file',
    badge: '文件不存在',
    reasonCode: 'missing_file',
    reasonTitle: '本地未找到该文件',
    reasonDetail: `在本地未找到「${path.basename(targetPath) || pathPart}」${expectedPath ? `（已排查当前目录与工作区，期望位置：${expectedPath}）` : ''}。该文件可能尚未生成、已被删除、重命名或移动到了其他目录。`,
    canReveal: parent.exists,
    parentDirExists: parent.exists,
    parentDirPath: parent.dirPath,
  });
}

export function summarizeResolvedRefs(refs = []) {
  const summary = {
    total: 0,
    openableFiles: 0,
    openableDirs: 0,
    externalOrOversized: 0,
    wildcards: 0,
    missing: 0,
    ambiguous: 0,
    blocked: 0,
    otherUnopenable: 0,
  };
  const seen = new Set();
  for (const r of refs) {
    if (!r || !r.rawTarget) continue;
    const key = `${r.category}|${r.resolvedKey || r.rawTarget.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    summary.total += 1;
    if (r.category === 'local_file_previewable') summary.openableFiles += 1;
    else if (r.category === 'local_dir') summary.openableDirs += 1;
    else if (
      r.category === 'local_file_external_only' ||
      r.category === 'local_file_oversized' ||
      r.category === 'local_file_executable'
    ) {
      summary.externalOrOversized += 1;
    } else if (r.category === 'wildcard_pattern') summary.wildcards += 1;
    else if (r.category === 'missing_file') summary.missing += 1;
    else if (r.category === 'ambiguous_name') summary.ambiguous += 1;
    else if (r.category === 'blocked_sensitive' || r.category === 'blocked_unc_or_device') summary.blocked += 1;
    else summary.otherUnopenable += 1;
  }
  return summary;
}

function matchFenceTransition(line, inFence, fenceChar, fenceLen) {
  const trimmed = String(line || '').trim();
  const fm = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
  if (!fm) return null;
  const run = fm[1];
  const ch = run[0];
  const rest = fm[2] || '';
  if (!inFence) {
    // CommonMark: backtick fence info strings cannot contain backticks (prevents inline ```code``` false open)
    if (ch === '`' && rest.includes('`')) return null;
    return { inFence: true, fenceChar: ch, fenceLen: run.length };
  }
  if (ch === fenceChar && run.length >= fenceLen && /^\s*$/.test(rest)) {
    return { inFence: false, fenceChar: '', fenceLen: 0 };
  }
  return null;
}

export function extractMarkdownOutline(markdownText) {
  const lines = String(markdownText || '').split(/\r?\n/);
  const outline = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let headingSeq = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nextFence = matchFenceTransition(line, inFence, fenceChar, fenceLen);
    if (nextFence) {
      inFence = nextFence.inFence;
      fenceChar = nextFence.fenceChar;
      fenceLen = nextFence.fenceLen;
      continue;
    }
    if (inFence) continue;
    const hm = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (hm) {
      headingSeq += 1;
      const text = hm[2]
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/[*_`~]/g, '')
        .trim()
        .slice(0, 96);
      if (text) {
        outline.push({
          id: `aw-md-h-${headingSeq}`,
          level: hm[1].length,
          text,
          line: i + 1,
        });
      }
    }
  }
  return outline;
}

const EXTRACT_MD_LINK_RE = /!?\[([^\]]*)\]\(([^)\r\n]+)\)/g;
const EXTRACT_WIKILINK_RE = /\[\[([^\]|\r\n#]+)(?:#([^\]|\r\n]+))?(?:\|([^\]\r\n]+))?\]\]/g;
const EXTRACT_INLINE_CODE_RE = /`([^`\r\n]{2,320})`/g;
const EXTRACT_REMOTE_URL_RE = /https?:\/\/[^\s<>"'`)\]]+/gi;
const EXTRACT_BARE_PATH_RE =
  /(file:\/\/\/[^\s<>"'`)\]]+|\\\\(?:[.?]\\[^\s<>"'`|()\]]+|[^\s<>"'`|?*()\]]+(?:\\[^\s<>"'`|?*()\]]+)+)|[A-Za-z]:[\\/][^\s<>"'`|?*()\]]+|(?<![A-Za-z0-9_:/.-])(?:\.\.?[\\/][^\s<>"'`|?*()\]]+|\/(?:Users|home|tmp|var|opt|etc|mnt|Volumes|Applications|Library)\/[^\s<>"'`|?*()\]]+))/g;

function cleanRefSnippet(lineText) {
  return String(lineText || '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '[$1]')
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

/**
 * Extracts raw local file/folder/wildcard/blocked references from a Markdown string,
 * skipping fenced code blocks and masking higher-precedence constructs so tokens
 * are never duplicated across link / wikilink / inline_path / bare_path kinds.
 */
export function extractRawMarkdownRefs(text, { sourceDir = '', allowExistingDir = true, allowWildcard = true } = {}) {
  const refs = [];
  const pushRef = (entry) => {
    if (refs.length >= MAX_MD_REFS_PER_FILE) return false;
    refs.push(entry);
    return true;
  };
  const lines = String(text || '').split(/\r?\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let idx = 0; idx < lines.length; idx++) {
    if (refs.length >= MAX_MD_REFS_PER_FILE) break;
    const lineText = lines[idx];
    const lineNum = idx + 1;

    const nextFence = matchFenceTransition(lineText, inFence, fenceChar, fenceLen);
    if (nextFence) {
      inFence = nextFence.inFence;
      fenceChar = nextFence.fenceChar;
      fenceLen = nextFence.fenceLen;
      continue;
    }
    if (inFence) continue;
    if (lineText.length > 4096) continue;

    const snippet = cleanRefSnippet(lineText);
    const seenOnLine = new Set();

    // 1. Standard Markdown links: [label](target)
    EXTRACT_MD_LINK_RE.lastIndex = 0;
    let m;
    while ((m = EXTRACT_MD_LINK_RE.exec(lineText)) !== null) {
      const label = String(m[1] || '').trim();
      const rawTarget = String(m[2] || '').trim();
      if (isRemoteOrAnchorTarget(rawTarget)) continue;
      const dedup = `${rawTarget}|${lineNum}`;
      if (!seenOnLine.has(dedup)) {
        seenOnLine.add(dedup);
        if (!pushRef({ kind: 'markdown', label, rawTarget, line: lineNum, snippet })) break;
      }
    }
    if (refs.length >= MAX_MD_REFS_PER_FILE) break;

    // 2. Obsidian [[wikilink#heading|alias]]
    EXTRACT_WIKILINK_RE.lastIndex = 0;
    while ((m = EXTRACT_WIKILINK_RE.exec(lineText)) !== null) {
      const target = String(m[1] || '').trim();
      const alias = String(m[3] || target).trim();
      if (!target) continue;
      const dedup = `wiki:${target}|${lineNum}`;
      if (!seenOnLine.has(dedup)) {
        seenOnLine.add(dedup);
        if (!pushRef({ kind: 'wikilink', label: alias, rawTarget: target, line: lineNum, snippet })) break;
      }
    }
    if (refs.length >= MAX_MD_REFS_PER_FILE) break;

    // Mask Markdown links & wikilinks before scanning inline code so [`file.md`](../file.md) never duplicates
    const afterLinks = lineText.replace(EXTRACT_MD_LINK_RE, ' ').replace(EXTRACT_WIKILINK_RE, ' ');

    // 3. Inline code path/folder/wildcard references `...`
    EXTRACT_INLINE_CODE_RE.lastIndex = 0;
    while ((m = EXTRACT_INLINE_CODE_RE.exec(afterLinks)) !== null) {
      const tok = String(m[1] || '').trim();
      if (!looksLikeLocalFileCandidate(tok, { sourceDir, allowExistingDir, allowWildcard })) continue;
      const dedup = `${tok}|${lineNum}`;
      if (!seenOnLine.has(dedup)) {
        seenOnLine.add(dedup);
        if (
          !pushRef({
            kind: 'inline_path',
            label: path.basename(tok.replace(/[\\/]+$/, '')) || tok,
            rawTarget: tok,
            line: lineNum,
            snippet,
          })
        ) {
          break;
        }
      }
    }
    if (refs.length >= MAX_MD_REFS_PER_FILE) break;

    // Mask inline code and remote URLs before scanning bare local paths
    const afterInline = afterLinks.replace(EXTRACT_INLINE_CODE_RE, ' ').replace(EXTRACT_REMOTE_URL_RE, ' ');

    // 4. Bare file:///, UNC, Windows C:\..., POSIX /Users/..., or ./../ relative paths
    EXTRACT_BARE_PATH_RE.lastIndex = 0;
    while ((m = EXTRACT_BARE_PATH_RE.exec(afterInline)) !== null) {
      const tok = String(m[1] || '').trim().replace(/[.,;:!?。，；：！？）】》]+$/, '');
      if (!looksLikeLocalFileCandidate(tok, { sourceDir, allowExistingDir, allowWildcard })) continue;
      const dedup = `${tok}|${lineNum}`;
      if (!seenOnLine.has(dedup)) {
        seenOnLine.add(dedup);
        if (
          !pushRef({
            kind: 'bare_path',
            label: path.basename(tok.replace(/[\\/]+$/, '')) || tok,
            rawTarget: tok,
            line: lineNum,
            snippet,
          })
        ) {
          break;
        }
      }
    }
  }

  return refs;
}

export async function resolveMarkdownRefAsync(opts) {
  // Yield once before synchronous bounded stat/readdir probes so bulk calls never starve the event loop
  await new Promise((r) => setImmediate(r));
  return resolveMarkdownRef(opts);
}

export { buildBasenameMultiIndex };
