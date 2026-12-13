// Shared Unified Entity Context Menu, Coordinate Citation Formatter & Composer Bridge Helpers
// Used by Mode 1 (native_enhancer.js), Mode 2 (frontend/app.js), doc_viewer.js, file_finder_modal.js, and ae_tree.js.
(function (root, factory) {
  const api = factory(
    typeof module !== 'undefined' && module.exports ? require('./nav_shared.js') : root.AnchorWheelNavShared
  );
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelEntityActions = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Shared) {
  'use strict';

  const ENTITY_ICONS = Object.freeze({
    quote:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    edit:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    more:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>',
    slide:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
    table:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="3" x2="9" y2="21"/></svg>',
    subtitle:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="12" x2="12" y2="12"/><line x1="15" y1="12" x2="18" y2="12"/><line x1="6" y1="16" x2="10" y2="16"/><line x1="13" y1="16" x2="18" y2="16"/></svg>',
    archive:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>',
    heading:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4v16"/><path d="M18 4v16"/><path d="M6 12h12"/></svg>',
    chat:
      '<svg class="aw-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>',
  });

  const SENSITIVE_NAME_RE =
    /^(?:\.env(?:\..+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|mcp_config\.json|id_rsa(?:\..*)?|id_ed25519(?:\..*)?|id_ecdsa(?:\..*)?|authorized_keys|known_hosts|credentials(?:\.[^.]+)?|secrets?(?:\.[^.]+)?|private_vault\.json|DevToolsActivePort|cookies(?:\.[^.]+)?)$/i;
  const SENSITIVE_EXT_RE = /\.(?:pem|key|p12|pfx|jks|keystore)$/i;
  const SENSITIVE_SEG_RE =
    /(?:(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.kube|\.docker)(?:\/|$)|(?:^|\/)etc\/(?:shadow|passwd)(?:\/|$))/i;

  function isDarwinRuntime() {
    if (typeof process !== 'undefined' && process && typeof process.platform === 'string') {
      return process.platform === 'darwin';
    }
    if (typeof navigator !== 'undefined' && navigator) {
      return /Mac|Darwin/i.test(String(navigator.platform || navigator.userAgent || ''));
    }
    return false;
  }

  function isWindowsDriveLike(p) {
    return /^(?:\\\\\?\\)?[A-Za-z]:(?:[\\/]|$)/.test(String(p || '').trim());
  }

  function stripExtendedWinPrefix(p) {
    const s = String(p || '');
    return /^\\\\\?\\[A-Za-z]:[\\/]/.test(s) ? s.slice(4) : s;
  }

  function isBlockedUncOrDevicePath(rawInput) {
    const s = String(rawInput || '').trim();
    if (!s) return false;
    if (/^\\\\(?:\.|[?]\\(?:unc|globalroot|volume\{))/i.test(s)) return true;
    if (/^\\\\(?!\?\\[A-Za-z]:[\\/])[^\\]/.test(s)) return true;
    if (/^\/\/[^/]/.test(s)) return true;
    return false;
  }

  function sanitizeInlineSpanText(raw) {
    return String(raw ?? '').replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ').trim();
  }

  function maxBacktickRun(str) {
    let max = 0;
    const re = /`+/g;
    let m;
    while ((m = re.exec(String(str || ''))) !== null) {
      if (m[0].length > max) max = m[0].length;
    }
    return max;
  }

  function wrapInlineCodeSpan(raw) {
    const clean = sanitizeInlineSpanText(raw);
    if (!clean) return '';
    const maxRun = maxBacktickRun(clean);
    if (maxRun === 0) return `\`${clean}\``;
    const fence = '`'.repeat(maxRun + 1);
    const pad = clean.startsWith('`') || clean.endsWith('`') ? ' ' : '';
    return `${fence}${pad}${clean}${pad}${fence}`;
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
    if (el && el.setAttribute) {
      el.setAttribute('data-aw-owned', '1');
      el.setAttribute('data-omni-ignore', '1');
    }
    return el;
  }

  function normKey(p) {
    const raw = stripExtendedWinPrefix(String(p || ''));
    const isPosix = raw.startsWith('/') && !raw.startsWith('//');
    const slash = isPosix ? raw : raw.replace(/\\/g, '/');
    const trimmed = slash.length > 1 ? slash.replace(/\/+$/, '') : slash;
    return isWindowsDriveLike(raw) || !isPosix || isDarwinRuntime() ? trimmed.toLowerCase() : trimmed;
  }

  function baseName(p) {
    const raw = stripExtendedWinPrefix(String(p || ''));
    const isPosix = raw.startsWith('/') && !raw.startsWith('//');
    if (isPosix) {
      const cleanPosix = raw.length > 1 ? raw.replace(/\/+$/, '') : raw;
      const partsPosix = cleanPosix.split('/');
      return partsPosix[partsPosix.length - 1] || cleanPosix;
    }
    const clean = raw.replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/);
    return parts[parts.length - 1] || clean;
  }

  function normalizeSlashPath(rawPath) {
    const raw = stripExtendedWinPrefix(String(rawPath || '').trim());
    if (!raw) return '';
    const isPosix = raw.startsWith('/') && !raw.startsWith('//');
    const slash = isPosix ? raw : raw.replace(/\\/g, '/');
    return slash.length > 1 ? slash.replace(/\/+$/, '') : slash;
  }

  function isLocalAbsolutePath(p) {
    const s = stripExtendedWinPrefix(String(p || '').trim());
    if (!s || isBlockedUncOrDevicePath(p)) return false;
    return /^(?:[A-Za-z]:[\\/]|\/(?!\/))/.test(s);
  }

  function isBlockedSensitivePath(rawPath) {
    const raw = String(rawPath || '').trim();
    if (!raw) return false;
    if (isBlockedUncOrDevicePath(raw)) return true;
    const stripped = stripExtendedWinPrefix(raw).replace(/\\/g, '/');
    const slash = stripped.length > 1 ? stripped.replace(/\/+$/, '') : stripped;
    if (!slash) return false;
    if (SENSITIVE_SEG_RE.test(slash)) return true;
    const parts = slash.split('/');
    const base = parts[parts.length - 1] || slash;
    if (SENSITIVE_NAME_RE.test(base)) return true;
    if (SENSITIVE_EXT_RE.test(base)) return true;
    return false;
  }

  function isBlockedEntity(entity) {
    if (!entity || typeof entity !== 'object') return false;
    const cat = String(entity.category || '').trim();
    if (cat === 'blocked_sensitive' || cat === 'blocked_unc_or_device') return true;
    if (isBlockedSensitivePath(entity.resolvedPath || entity.path || entity.filePath || '')) return true;
    if (isBlockedSensitivePath(entity.rawTarget || '')) return true;
    return false;
  }

  function formatDisplayPath(absPath, workspaceRoots = [], { isDirectory = false } = {}) {
    let clean = normalizeSlashPath(absPath);
    if (!clean) return '';

    const roots = Array.isArray(workspaceRoots) ? workspaceRoots : [];
    const normalizedRoots = roots
      .map((r) => normalizeSlashPath(r))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);

    const allowCaseInsensitive = /^[A-Za-z]:\//.test(clean) || isDarwinRuntime();
    let matched = false;

    // 1. Prefer exact-case prefix match first across all platforms (never collides on Linux case-sensitive volumes)
    for (const root of normalizedRoots) {
      const prefix = root.endsWith('/') ? root : `${root}/`;
      if (clean.startsWith(prefix)) {
        clean = clean.slice(prefix.length);
        matched = true;
        break;
      }
    }

    // 2. Fall back to case-insensitive prefix match only on Windows drive paths or macOS runtimes
    if (!matched && allowCaseInsensitive) {
      const cleanLower = clean.toLowerCase();
      for (const root of normalizedRoots) {
        const prefixLower = (root.endsWith('/') ? root : `${root}/`).toLowerCase();
        if (cleanLower.startsWith(prefixLower)) {
          clean = clean.slice(prefixLower.length);
          break;
        }
      }
    }

    if (isDirectory && clean && !clean.endsWith('/')) {
      clean += '/';
    }
    return clean;
  }

  function formatAtToken(displayPath, suffix = '') {
    const clean = sanitizeInlineSpanText(displayPath);
    if (!clean) return '';
    const full = `${clean}${suffix || ''}`;
    if (/\s|`/.test(full)) {
      return wrapInlineCodeSpan(`@${full}`);
    }
    return `@${full}`;
  }

  function formatSelectionWithHead(refHead, selectedText, filePath = '') {
    const cleanTxt = String(selectedText || '').replace(/\r\n/g, '\n').trimEnd();
    if (!cleanTxt.trim()) return refHead ? `${refHead} ` : '';
    if (!cleanTxt.includes('\n') && cleanTxt.length <= 90) {
      return refHead ? `${refHead} 「${cleanTxt.trim()}」 ` : `「${cleanTxt.trim()}」 `;
    }
    const ext = filePath ? (String(filePath).split('.').pop() || '').toLowerCase() : '';
    const lang = /^[a-z0-9]{1,12}$/.test(ext) ? ext : '';
    const body = cleanTxt.slice(0, 4000);
    const fence = '`'.repeat(Math.max(3, maxBacktickRun(body) + 1));
    return [
      refHead ? `参考 ${refHead} 中的片段：` : '参考以下片段：',
      `${fence}${lang}`,
      body,
      fence,
      '',
    ].join('\n');
  }

  function formatEntityForComposer(entity, workspaceRoots = []) {
    if (!entity || typeof entity !== 'object') return '';
    if (isBlockedEntity(entity)) return '';

    const kind = String(entity.kind || entity.type || '').trim();
    const cat = String(entity.category || '').trim();

    // 1. Cross-format coordinate entities
    if (kind === 'slide') {
      const fp = entity.filePath || entity.path || '';
      if (isBlockedSensitivePath(fp)) return '';
      const slideNo = Number(entity.slideNo || 0);
      const disp = formatDisplayPath(fp, workspaceRoots);
      const token = disp ? formatAtToken(disp) : '';
      const loc = slideNo > 0 ? `（第 ${slideNo} 页）` : '';
      const head = `${token}${loc}`;
      if (entity.selectedText && String(entity.selectedText).trim()) {
        return formatSelectionWithHead(head, entity.selectedText, fp);
      }
      return head ? `${head} ` : '';
    }

    if (kind === 'sheet_row') {
      const fp = entity.filePath || entity.path || '';
      if (isBlockedSensitivePath(fp)) return '';
      const rowNo = Number(entity.rowNo || 0);
      const rowEnd = Number(entity.rowEnd || 0);
      const sheetName = String(entity.sheetName || '').trim();
      const disp = formatDisplayPath(fp, workspaceRoots);
      const token = disp ? formatAtToken(disp) : '';
      const rowLabel =
        rowNo > 0 ? (rowEnd > rowNo ? `第 ${rowNo}-${rowEnd} 行` : `第 ${rowNo} 行`) : '';
      const loc =
        sheetName && rowLabel
          ? `（工作表 ${sheetName} · ${rowLabel}）`
          : rowLabel
          ? `（${rowLabel}）`
          : sheetName
          ? `（工作表 ${sheetName}）`
          : '';
      const head = `${token}${loc}`;
      if (entity.selectedText && String(entity.selectedText).trim()) {
        return formatSelectionWithHead(head, entity.selectedText, fp);
      }
      return head ? `${head} ` : '';
    }

    if (kind === 'subtitle_cue') {
      const fp = entity.filePath || entity.path || '';
      if (isBlockedSensitivePath(fp)) return '';
      const cueTime = String(entity.cueTime || '').trim();
      const cueText = String(entity.selectedText || entity.cueText || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
      const disp = formatDisplayPath(fp, workspaceRoots);
      const token = disp ? formatAtToken(disp) : '';
      const timePart = cueTime ? ` [${cueTime}]` : '';
      const txtPart = cueText ? ` 「${cueText}」` : '';
      const out = `${token}${timePart}${txtPart}`.trim();
      return out ? `${out} ` : '';
    }

    if (kind === 'archive_entry') {
      const fp = entity.filePath || entity.path || '';
      if (isBlockedSensitivePath(fp)) return '';
      const entryPath = sanitizeInlineSpanText(entity.entryPath || '');
      if (isBlockedSensitivePath(entryPath)) return '';
      const disp = formatDisplayPath(fp, workspaceRoots);
      const token = disp ? formatAtToken(disp) : '';
      const entryCode = wrapInlineCodeSpan(entryPath);
      if (token && entryCode) return `${token} 内的 ${entryCode} `;
      if (entryCode) return `${entryCode} `;
      return token ? `${token} ` : '';
    }

    if (kind === 'heading' || kind === 'doc_heading') {
      const fp = entity.filePath || entity.path || '';
      if (isBlockedSensitivePath(fp)) return '';
      const heading = String(entity.heading || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);
      const disp = formatDisplayPath(fp, workspaceRoots);
      const token = disp ? formatAtToken(disp) : '';
      const loc = heading ? `（§ ${heading}）` : '';
      const head = `${token}${loc}`;
      if (entity.selectedText && String(entity.selectedText).trim()) {
        return formatSelectionWithHead(head, entity.selectedText, fp);
      }
      return head ? `${head} ` : '';
    }

    // 2. Text selection (with optional cross-format coordinate override)
    if (kind === 'selection') {
      if (entity.coord && typeof entity.coord === 'object' && entity.coord.kind) {
        return formatEntityForComposer(
          {
            ...entity.coord,
            filePath: entity.coord.filePath || entity.filePath || entity.path || '',
            selectedText: entity.selectedText || '',
          },
          workspaceRoots
        );
      }
      const fp = entity.filePath || entity.path || '';
      if (isBlockedSensitivePath(fp)) return '';
      const disp = fp ? formatDisplayPath(fp, workspaceRoots) : '';
      const lineStart = Number(entity.lineStart || 0) || null;
      const lineEnd = Number(entity.lineEnd || 0) || null;
      const lineSuffix = lineStart
        ? lineEnd && lineEnd > lineStart
          ? `#L${lineStart}-L${lineEnd}`
          : `#L${lineStart}`
        : '';
      const refHead = disp ? formatAtToken(disp, lineSuffix) : '';
      return formatSelectionWithHead(refHead, entity.selectedText || '', fp);
    }

    // 3. Diagnostic unresolved reference
    const isUnresolved =
      kind === 'unresolved_ref' ||
      (entity.openable === false && cat && cat !== 'local_file_previewable' && cat !== 'local_dir');

    if (isUnresolved) {
      if (cat === 'blocked_sensitive' || cat === 'blocked_unc_or_device') return '';
      // Existing local files that cannot be previewed in sidebar still quote as normal @file
      if (
        (cat === 'local_file_external_only' || cat === 'local_file_oversized' || cat === 'local_file_executable') &&
        (entity.resolvedPath || entity.path)
      ) {
        const existingPath = entity.resolvedPath || entity.path;
        if (isBlockedSensitivePath(existingPath)) return '';
        const disp = formatDisplayPath(existingPath, workspaceRoots, { isDirectory: Boolean(entity.isDirectory) });
        const tok = formatAtToken(disp);
        return tok ? `${tok} ` : '';
      }

      const sourcePath = entity.sourcePath || '';
      const sourceDisp = sourcePath && !isBlockedSensitivePath(sourcePath) ? formatDisplayPath(sourcePath, workspaceRoots) : '';
      const sourceLine = Number(entity.sourceLine || entity.line || 0) || null;
      const sourceToken = sourceDisp ? formatAtToken(sourceDisp, sourceLine ? `#L${sourceLine}` : '') : '';
      const rawTarget = sanitizeInlineSpanText(entity.rawTarget || entity.title || '');
      if (!rawTarget || isBlockedSensitivePath(rawTarget)) return '';
      const targetCode = wrapInlineCodeSpan(rawTarget);

      if (cat === 'missing_file') {
        return sourceToken
          ? `在 ${sourceToken} 中引用的 ${targetCode} 本地尚未找到，请核对路径或补充生成。 `
          : `引用的 ${targetCode} 本地尚未找到，请核对路径或补充生成。 `;
      }
      if (cat === 'ambiguous_name') {
        const cands = (Array.isArray(entity.candidates) ? entity.candidates : [])
          .slice(0, 3)
          .map((c) => {
            const cp = typeof c === 'string' ? c : c?.resolvedPath || c?.path || c?.relPath || '';
            return cp && !isBlockedSensitivePath(cp) ? formatDisplayPath(cp, workspaceRoots) : '';
          })
          .filter(Boolean);
        const candText = cands.join('、') || '多处候选';
        return sourceToken
          ? `在 ${sourceToken} 中引用的 ${targetCode} 在工作区存在多处同名候选（${candText}），请明确具体路径。 `
          : `引用的 ${targetCode} 在工作区存在多处同名候选（${candText}），请明确具体路径。 `;
      }
      if (cat === 'wildcard_pattern') {
        const n = Array.isArray(entity.matchedFiles)
          ? entity.matchedFiles.length
          : Math.max(0, Number(entity.matchedCount ?? entity.matchCount ?? 0));
        return sourceToken
          ? `在 ${sourceToken} 中的通配引用 ${targetCode}（当前目录匹配 ${n} 个文件） `
          : `通配引用 ${targetCode}（当前目录匹配 ${n} 个文件） `;
      }
      if (cat === 'broken_symlink') {
        return sourceToken
          ? `在 ${sourceToken} 中引用的 ${targetCode} 为失效符号链接，请核对目标路径。 `
          : `引用的 ${targetCode} 为失效符号链接，请核对目标路径。 `;
      }
      if (cat === 'permission_denied') {
        return sourceToken
          ? `在 ${sourceToken} 中引用的 ${targetCode} 当前无权访问，请检查文件权限。 `
          : `引用的 ${targetCode} 当前无权访问，请检查文件权限。 `;
      }
      if (cat === 'invalid_path_syntax') {
        return sourceToken
          ? `在 ${sourceToken} 中引用的 ${targetCode} 路径格式无效，请核对路径书写。 `
          : `引用的 ${targetCode} 路径格式无效，请核对路径书写。 `;
      }
      return sourceToken
        ? `在 ${sourceToken} 中引用的 ${targetCode} 暂无法定位，请核对路径。 `
        : `引用的 ${targetCode} 暂无法定位，请核对路径。 `;
    }

    // 4. Normal existing file / directory
    const targetPath = entity.resolvedPath || entity.path || '';
    if (!targetPath || isBlockedSensitivePath(targetPath)) return '';
    const isDir = Boolean(entity.isDirectory || kind === 'directory' || cat === 'local_dir');
    const disp = formatDisplayPath(targetPath, workspaceRoots, { isDirectory: isDir });
    if (!disp) return '';
    const lineStart = !isDir ? Number(entity.lineStart || 0) || null : null;
    const lineEnd = !isDir ? Number(entity.lineEnd || 0) || null : null;
    const lineSuffix = lineStart
      ? lineEnd && lineEnd > lineStart
        ? `#L${lineStart}-L${lineEnd}`
        : `#L${lineStart}`
      : '';
    const tok = formatAtToken(disp, lineSuffix);
    return tok ? `${tok} ` : '';
  }

  function extractCueTextFromRow(trEl) {
    if (!trEl) return '';
    const cells = Array.from(trEl.querySelectorAll('td'));
    if (!cells.length) return '';
    const last = cells[cells.length - 1];
    return String(last?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function findNearestPrecedingHeading(canvasEl, anchorNode) {
    if (!canvasEl || !anchorNode) return '';
    const headings = Array.from(canvasEl.querySelectorAll('h1, h2, h3, h4, h5, h6')).filter(
      (h) => String(h.textContent || '').trim().length > 0
    );
    if (!headings.length) return '';
    const el = anchorNode.nodeType === 1 ? anchorNode : anchorNode.parentElement;
    const direct = el?.closest?.('h1, h2, h3, h4, h5, h6');
    if (direct && canvasEl.contains(direct)) {
      return String(direct.textContent || '').replace(/\s+/g, ' ').trim();
    }
    let best = '';
    for (const h of headings) {
      try {
        const rel = h.compareDocumentPosition(anchorNode);
        // DOCUMENT_POSITION_FOLLOWING (4) means anchorNode comes AFTER heading `h`
        if (rel & 4) {
          best = String(h.textContent || '').replace(/\s+/g, ' ').trim();
        } else {
          break;
        }
      } catch {}
    }
    return best;
  }

  /**
   * Detects structured coordinate context inside `.aw-doc-canvas` for right-click or selection quotes:
   * slides, spreadsheet/CSV/TSV/JSONL rows, subtitle cues, archive entries, and DOCX/EPUB headings.
   */
  function extractDocCoordinateFromNode(
    rawNode,
    { filePath = '', format = '', sheetName = '', sectionTitle = '', forSelection = false, endNode = null } = {}
  ) {
    if (!rawNode) return null;
    const el = rawNode.nodeType === 1 ? rawNode : rawNode.parentElement;
    if (!el) return null;
    const canvasEl = el.closest?.('.aw-doc-canvas');
    if (!canvasEl) return null;

    const viewerEl = canvasEl.closest?.('.aw-doc-viewer');
    const resolvedFormat = String(format || viewerEl?.getAttribute?.('data-aw-doc-format') || '').toLowerCase();
    const resolvedFilePath = filePath || viewerEl?.getAttribute?.('data-aw-doc-path') || '';

    // 1. Presentation slide (.pptx / .ppt / .odp / HiRes)
    const slideEl = el.closest?.('.aw-slide-frame-wrap[data-slide-no], .aw-slide-card[data-slide-no]');
    if (slideEl && canvasEl.contains(slideEl)) {
      const slideNo = Number(slideEl.getAttribute('data-slide-no') || 0);
      if (slideNo > 0) {
        return {
          kind: 'slide',
          filePath: resolvedFilePath,
          slideNo,
          title: `第 ${slideNo} 页幻灯片`,
        };
      }
    }

    // 2. Subtitle cue row (.srt / .ass / .ssa / .vtt / .lrc)
    const cueRow = el.closest?.('tr[data-aw-cue-time]');
    if (cueRow && canvasEl.contains(cueRow)) {
      const cueTime = String(cueRow.getAttribute('data-aw-cue-time') || '').trim();
      const cueIndex = Number(cueRow.getAttribute('data-aw-cue-index') || cueRow.getAttribute('data-aw-row') || 0);
      const cueText = extractCueTextFromRow(cueRow);
      if (cueTime) {
        return {
          kind: 'subtitle_cue',
          filePath: resolvedFilePath,
          cueIndex,
          cueTime,
          cueText,
          title: cueIndex ? `字幕 #${cueIndex} [${cueTime}]` : `字幕 [${cueTime}]`,
        };
      }
    }

    // 3. Archive entry row (.zip / .tar / .tar.gz / .7z / .rar)
    const archRow = el.closest?.('tr[data-aw-archive-entry]');
    if (archRow && canvasEl.contains(archRow)) {
      const entryPath = String(archRow.getAttribute('data-aw-archive-entry') || '').trim();
      if (entryPath) {
        return {
          kind: 'archive_entry',
          filePath: resolvedFilePath,
          entryPath,
          title: baseName(entryPath) || entryPath,
        };
      }
    }

    // 4. Spreadsheet / SQLite / CSV / TSV / JSONL table row
    const sheetRow = el.closest?.('tr[data-aw-row]');
    if (sheetRow && canvasEl.contains(sheetRow)) {
      const r1 = Number(sheetRow.getAttribute('data-aw-row') || 0);
      if (r1 > 0) {
        let rowNo = r1;
        let rowEnd = null;
        if (endNode) {
          const endEl = endNode.nodeType === 1 ? endNode : endNode.parentElement;
          const endSheetRow = endEl?.closest?.('tr[data-aw-row]');
          if (endSheetRow && canvasEl.contains(endSheetRow)) {
            const r2 = Number(endSheetRow.getAttribute('data-aw-row') || 0);
            if (r2 > 0) {
              rowNo = Math.min(r1, r2);
              const maxR = Math.max(r1, r2);
              if (maxR > rowNo) rowEnd = maxR;
            }
          }
        }
        const effSheet = String(sheetName || canvasEl.getAttribute('data-aw-sheet-name') || '').trim();
        const rowCells = Array.from(sheetRow.querySelectorAll('td:not(.aw-sheet-rn)'))
          .map((td) => String(td.textContent || '').trim())
          .filter(Boolean);
        const rowLabel = rowEnd ? `第 ${rowNo}-${rowEnd} 行` : `第 ${rowNo} 行`;
        return {
          kind: 'sheet_row',
          filePath: resolvedFilePath,
          sheetName: effSheet,
          rowNo,
          rowEnd,
          rowText: rowCells.join('\t'),
          title: effSheet ? `${effSheet} · ${rowLabel}` : rowLabel,
        };
      }
    }

    // 5. DOCX / DOC / ODT / RTF / EPUB heading or chapter
    const isRichProse = ['docx', 'doc', 'odt', 'rtf', 'epub'].includes(resolvedFormat);
    if (isRichProse) {
      const directH = el.closest?.('h1, h2, h3, h4, h5, h6');
      if (directH && canvasEl.contains(directH)) {
        const hText = String(directH.textContent || '').replace(/\s+/g, ' ').trim();
        if (hText) {
          return {
            kind: 'heading',
            filePath: resolvedFilePath,
            heading: hText,
            directHeading: true,
            title: `§ ${hText.slice(0, 40)}`,
          };
        }
      }
      if (forSelection) {
        const nearest =
          findNearestPrecedingHeading(canvasEl, rawNode) ||
          String(sectionTitle || canvasEl.getAttribute('data-aw-section-title') || '').trim();
        if (nearest) {
          return {
            kind: 'heading',
            filePath: resolvedFilePath,
            heading: nearest,
            directHeading: false,
            title: `§ ${nearest.slice(0, 40)}`,
          };
        }
      }
    }

    return null;
  }

  function getDefaultLabels() {
    const plat = typeof navigator !== 'undefined' ? String(navigator.platform || navigator.userAgent || '') : '';
    const isMac = /Mac|Darwin/i.test(plat);
    const isWin = /Win/i.test(plat);
    if (isMac) {
      return {
        openDir: '在访达中打开',
        revealFile: '在访达中显示',
        openParent: '打开所在文件夹',
        copyPath: '复制路径',
        openTab: '在侧边栏新标签页打开',
      };
    }
    if (isWin) {
      return {
        openDir: '在文件资源管理器中打开',
        revealFile: '在文件资源管理器中显示',
        openParent: '打开所在文件夹',
        copyPath: '复制路径',
        openTab: '在侧边栏新标签页打开',
      };
    }
    return {
      openDir: '在文件管理器中打开',
      revealFile: '在文件管理器中显示',
      openParent: '打开所在文件夹',
      copyPath: '复制路径',
      openTab: '在侧边栏新标签页打开',
    };
  }

  // ── Singleton Floating Menu Controller (z-index above Tree / File Finder / Popovers) ──
  let activeMenuCleanup = null;
  let activeMenuEl = null;

  function closeMenu() {
    if (typeof activeMenuCleanup === 'function') {
      const fn = activeMenuCleanup;
      activeMenuCleanup = null;
      try { fn(); } catch {}
    }
    if (activeMenuEl) {
      try { activeMenuEl.remove(); } catch {}
      activeMenuEl = null;
    }
  }

  function isMenuOpen() {
    return Boolean(activeMenuEl && activeMenuEl.isConnected);
  }

  function openActionMenu({
    doc = typeof document !== 'undefined' ? document : null,
    x = 0,
    y = 0,
    anchorRect = null,
    alignRight = false,
    roleAttr = 'explorer-ctx-menu',
    headerIconHtml = '',
    headerText = '',
    headerTitle = '',
    headerBadge = '',
    items = [],
    theme = '',
    onClose = null,
  } = {}) {
    closeMenu();
    if (!doc || !doc.body) return null;
    const validItems = (Array.isArray(items) ? items : []).filter(Boolean);
    if (!validItems.length) return null;

    const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
    const menu = mark(doc.createElement('div'));
    menu.className = 'aw-ctx-menu';
    menu.setAttribute('data-aw-role', roleAttr);
    menu.setAttribute('role', 'menu');
    menu.style.zIndex = '2147483647';

    const resolvedTheme =
      theme ||
      doc.documentElement?.getAttribute?.('data-aw-theme') ||
      '';
    if (resolvedTheme && resolvedTheme !== 'auto') {
      menu.setAttribute('data-aw-theme', resolvedTheme);
    }

    menu.addEventListener('click', (ev) => ev.stopPropagation());
    menu.addEventListener('mousedown', (ev) => ev.stopPropagation());
    menu.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });

    if (headerText) {
      const header = mark(doc.createElement('div'));
      header.className = 'aw-ctx-header';
      if (headerTitle) header.title = headerTitle;
      header.innerHTML = `${headerIconHtml || ''}<span class="aw-ctx-header-name">${esc(headerText)}</span>${
        headerBadge ? `<span class="aw-ctx-header-badge">${esc(headerBadge)}</span>` : ''
      }`;
      menu.appendChild(header);
    }

    const menuButtons = [];
    let lastWasSep = true;
    for (const item of validItems) {
      if (item.sep) {
        if (!lastWasSep && menuButtons.length > 0) {
          const sep = mark(doc.createElement('div'));
          sep.className = 'aw-ctx-sep';
          menu.appendChild(sep);
          lastWasSep = true;
        }
        continue;
      }
      if (item.dividerBefore && !lastWasSep && menuButtons.length > 0) {
        const sep = mark(doc.createElement('div'));
        sep.className = 'aw-ctx-sep';
        menu.appendChild(sep);
        lastWasSep = true;
      }
      const btn = mark(doc.createElement('button'));
      btn.type = 'button';
      btn.className = 'aw-host-menuitem';
      btn.setAttribute('role', 'menuitem');
      btn.style.setProperty('--aw-i', String(Math.min(menuButtons.length, 8)));
      if (item.tone) btn.setAttribute('data-aw-tone', String(item.tone));
      if (item.ctxAct) btn.setAttribute('data-aw-ctx-act', item.ctxAct);
      if (item.selAct) btn.setAttribute('data-aw-sel-act', item.selAct);
      if (item.tabAct) btn.setAttribute('data-aw-tab-act', item.tabAct);
      if (item.menuAct || item.id) btn.setAttribute(item.actionAttr || 'data-aw-menu-act', item.menuAct || item.id);
      if (item.disabled) btn.disabled = true;
      if (item.title) btn.title = item.title;
      const kbdText = item.kbd || item.hint || '';
      btn.innerHTML = `${item.icon || ''}<span class="aw-host-menuitem-label">${esc(item.label || '')}</span>${
        kbdText ? `<span class="aw-ctx-kbd">${esc(kbdText)}</span>` : ''
      }`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (item.disabled) return;
        closeMenu();
        try {
          const fn = item.onClick || item.onSelect;
          void fn?.(ev);
        } catch {}
      });
      menu.appendChild(btn);
      menuButtons.push(btn);
      lastWasSep = false;
    }

    // Remove trailing separator if any
    if (menu.lastElementChild?.classList?.contains('aw-ctx-sep')) {
      menu.lastElementChild.remove();
    }
    if (!menuButtons.length) return null;

    const vw = win?.innerWidth || 1200;
    const vh = win?.innerHeight || 800;
    const initLeft = anchorRect ? (alignRight ? anchorRect.right - 220 : anchorRect.left) : x;
    const initTop = anchorRect ? anchorRect.bottom + 6 : y;
    menu.style.left = `${Math.max(8, initLeft)}px`;
    menu.style.top = `${Math.max(8, initTop)}px`;
    doc.body.appendChild(menu);

    const rect = menu.getBoundingClientRect();
    let finalLeft = anchorRect ? (alignRight ? anchorRect.right - rect.width : anchorRect.left) : x;
    let finalTop = anchorRect ? anchorRect.bottom + 6 : y;
    if (finalLeft + rect.width > vw - 8) finalLeft = vw - rect.width - 8;
    if (finalLeft < 8) finalLeft = 8;
    let openedAbove = false;
    if (finalTop + rect.height > vh - 8) {
      if (anchorRect) {
        const above = anchorRect.top - rect.height - 6;
        if (above >= 8) {
          finalTop = above;
          openedAbove = true;
        } else {
          finalTop = Math.max(8, vh - rect.height - 8);
        }
      } else {
        finalTop = Math.max(8, vh - rect.height - 8);
      }
    }
    if (finalTop < 8) finalTop = 8;
    menu.setAttribute('data-aw-origin', openedAbove ? 'bottom' : 'top');
    menu.style.left = `${Math.round(finalLeft)}px`;
    menu.style.top = `${Math.round(finalTop)}px`;

    let focusIdx = -1;
    const onKeyDown = (ev) => {
      if (!menu.isConnected) {
        closeMenu();
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation?.();
        closeMenu();
        return;
      }
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Home' || ev.key === 'End') {
        ev.preventDefault();
        ev.stopPropagation();
        const enabled = menuButtons.filter((b) => !b.disabled);
        if (!enabled.length) return;
        if (ev.key === 'Home') {
          focusIdx = 0;
        } else if (ev.key === 'End') {
          focusIdx = enabled.length - 1;
        } else {
          focusIdx = ev.key === 'ArrowDown'
            ? (focusIdx + 1) % enabled.length
            : (focusIdx <= 0 ? enabled.length - 1 : focusIdx - 1);
        }
        try { enabled[focusIdx].focus(); } catch {}
      }
    };
    const onOutsideDown = (ev) => {
      if (!menu.contains(ev.target)) {
        closeMenu();
      }
    };
    const onBlur = () => closeMenu();

    const cleanup = () => {
      win?.removeEventListener?.('keydown', onKeyDown, true);
      doc.removeEventListener('mousedown', onOutsideDown, true);
      win?.removeEventListener?.('blur', onBlur);
      try { menu.remove(); } catch {}
      if (activeMenuEl === menu) activeMenuEl = null;
      if (typeof onClose === 'function') {
        try { onClose(); } catch {}
      }
    };

    activeMenuEl = menu;
    activeMenuCleanup = cleanup;
    win?.addEventListener?.('keydown', onKeyDown, true);
    win?.addEventListener?.('blur', onBlur);
    // Defer mousedown registration to next tick so the triggering right-click mousedown never closes the menu
    setTimeout(() => {
      if (activeMenuCleanup === cleanup) {
        doc.addEventListener('mousedown', onOutsideDown, true);
      }
    }, 0);

    return { el: menu, close: closeMenu };
  }

  function pickEntityIcon(entity) {
    const kind = String(entity?.kind || entity?.type || '');
    if (kind === 'slide') return ENTITY_ICONS.slide;
    if (kind === 'sheet_row') return ENTITY_ICONS.table;
    if (kind === 'subtitle_cue') return ENTITY_ICONS.subtitle;
    if (kind === 'archive_entry') return ENTITY_ICONS.archive;
    if (kind === 'heading') return ENTITY_ICONS.heading;
    if (Shared?.pickIconForItem) return Shared.pickIconForItem(entity);
    return Shared?.ICONS?.file || '';
  }

  function getQuoteActionLabel(entity) {
    const kind = String(entity?.kind || entity?.type || '');
    if (kind === 'slide') return '引用此页到输入框';
    if (kind === 'sheet_row') return '引用此行到输入框';
    if (kind === 'subtitle_cue') return '引用此条字幕到输入框';
    if (kind === 'archive_entry') return '引用包内路径到输入框';
    if (kind === 'heading') return '引用此章节到输入框';
    return '引用到输入框';
  }

  /**
   * Opens the Unified Entity Context Menu for any entity across all 6 surfaces:
   * files, directories, MD chips (openable & diagnostic), links popover rows,
   * File Finder cards, AE Tree nodes, breadcrumbs, and cross-format coordinates.
   */
  function openEntityContextMenu({
    doc = typeof document !== 'undefined' ? document : null,
    entity,
    x = 0,
    y = 0,
    workspaceRoots = [],
    activeFilePath = '',
    theme = '',
    labels = null,
    handlers = {},
    onClose = null,
  } = {}) {
    if (!entity || !doc) return null;
    const ICONS = Shared?.ICONS || {};
    const lbl = labels || getDefaultLabels();
    const blocked = isBlockedEntity(entity);
    const kind = String(entity.kind || entity.type || '');
    const isCoord = ['slide', 'sheet_row', 'subtitle_cue', 'archive_entry', 'heading'].includes(kind);
    const targetPath = String(entity.resolvedPath || entity.path || entity.filePath || '').trim();
    const isDir = Boolean(entity.isDirectory || kind === 'directory' || entity.category === 'local_dir');
    const isOpenable = entity.openable !== false && !isCoord && Boolean(targetPath) && !blocked;
    const isLocalPath = Boolean(targetPath && isLocalAbsolutePath(targetPath) && !blocked);
    const isCurrentActive = Boolean(activeFilePath && targetPath && normKey(targetPath) === normKey(activeFilePath));

    const quoteText = blocked ? '' : formatEntityForComposer(entity, workspaceRoots);
    const items = [];

    // 1. Composer Quote action (omitted completely for blocked_sensitive / blocked_unc_or_device)
    if (quoteText && typeof handlers.onQuoteToComposer === 'function') {
      items.push({
        ctxAct: 'quote-to-chat',
        icon: ENTITY_ICONS.quote,
        label: getQuoteActionLabel(entity),
        kbd: '@',
        onClick: () => handlers.onQuoteToComposer(quoteText, entity),
      });
    }

    if (isCoord && quoteText && typeof handlers.onCopyText === 'function') {
      items.push({
        ctxAct: 'copy-quote',
        icon: ICONS.copy || '',
        label: '复制引用文本',
        onClick: () => handlers.onCopyText(quoteText, '已复制引用文本'),
      });
    }

    if (kind === 'subtitle_cue' && entity.cueText && typeof handlers.onCopyText === 'function') {
      items.push({
        ctxAct: 'copy-content',
        icon: ICONS.file || '',
        label: '复制该条字幕内容',
        onClick: () => handlers.onCopyText(entity.cueText, '已复制字幕内容'),
      });
    } else if (kind === 'sheet_row' && entity.rowText && typeof handlers.onCopyText === 'function') {
      items.push({
        ctxAct: 'copy-content',
        icon: ICONS.file || '',
        label: '复制该行内容',
        onClick: () => handlers.onCopyText(entity.rowText, '已复制该行内容'),
      });
    }

    // 2. Diagnostic remedies for unopenable refs
    if (!isCoord && entity.openable === false) {
      items.push({ sep: true });
      if (entity.canOpenExternal && isLocalPath && typeof handlers.onOpenExternal === 'function') {
        items.push({
          ctxAct: 'open-external',
          icon: ICONS.externalTab || '',
          label: '用系统软件打开',
          onClick: () => handlers.onOpenExternal(targetPath, entity),
        });
      }
      const safeParentDir =
        entity.parentDirPath && isLocalAbsolutePath(entity.parentDirPath) && !isBlockedSensitivePath(entity.parentDirPath)
          ? entity.parentDirPath
          : '';
      if (entity.parentDirExists && safeParentDir && !blocked && typeof handlers.onOpenParentTab === 'function') {
        items.push({
          ctxAct: 'open-parent-tab',
          icon: ICONS.folder || '',
          label: '在侧边栏打开所在目录',
          onClick: () => handlers.onOpenParentTab(safeParentDir, entity),
        });
      }
      if (entity.category === 'missing_file' && !blocked && typeof handlers.onSearchFileName === 'function') {
        items.push({
          ctxAct: 'search-file',
          icon: ICONS.search || '',
          label: '全局文件检索',
          onClick: () => handlers.onSearchFileName(baseName(entity.rawTarget || targetPath || ''), entity),
        });
      }
    }

    // 3. System Explorer & Path actions
    const explorerGroup = [];
    const safeRevealParentDir =
      entity.parentDirPath && isLocalAbsolutePath(entity.parentDirPath) && !isBlockedSensitivePath(entity.parentDirPath)
        ? entity.parentDirPath
        : '';
    if (isLocalPath && typeof handlers.onReveal === 'function') {
      explorerGroup.push({
        ctxAct: 'reveal',
        icon: ICONS.folderOpen || '',
        label: isDir ? lbl.openDir : lbl.revealFile,
        onClick: () => handlers.onReveal(targetPath, { isDirectory: isDir, preferDirectory: false }),
      });
    } else if (entity.canReveal && safeRevealParentDir && !blocked && typeof handlers.onReveal === 'function') {
      explorerGroup.push({
        ctxAct: 'reveal',
        icon: ICONS.folderOpen || '',
        label: lbl.openParent,
        onClick: () => handlers.onReveal(safeRevealParentDir, { isDirectory: true, preferDirectory: true }),
      });
    }

    if (!isDir && !isCoord && isLocalPath && typeof handlers.onOpenParent === 'function') {
      explorerGroup.push({
        ctxAct: 'open-parent',
        icon: ICONS.folder || '',
        label: lbl.openParent,
        onClick: () => handlers.onOpenParent(targetPath),
      });
    }

    const copyTarget = isCoord ? (isLocalPath ? targetPath : '') : (!blocked ? targetPath || entity.rawTarget || '' : '');
    const copyTextFn =
      typeof handlers.onCopyText === 'function'
        ? handlers.onCopyText
        : typeof handlers.onCopyPath === 'function'
        ? (txt) => handlers.onCopyPath(txt, '')
        : null;

    if (kind === 'archive_entry' && entity.entryPath && !isBlockedSensitivePath(entity.entryPath) && copyTextFn) {
      explorerGroup.push({
        ctxAct: 'copy-entry-path',
        icon: ICONS.copy || '',
        label: '复制包内路径',
        onClick: () => copyTextFn(entity.entryPath, '已复制包内路径'),
      });
    }

    let hasRelPath = false;
    if (!isCoord && copyTarget && copyTextFn) {
      const entryName = baseName(copyTarget);
      if (entryName) {
        explorerGroup.push({
          ctxAct: 'copy-name',
          icon: ICONS.copy || '',
          label: isDir ? '复制文件夹名' : '复制文件名',
          onClick: () => copyTextFn(entryName, isDir ? '已复制文件夹名' : '已复制文件名'),
        });
      }
      if (isLocalPath && Array.isArray(workspaceRoots) && workspaceRoots.length) {
        const relDisp = formatDisplayPath(targetPath, workspaceRoots, { isDirectory: false });
        if (relDisp && normKey(relDisp) !== normKey(targetPath)) {
          hasRelPath = true;
          explorerGroup.push({
            ctxAct: 'copy-rel-path',
            icon: ICONS.copy || '',
            label: '复制相对路径',
            onClick: () => copyTextFn(relDisp, '已复制相对路径'),
          });
        }
      }
    }

    if (copyTarget && typeof handlers.onCopyPath === 'function') {
      explorerGroup.push({
        ctxAct: 'copy-path',
        icon: ICONS.copy || '',
        label: hasRelPath ? '复制完整路径' : lbl.copyPath,
        onClick: () => handlers.onCopyPath(copyTarget, entity.title || baseName(copyTarget)),
      });
    }

    if (explorerGroup.length) {
      if (items.length) items.push({ sep: true });
      items.push(...explorerGroup);
    }

    // 4. Side-Pane Tab / Conversation / Anchor navigation
    const navGroup = [];
    if (isOpenable && !isCurrentActive && typeof handlers.onOpenTab === 'function') {
      navGroup.push({
        ctxAct: 'open-tab',
        icon: ICONS.externalTab || '',
        label: lbl.openTab,
        onClick: () => handlers.onOpenTab(entity, { background: false }),
      });
    }
    if (isOpenable && !isCurrentActive && typeof handlers.onOpenBgTab === 'function') {
      navGroup.push({
        ctxAct: 'open-bg-tab',
        icon: ICONS.plus || ICONS.externalTab || '',
        label: '在后台新标签页打开',
        onClick: () => handlers.onOpenBgTab(entity, { background: true }),
      });
    }
    if (entity.conversationId && typeof handlers.onOpenConversation === 'function') {
      navGroup.push({
        ctxAct: 'open-conv',
        icon: ENTITY_ICONS.chat,
        label: '打开所在对话',
        onClick: () => handlers.onOpenConversation(entity),
      });
    }
    if (
      isOpenable &&
      (isDir || /\.(?:md|mdx|markdown|txt)$/i.test(targetPath)) &&
      typeof handlers.onPinAnchor === 'function'
    ) {
      navGroup.push({
        ctxAct: 'pin-anchor',
        icon: ICONS.anchor || '',
        label: '设为母页',
        onClick: () => handlers.onPinAnchor(entity),
      });
    }

    if (navGroup.length) {
      if (items.length) items.push({ sep: true });
      items.push(...navGroup);
    }

    if (!items.length) return null;

    const headerTitle = entity.title || baseName(targetPath || entity.rawTarget || '');
    return openActionMenu({
      doc,
      x,
      y,
      roleAttr: 'explorer-ctx-menu',
      headerIconHtml: pickEntityIcon(entity),
      headerText: headerTitle,
      headerTitle: !blocked ? targetPath || entity.rawTarget || headerTitle : '',
      items,
      theme,
      onClose,
    });
  }

  /**
   * Opens the Unified Selection Context Menu for right-pane & Mode 2 text selections
   * (supports line ranges and cross-format coordinates: slides, sheets, subtitles, archives, DOCX/EPUB headings).
   */
  function openSelectionContextMenu({
    doc = typeof document !== 'undefined' ? document : null,
    selCtx,
    x = 0,
    y = 0,
    workspaceRoots = [],
    theme = '',
    handlers = {},
    onClose = null,
  } = {}) {
    if (!selCtx?.selectedText || !doc) return null;
    const ICONS = Shared?.ICONS || {};
    const isMac = Boolean(Shared?.isMacPlatform?.());

    let locHint = '';
    if (selCtx.coord?.kind === 'slide' && selCtx.coord.slideNo) {
      locHint = ` · 第 ${selCtx.coord.slideNo} 页`;
    } else if (selCtx.coord?.kind === 'sheet_row' && selCtx.coord.rowNo) {
      const rRange =
        selCtx.coord.rowEnd && selCtx.coord.rowEnd > selCtx.coord.rowNo
          ? `${selCtx.coord.rowNo}-${selCtx.coord.rowEnd}`
          : String(selCtx.coord.rowNo);
      locHint = selCtx.coord.sheetName
        ? ` · ${selCtx.coord.sheetName} 第 ${rRange} 行`
        : ` · 第 ${rRange} 行`;
    } else if (selCtx.coord?.kind === 'subtitle_cue' && selCtx.coord.cueTime) {
      locHint = ` · [${selCtx.coord.cueTime}]`;
    } else if (selCtx.coord?.kind === 'archive_entry' && selCtx.coord.entryPath) {
      locHint = ` · ${baseName(selCtx.coord.entryPath)}`;
    } else if (selCtx.coord?.kind === 'heading' && selCtx.coord.heading) {
      locHint = ` · § ${selCtx.coord.heading.slice(0, 24)}`;
    } else if (selCtx.lineStart) {
      locHint =
        selCtx.lineEnd && selCtx.lineEnd > selCtx.lineStart
          ? ` · 第 ${selCtx.lineStart}-${selCtx.lineEnd} 行`
          : ` · 第 ${selCtx.lineStart} 行`;
    }

    const items = [];
    if (typeof handlers.onCopySelection === 'function') {
      items.push({
        selAct: 'copy-selection',
        icon: ICONS.copy || '',
        label: '复制选中内容',
        kbd: isMac ? '⌘C' : 'Ctrl+C',
        onClick: () => handlers.onCopySelection(selCtx.selectedText),
      });
    }

    const quoteFormatted = formatEntityForComposer({ kind: 'selection', ...selCtx }, workspaceRoots);
    if (quoteFormatted && typeof handlers.onQuoteToComposer === 'function') {
      items.push({
        selAct: 'quote-to-chat',
        icon: ENTITY_ICONS.quote,
        label: '引用选中片段到输入框',
        kbd: '@',
        onClick: () => handlers.onQuoteToComposer(quoteFormatted, selCtx),
      });
    }

    if (selCtx.canEdit && typeof handlers.onEditLocate === 'function') {
      items.push({ sep: true });
      items.push({
        selAct: 'edit-locate',
        icon: ENTITY_ICONS.edit,
        label: '进入编辑并定位到此段',
        onClick: () => handlers.onEditLocate(selCtx),
      });
    }

    if (
      selCtx.filePath &&
      isLocalAbsolutePath(selCtx.filePath) &&
      !isBlockedSensitivePath(selCtx.filePath) &&
      typeof handlers.onCopyPath === 'function'
    ) {
      items.push({ sep: true });
      items.push({
        selAct: 'copy-path',
        icon: ICONS.file || '',
        label: '复制文件路径',
        onClick: () => handlers.onCopyPath(selCtx.filePath, selCtx.title),
      });
    }

    if (!items.length) return null;

    return openActionMenu({
      doc,
      x,
      y,
      roleAttr: 'selection-ctx-menu',
      headerIconHtml: Shared?.pickIconForItem ? Shared.pickIconForItem(selCtx.filePath || selCtx.title) : ICONS.file || '',
      headerText: `${selCtx.title || '当前内容'}${locHint}`,
      headerTitle: selCtx.filePath && !isBlockedSensitivePath(selCtx.filePath) ? selCtx.filePath : '',
      items,
      theme,
      onClose,
    });
  }

  return {
    ENTITY_ICONS,
    normalizeSlashPath,
    isLocalAbsolutePath,
    isBlockedSensitivePath,
    isBlockedEntity,
    formatDisplayPath,
    formatAtToken,
    formatEntityForComposer,
    extractDocCoordinateFromNode,
    openActionMenu,
    openEntityContextMenu,
    openSelectionContextMenu,
    closeMenu,
    isMenuOpen,
  };
});
