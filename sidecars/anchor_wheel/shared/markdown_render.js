// Lightweight, XSS-safe Markdown & Code Renderer with clickable non-overwriting file links,
// fine-grained local reference classification, and heading outline anchors.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.AnchorWheelMarkdown = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const KNOWN_EXT_RE =
    /\.(?:md|mdx|markdown|txt|log|rst|json|jsonc|yaml|yml|toml|ini|cfg|conf|js|mjs|cjs|jsx|ts|mts|cts|tsx|vue|svelte|py|pyw|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|lua|sh|bash|zsh|ps1|bat|cmd|sql|css|scss|less|html|htm|xml|svg|png|jpg|jpeg|webp|gif|avif|bmp|ico|mp4|m4v|webm|mov|qt|mkv|avi|flv|wmv|ts|mts|m2ts|mp3|wav|ogg|flac|m4a|aac|opus|wma|aiff|aif|srt|ass|ssa|vtt|lrc|pdf|csv|tsv|jsonl|ndjson|ipynb|sqlite|sqlite3|db|docx|docm|dotx|doc|xlsx|xlsm|xltx|xls|pptx|ppsx|potx|ppt|odt|ods|odp|rtf|epub|eml|zip|tar|tgz|gz|xz|bz2|zst|7z|rar|glb|stl|obj|ttf|otf|woff|woff2|psd|psb|aep|aepx|prproj|ai|mogrt|prtextstyle|sesx|indd|cube|blend|fbx|max|c4d|tif|tiff|tga|exr|hdr|heic|cmo3|can3|exe|msi|dll|lnk|pem|key|env)$/i;
  const BARE_EXT_ONLY_RE = /^\.[a-z0-9]{1,10}(?:\.[a-z0-9]{1,6})?$/i;
  const BARE_LOCAL_PATH_RE =
    /(file:\/\/\/[^\s<>"'`)\]]+|\\\\(?:[.?]\\[^\s<>"'`|()\]]+|[^\s<>"'`|?*()\]]+(?:\\[^\s<>"'`|?*()\]]+)+)|[A-Za-z]:[\\/][^\s<>"'`|?*()\]]+|(?<![A-Za-z0-9_:/.-])(?:\.\.?[\\/][^\s<>"'`|?*()\]]+|\/(?:Users|home|tmp|var|opt|etc|mnt|Volumes|Applications|Library)\/[^\s<>"'`|?*()\]]+))/g;

  const CHIP_ICON_FOLDER =
    '<svg class="aw-md-chip-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
  const CHIP_ICON_IMAGE =
    '<svg class="aw-md-chip-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
  const CHIP_ICON_VIDEO =
    '<svg class="aw-md-chip-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><polygon points="10 9 15 12 10 15 10 9" fill="currentColor" stroke="none"/></svg>';
  const CHIP_ICON_AUDIO =
    '<svg class="aw-md-chip-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>';
  const CHIP_ICON_FILE =
    '<svg class="aw-md-chip-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isLocalTarget(href) {
    const s = String(href || '').trim();
    if (!s || s.startsWith('#')) return false;
    return !/^(?:https?:|mailto:|tel:|data:|javascript:|blob:|customization:|sidecar:)/i.test(s);
  }

  function pickChipIcon(refMeta) {
    if (!refMeta) return CHIP_ICON_FILE;
    if (refMeta.isDirectory || refMeta.category === 'local_dir') return CHIP_ICON_FOLDER;
    if (refMeta.badge === '图片') return CHIP_ICON_IMAGE;
    if (refMeta.badge === '视频') return CHIP_ICON_VIDEO;
    if (refMeta.badge === '音频') return CHIP_ICON_AUDIO;
    return CHIP_ICON_FILE;
  }

  function renderLinkLabelSafe(rawLabel) {
    // Allow inline code styling inside Markdown link labels (`[`file.md`](...)`) without producing nested <a> tags
    const s = String(rawLabel ?? '');
    const parts = [];
    let last = 0;
    const re = /`([^`]+)`/g;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) parts.push(esc(s.slice(last, m.index)));
      parts.push(`<code>${esc(m[1])}</code>`);
      last = m.index + m[0].length;
    }
    if (last < s.length) parts.push(esc(s.slice(last)));
    return parts.join('');
  }

  function buildRefElementHtml(
    rawTarget,
    displayHtml,
    { refMeta = null, kind = 'inline_path', isCodeChip = false, deadTargetSet = null, lineNo = null } = {}
  ) {
    const clean = String(rawTarget || '').trim();
    const baseCls = isCodeChip ? 'aw-md-file-chip' : 'aw-md-file-link';
    const lineAttr = Number.isFinite(Number(lineNo)) && Number(lineNo) > 0 ? ` data-aw-ref-line="${Number(lineNo)}"` : '';

    if (refMeta) {
      const cat = String(refMeta.category || '');
      if (refMeta.openable) {
        const iconHtml = isCodeChip ? pickChipIcon(refMeta) : '';
        const tip = refMeta.reasonTitle || (refMeta.isDirectory ? '点击在侧边栏浏览目录' : '点击在侧边栏打开');
        return `<a class="${baseCls} aw-md-ref" href="#" draggable="true" data-aw-link="${esc(clean)}" data-aw-ref-key="${esc(clean)}" data-aw-ref-kind="${esc(kind)}" data-aw-ref-cat="${esc(cat)}"${lineAttr} data-aw-openable="1" data-aw-resolved="${esc(refMeta.resolvedPath || '')}" data-aw-dir="${refMeta.isDirectory ? '1' : '0'}" data-dead="0" title="${esc(tip)}">${iconHtml}<span class="aw-md-ref-txt">${displayHtml}</span></a>`;
      }
      const tipPrefix = refMeta.badge ? `[${refMeta.badge}] ` : '';
      const tip = `${tipPrefix}${refMeta.reasonTitle || '暂无法在侧边栏打开（点击查看原因）'}`;
      return `<button type="button" class="${baseCls} aw-md-ref aw-md-ref-unopenable" data-aw-link="${esc(clean)}" data-aw-ref-key="${esc(clean)}" data-aw-ref-kind="${esc(kind)}" data-aw-ref-cat="${esc(cat)}"${lineAttr} data-aw-openable="0" data-dead="1" title="${esc(tip)}"><span class="aw-md-ref-txt">${displayHtml}</span></button>`;
    }

    // Legacy fallback when caller does not supply refMap
    const isDead = Boolean(deadTargetSet?.has(clean));
    return `<a class="${baseCls} aw-md-ref" href="#" draggable="true" data-aw-link="${esc(clean)}" data-aw-ref-key="${esc(clean)}" data-aw-ref-kind="${esc(kind)}"${lineAttr} data-aw-openable="${isDead ? '0' : '1'}" data-dead="${isDead ? '1' : '0'}">${displayHtml}</a>`;
  }

  function renderInline(rawText, opts = {}, lineNo = null) {
    const deadTargetSet = opts.deadSet || null;
    const refMap = opts.refMap && typeof opts.refMap === 'object' ? opts.refMap : null;
    const effLineNo = Number.isFinite(Number(lineNo)) && Number(lineNo) > 0 ? Number(lineNo) : Number(opts.lineNo || 0) || null;
    const lookupRef = (k) => (refMap && Object.prototype.hasOwnProperty.call(refMap, k) ? refMap[k] : null);
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.push(html) - 1;
      return `\u0000AWTOK${idx}\u0000`;
    };

    let work = String(rawText ?? '');

    // 1. Preserve safe inline <br> / <br/> breaks (commonly used in GFM tables)
    work = work.replace(/<br\s*\/?>/gi, () => stash('<br/>'));

    // 2. Standard Markdown links [label](href) FIRST (prevents nested <a> when label contains backticks like [`foo.md`](...))
    work = work.replace(/!?\[([^\]]+)\]\(([^)\r\n]+)\)/g, (full, rawLabel, rawHref) => {
      const isImgSyntax = full.startsWith('!');
      const cleanHref = String(rawHref || '').trim();
      const labelHtml = renderLinkLabelSafe(rawLabel);
      if (/^(?:https?:\/\/|mailto:)/i.test(cleanHref)) {
        return stash(
          `<a class="aw-md-ext-link" href="${esc(cleanHref)}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`
        );
      }
      if (cleanHref.startsWith('#')) {
        return stash(`<a class="aw-md-anchor-link" href="${esc(cleanHref)}">${labelHtml}</a>`);
      }
      const refMeta = lookupRef(cleanHref);
      return stash(
        buildRefElementHtml(cleanHref, isImgSyntax ? `${labelHtml}` : labelHtml, {
          refMeta,
          kind: 'markdown',
          isCodeChip: false,
          deadTargetSet,
          lineNo: effLineNo,
        })
      );
    });

    // 3. Obsidian [[wikilink#heading|alias]]
    work = work.replace(/\[\[([^\]|\r\n#]+)(?:#([^\]|\r\n]+))?(?:\|([^\]\r\n]+))?\]\]/g, (_m, target, _head, alias) => {
      const cleanTarget = String(target || '').trim();
      const labelHtml = esc(String(alias || target || '').trim());
      const refMeta = lookupRef(cleanTarget);
      return stash(
        buildRefElementHtml(cleanTarget, labelHtml, {
          refMeta,
          kind: 'wikilink',
          isCodeChip: false,
          deadTargetSet,
          lineNo: effLineNo,
        })
      );
    });

    // 4. Inline code spans `...`
    work = work.replace(/`([^`\r\n]+)`/g, (_m, rawInner) => {
      const clean = String(rawInner || '').trim();
      if (/^https?:\/\/\S+$/i.test(clean)) {
        return stash(
          `<a class="aw-md-ext-link aw-md-code-url" href="${esc(clean)}" target="_blank" rel="noopener noreferrer"><code>${esc(clean)}</code></a>`
        );
      }
      if (refMap) {
        const refMeta = lookupRef(clean);
        if (refMeta) {
          return stash(
            buildRefElementHtml(clean, esc(clean), {
              refMeta,
              kind: 'inline_path',
              isCodeChip: true,
              deadTargetSet,
              lineNo: effLineNo,
            })
          );
        }
        return stash(`<code>${esc(rawInner)}</code>`);
      }
      // Legacy heuristic when refMap is not provided (excludes bare extensions like `.mp4`)
      const strippedLine = clean.replace(/#L\d+(?:-L?\d+)?$/i, '');
      if (
        isLocalTarget(clean) &&
        !BARE_EXT_ONLY_RE.test(strippedLine) &&
        !/\s{2,}/.test(clean) &&
        KNOWN_EXT_RE.test(strippedLine)
      ) {
        return stash(
          buildRefElementHtml(clean, esc(clean), {
            refMeta: null,
            kind: 'inline_path',
            isCodeChip: true,
            deadTargetSet,
            lineNo: effLineNo,
          })
        );
      }
      return stash(`<code>${esc(rawInner)}</code>`);
    });

    // 5. Bare remote URLs (protect before bare local path scan)
    work = work.replace(/https?:\/\/[^\s<>"'`)\]]+/gi, (url) => {
      const trimmed = url.replace(/[.,;:!?。，；：！？）】》]+$/, '');
      const suffix = url.slice(trimmed.length);
      return `${stash(`<a class="aw-md-ext-link" href="${esc(trimmed)}" target="_blank" rel="noopener noreferrer">${esc(trimmed)}</a>`)}${suffix}`;
    });

    // 6. Bare local paths (Windows C:\..., file:///..., UNC \\..., POSIX /Users/..., ./...)
    work = work.replace(BARE_LOCAL_PATH_RE, (rawTok) => {
      const clean = rawTok.replace(/[.,;:!?。，；：！？）】》]+$/, '');
      const suffix = rawTok.slice(clean.length);
      if (refMap) {
        const refMeta = refMap[clean] || null;
        if (!refMeta) return rawTok;
        return `${stash(
          buildRefElementHtml(clean, esc(clean), {
            refMeta,
            kind: 'bare_path',
            isCodeChip: true,
            deadTargetSet,
            lineNo: effLineNo,
          })
        )}${suffix}`;
      }
      if (/^file:\/\//i.test(clean) || (/^[A-Za-z]:[\\/]/.test(clean) && KNOWN_EXT_RE.test(clean))) {
        return `${stash(
          buildRefElementHtml(clean, esc(clean), {
            refMeta: null,
            kind: 'bare_path',
            isCodeChip: true,
            deadTargetSet,
            lineNo: effLineNo,
          })
        )}${suffix}`;
      }
      return rawTok;
    });

    // Escape remaining plain text
    let text = esc(work);

    // Bold, Italic, Strikethrough (safe from touching stashed tokens)
    text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // Restore protected tokens
    if (tokens.length) {
      text = text.replace(/\u0000AWTOK(\d+)\u0000/g, (_m, i) => tokens[Number(i)] || '');
    }
    return text;
  }

  function renderMarkdown(markdownText, opts = {}) {
    const lines = String(markdownText || '').split(/\r?\n/);
    const inlineOpts = {
      deadSet: opts.deadSet || null,
      refMap: opts.refMap && typeof opts.refMap === 'object' ? opts.refMap : null,
    };
    const out = [];
    let i = 0;
    let headingSeq = 0;

    while (i < lines.length) {
      const line = lines[i];
      const lineNo = i + 1;

      // Fenced code block (respects N-backtick / N-tilde opening length for nested fences)
      const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) {
        const marker = fence[1][0];
        const fenceLen = fence[1].length;
        const lang = fence[2].trim();
        const closeRe = new RegExp(`^\\s*${marker}{${fenceLen},}\\s*$`);
        const codeLines = [];
        i++;
        while (i < lines.length && !closeRe.test(lines[i])) {
          codeLines.push(lines[i]);
          i++;
        }
        i++; // skip closing fence
        out.push(
          `<div class="aw-md-codewrap" data-aw-line="${lineNo}"><div class="aw-md-codehead"><span>${esc(lang || 'text')}</span><button type="button" class="aw-md-copy-btn" data-aw-copy-code="1">复制</button></div><pre><code>${esc(codeLines.join('\n'))}</code></pre></div>`
        );
        continue;
      }

      // Blank line
      if (!line.trim()) {
        i++;
        continue;
      }

      // Headings (assign stable aw-md-h-N id matching backend extractMarkdownOutline)
      const h = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
      if (h) {
        const level = h[1].length;
        headingSeq += 1;
        out.push(`<h${level} id="aw-md-h-${headingSeq}" data-aw-line="${lineNo}">${renderInline(h[2], inlineOpts, lineNo)}</h${level}>`);
        i++;
        continue;
      }

      // Horizontal rule
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
        out.push('<hr/>');
        i++;
        continue;
      }

      // GFM Table
      if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
        const splitCells = (row) =>
          row
            .trim()
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
        const headers = splitCells(line);
        const headerLine = lineNo;
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
          rows.push({ lineNo: i + 1, cells: splitCells(lines[i]) });
          i++;
        }
        const thead = `<thead><tr>${headers.map((c) => `<th>${renderInline(c, inlineOpts, headerLine)}</th>`).join('')}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map((r) => `<tr data-aw-line="${r.lineNo}">${r.cells.map((c) => `<td>${renderInline(c, inlineOpts, r.lineNo)}</td>`).join('')}</tr>`)
          .join('')}</tbody>`;
        out.push(`<div class="aw-md-tablewrap"><table>${thead}${tbody}</table></div>`);
        continue;
      }

      // Blockquote
      if (/^\s*>\s?/.test(line)) {
        const qLines = [];
        const startLine = lineNo;
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          qLines.push({ lineNo: i + 1, text: lines[i].replace(/^\s*>\s?/, '') });
          i++;
        }
        out.push(`<blockquote data-aw-line="${startLine}">${qLines.map((l) => renderInline(l.text, inlineOpts, l.lineNo)).join('<br/>')}</blockquote>`);
        continue;
      }

      // Unordered / Ordered list
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        const isOrdered = /^\s*\d+\./.test(line);
        const tag = isOrdered ? 'ol' : 'ul';
        const items = [];
        while (i < lines.length && /^\s*(?:[-*+]|\d+\.)\s+/.test(lines[i])) {
          const itemLine = i + 1;
          const body = lines[i].replace(/^\s*(?:[-*+]|\d+\.)\s+/, '');
          const taskMatch = /^\[( |x|X)\]\s+(.*)$/.exec(body);
          if (taskMatch) {
            const checked = taskMatch[1].toLowerCase() === 'x';
            items.push(
              `<li data-aw-line="${itemLine}"><span class="aw-task-box" data-checked="${checked ? '1' : '0'}">${checked ? '✓' : ''}</span>${renderInline(taskMatch[2], inlineOpts, itemLine)}</li>`
            );
          } else {
            items.push(`<li data-aw-line="${itemLine}">${renderInline(body, inlineOpts, itemLine)}</li>`);
          }
          i++;
        }
        out.push(`<${tag}>${items.join('')}</${tag}>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      const pStart = lineNo;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^\s*(?:#{1,6}\s+|`{3,}|~{3,}|>\s?|[-*+]\s+|\d+\.\s+|---+|\*\*\*+)/.test(lines[i])
      ) {
        pLines.push({ lineNo: i + 1, text: lines[i] });
        i++;
      }
      out.push(`<p data-aw-line="${pStart}">${pLines.map((l) => renderInline(l.text, inlineOpts, l.lineNo)).join('<br/>')}</p>`);
    }

    return out.join('\n');
  }

  function renderCodeLines(text, highlightStart, highlightEnd) {
    const lines = String(text || '').split(/\r?\n/);
    return `<div class="aw-code-lines">${lines
      .map((l, idx) => {
        const ln = idx + 1;
        const hl = highlightStart && ln >= highlightStart && ln <= (highlightEnd || highlightStart);
        return `<div class="aw-code-row" data-aw-line="${ln}" data-hl="${hl ? '1' : '0'}"><span class="aw-code-ln">${ln}</span><span class="aw-code-txt">${esc(l) || ' '}</span></div>`;
      })
      .join('')}</div>`;
  }

  return { renderMarkdown, renderCodeLines, esc };
});
