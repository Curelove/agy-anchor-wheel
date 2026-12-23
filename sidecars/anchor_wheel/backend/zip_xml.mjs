import fs from 'node:fs';
import zlib from 'node:zlib';

const MAX_DEFAULT_ENTRY_BYTES = 16 * 1024 * 1024;
const MAX_DEFAULT_COMPRESSED_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_DEFAULT_TOTAL_BYTES = 48 * 1024 * 1024;
const MAX_DEFAULT_CD_BYTES = 16 * 1024 * 1024;
const MAX_DEFAULT_FILE_BYTES = 512 * 1024 * 1024;
const MAX_DEFAULT_ENTRIES = 4000;

export function normalizeZipPath(rawName) {
  let s = String(rawName || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = [];
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return '';
    parts.push(seg);
  }
  return parts.join('/');
}

function createZipArchiveReader(source, options = {}) {
  const fileSize = Number(source?.size || 0);
  const readSlice = source?.readSlice;
  const closeSource = typeof source?.close === 'function' ? source.close : () => {};
  const maxEntryBytes = Math.max(64 * 1024, Number(options.maxEntryBytes || MAX_DEFAULT_ENTRY_BYTES));
  const maxCompressedEntryBytes = Math.max(
    maxEntryBytes,
    Number(options.maxCompressedEntryBytes || MAX_DEFAULT_COMPRESSED_ENTRY_BYTES)
  );
  const maxTotalBytes = Math.max(maxEntryBytes, Number(options.maxTotalBytes || MAX_DEFAULT_TOTAL_BYTES));
  const maxCdBytes = Math.max(256 * 1024, Number(options.maxCdBytes || MAX_DEFAULT_CD_BYTES));
  const maxEntries = Math.max(50, Number(options.maxEntries || MAX_DEFAULT_ENTRIES));

  if (fileSize < 22) {
    throw new Error('Invalid ZIP archive: file too small');
  }

  // Locate End of Central Directory (EOCD) signature 0x06054b50 scanning backwards up to 64KB + 22B
  const tailStart = Math.max(0, fileSize - 65557);
  const tailLen = fileSize - tailStart;
  const tailBuf = readSlice(tailStart, tailLen);
  let eocdOffset = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tailBuf[i] === 0x50 && tailBuf[i + 1] === 0x4b && tailBuf[i + 2] === 0x05 && tailBuf[i + 3] === 0x06) {
      const commentLen = tailBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen <= tailLen) {
        eocdOffset = tailStart + i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: EOCD record not found');
  }

  const eocdLocal = eocdOffset - tailStart;
  let cdSize = tailBuf.readUInt32LE(eocdLocal + 12);
  let cdOffset = tailBuf.readUInt32LE(eocdLocal + 16);
  let totalEntriesHint = tailBuf.readUInt16LE(eocdLocal + 10);

  // Basic ZIP64 EOCD locator fallback when 32-bit fields are saturated
  if (
    (cdOffset === 0xffffffff || cdSize === 0xffffffff || totalEntriesHint === 0xffff) &&
    eocdOffset >= 20
  ) {
    const locBuf =
      eocdLocal >= 20 ? tailBuf.subarray(eocdLocal - 20, eocdLocal) : readSlice(eocdOffset - 20, 20);
    if (locBuf.readUInt32LE(0) === 0x07064b50) {
      const z64EocdOff = Number(locBuf.readBigUInt64LE(8));
      if (Number.isSafeInteger(z64EocdOff) && z64EocdOff >= 0 && z64EocdOff + 56 <= fileSize) {
        const z64Buf = readSlice(z64EocdOff, 56);
        if (z64Buf.readUInt32LE(0) === 0x06064b50) {
          totalEntriesHint = Number(z64Buf.readBigUInt64LE(32));
          cdSize = Number(z64Buf.readBigUInt64LE(40));
          cdOffset = Number(z64Buf.readBigUInt64LE(48));
        }
      }
    }
  }

  if (cdOffset < 0 || cdSize < 0 || cdSize > maxCdBytes || cdOffset + cdSize > fileSize) {
    throw new Error('Invalid ZIP archive: corrupt central directory bounds');
  }

  const cdBuf = readSlice(cdOffset, cdSize);
  const entries = [];
  const byName = new Map();
  const byLowerName = new Map();

  let pos = 0;
  const cdEnd = cdBuf.length;
  while (pos + 46 <= cdEnd && entries.length < maxEntries) {
    if (cdBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const flags = cdBuf.readUInt16LE(pos + 8);
    const method = cdBuf.readUInt16LE(pos + 10);
    let compressedSize = cdBuf.readUInt32LE(pos + 20);
    let uncompressedSize = cdBuf.readUInt32LE(pos + 24);
    const nameLen = cdBuf.readUInt16LE(pos + 28);
    const extraLen = cdBuf.readUInt16LE(pos + 30);
    const commentLen = cdBuf.readUInt16LE(pos + 32);
    let localHeaderOffset = cdBuf.readUInt32LE(pos + 42);

    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    const extraEnd = nameEnd + extraLen;
    const nextPos = extraEnd + commentLen;
    if (nextPos > cdEnd) break;

    const nameBuf = cdBuf.subarray(nameStart, nameEnd);
    const rawName = (flags & 0x0800) ? nameBuf.toString('utf8') : decodeZipEntryName(nameBuf);

    // Parse ZIP64 extra field (header ID 0x0001) if needed
    if (
      (uncompressedSize === 0xffffffff || compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) &&
      extraLen >= 4
    ) {
      let ex = nameEnd;
      while (ex + 4 <= extraEnd) {
        const hid = cdBuf.readUInt16LE(ex);
        const hsz = cdBuf.readUInt16LE(ex + 2);
        ex += 4;
        if (hid === 0x0001 && ex + hsz <= extraEnd) {
          let p64 = ex;
          if (uncompressedSize === 0xffffffff && p64 + 8 <= ex + hsz) {
            uncompressedSize = Number(cdBuf.readBigUInt64LE(p64));
            p64 += 8;
          }
          if (compressedSize === 0xffffffff && p64 + 8 <= ex + hsz) {
            compressedSize = Number(cdBuf.readBigUInt64LE(p64));
            p64 += 8;
          }
          if (localHeaderOffset === 0xffffffff && p64 + 8 <= ex + hsz) {
            localHeaderOffset = Number(cdBuf.readBigUInt64LE(p64));
          }
          break;
        }
        ex += hsz;
      }
    }

    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\');
    const normName = normalizeZipPath(rawName);
    if (normName) {
      const rec = {
        name: normName,
        rawName,
        isDirectory,
        method,
        encrypted: Boolean(flags & 0x0001),
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      };
      entries.push(rec);
      if (!isDirectory) {
        byName.set(normName, rec);
        byLowerName.set(normName.toLowerCase(), rec);
      }
    }
    pos = nextPos;
  }

  let totalDecompressed = 0;
  const cache = new Map();

  function lookup(name) {
    const norm = normalizeZipPath(name);
    if (!norm) return null;
    return byName.get(norm) || byLowerName.get(norm.toLowerCase()) || null;
  }

  function getEntryBuffer(name) {
    const rec = lookup(name);
    if (!rec || rec.isDirectory) return null;
    if (cache.has(rec.name)) return cache.get(rec.name);
    if (rec.encrypted) {
      throw new Error(`ZIP entry is password-protected: ${rec.name}`);
    }
    if (rec.uncompressedSize > maxEntryBytes || rec.compressedSize > maxCompressedEntryBytes) {
      throw new Error(`ZIP entry exceeds size cap (${rec.name})`);
    }
    const remainingTotal = maxTotalBytes - totalDecompressed;
    if (remainingTotal <= 0 || rec.uncompressedSize > remainingTotal) {
      throw new Error('ZIP archive exceeds cumulative decompression safety limit');
    }
    const lh = rec.localHeaderOffset;
    if (lh < 0 || lh + 30 > fileSize) {
      throw new Error(`Corrupt ZIP local header: ${rec.name}`);
    }
    const lhBuf = readSlice(lh, 30);
    if (lhBuf.readUInt32LE(0) !== 0x04034b50) {
      throw new Error(`Corrupt ZIP local header: ${rec.name}`);
    }
    const lhNameLen = lhBuf.readUInt16LE(26);
    const lhExtraLen = lhBuf.readUInt16LE(28);
    const dataStart = lh + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + rec.compressedSize;
    if (dataStart < 0 || dataEnd > fileSize) {
      throw new Error(`Corrupt ZIP entry bounds: ${rec.name}`);
    }
    const compressed = rec.compressedSize > 0 ? readSlice(dataStart, rec.compressedSize) : Buffer.alloc(0);
    const entryMaxOut = Math.min(maxEntryBytes, remainingTotal);
    let out;
    if (rec.method === 0) {
      if (compressed.length > entryMaxOut) {
        throw new Error('ZIP archive exceeds cumulative decompression safety limit');
      }
      out = Buffer.from(compressed);
    } else if (rec.method === 8) {
      out = zlib.inflateRawSync(compressed, { maxOutputLength: entryMaxOut });
    } else {
      throw new Error(`Unsupported ZIP compression method ${rec.method} for ${rec.name}`);
    }
    totalDecompressed += out.length;
    if (totalDecompressed > maxTotalBytes) {
      throw new Error('ZIP archive exceeds cumulative decompression safety limit');
    }
    cache.set(rec.name, out);
    return out;
  }

  function getEntryText(name, encoding = 'utf8') {
    const b = getEntryBuffer(name);
    if (!b) return '';
    let txt = b.toString(encoding);
    if (txt.charCodeAt(0) === 0xfeff) txt = txt.slice(1);
    return txt;
  }

  return {
    entries,
    totalEntriesHint,
    truncated: entries.length >= maxEntries && totalEntriesHint > entries.length,
    hasEntry: (name) => Boolean(lookup(name)),
    getEntryMeta: (name) => lookup(name),
    getEntryBuffer,
    getEntryText,
    listEntries: () => entries.map((e) => ({
      name: e.name,
      isDirectory: e.isDirectory,
      compressedSize: e.compressedSize,
      uncompressedSize: e.uncompressedSize,
      encrypted: e.encrypted,
    })),
    close: closeSource,
  };
}

/**
 * Pure zero-dependency ZIP archive reader using Node built-in `zlib.inflateRawSync`.
 * Only reads Central Directory metadata upfront; individual entries are inflated lazily
 * with strict per-entry and cumulative decompression ceilings to guard against zip bombs.
 */
export function readZipArchive(rawBuffer, options = {}) {
  const buf = Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer || '');
  return createZipArchiveReader(
    {
      size: buf.length,
      readSlice: (offset, length) => buf.subarray(offset, offset + length),
      close: () => {},
    },
    options
  );
}

/**
 * Bounded fd-backed lazy ZIP archive reader for large container documents (e.g. PPTX/DOCX with
 * embedded MP4/WAV media > 32MB). Reads only the EOCD, Central Directory, and individual
 * requested entries via positional `fs.readSync` without loading unreferenced media into RAM.
 * Callers must invoke `zip.close()` in a `finally` block.
 */
export function readZipArchiveFromFile(filePath, options = {}) {
  const maxFileBytes = Math.max(64 * 1024, Number(options.maxFileBytes || MAX_DEFAULT_FILE_BYTES));
  const fd = fs.openSync(filePath, 'r');
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    try {
      fs.closeSync(fd);
    } catch {}
  };
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error('Target is not a regular file');
    }
    if (st.size > maxFileBytes) {
      throw new Error(`ZIP archive exceeds container limit (${st.size} > ${maxFileBytes})`);
    }
    const readSlice = (offset, length) => {
      if (closed) throw new Error('ZIP file handle is already closed');
      if (length <= 0) return Buffer.alloc(0);
      if (offset < 0 || offset + length > st.size) {
        throw new Error('ZIP slice out of file bounds');
      }
      const out = Buffer.alloc(length);
      let got = 0;
      while (got < length) {
        const n = fs.readSync(fd, out, got, length - got, offset + got);
        if (n <= 0) throw new Error('Unexpected EOF while reading ZIP archive');
        got += n;
      }
      return out;
    };
    return createZipArchiveReader({ size: st.size, readSlice, close }, options);
  } catch (err) {
    close();
    throw err;
  }
}

function decodeZipEntryName(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gb18030', { fatal: false }).decode(buf);
    } catch {
      return buf.toString('latin1');
    }
  }
}

/**
 * Resolves relative paths inside a ZIP archive (e.g. from `word/document.xml` to `media/image1.png` or `../media/image1.png`).
 */
export function resolveZipRelPath(baseXmlPath, relTarget) {
  const target = String(relTarget || '').trim();
  if (!target) return '';
  if (target.startsWith('/')) return normalizeZipPath(target.slice(1));
  const normBase = normalizeZipPath(baseXmlPath);
  const slash = normBase.lastIndexOf('/');
  const baseDir = slash >= 0 ? normBase.slice(0, slash) : '';
  const combined = baseDir ? `${baseDir}/${target}` : target;
  const parts = [];
  for (const seg of combined.replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return '';
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

const NAMED_XML_ENTITIES = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
  copy: '\u00A9',
  reg: '\u00AE',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201C',
  rdquo: '\u201D',
  bull: '\u2022',
  middot: '\u00B7',
  times: '\u00D7',
  divide: '\u00F7',
});

export function decodeXmlEntities(raw) {
  const s = String(raw ?? '');
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, code) => {
    if (code[0] === '#') {
      const cp = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        try {
          return String.fromCodePoint(cp);
        } catch {
          return m;
        }
      }
      return m;
    }
    return NAMED_XML_ENTITIES[code] ?? m;
  });
}

export function localName(tagName) {
  const s = String(tagName || '');
  const idx = s.indexOf(':');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

const MAX_ATTRS_PER_TAG = 128;
const MAX_TAG_BYTES = 65536;

function parseAttributes(attrStr) {
  const attrs = Object.create(null);
  if (!attrStr || !attrStr.trim()) return attrs;
  const s = String(attrStr);
  const len = Math.min(s.length, MAX_TAG_BYTES);
  let i = 0;
  let count = 0;
  // Single-pass O(N) cursor scanner (immune to quadratic regex backtracking on malformed tags)
  while (i < len && count < MAX_ATTRS_PER_TAG) {
    while (i < len && s.charCodeAt(i) <= 32) i++;
    if (i >= len) break;
    const nameStart = i;
    while (i < len) {
      const c = s.charCodeAt(i);
      const ok =
        (c >= 65 && c <= 90) ||
        (c >= 97 && c <= 122) ||
        (c >= 48 && c <= 57) ||
        c === 95 || // _
        c === 58 || // :
        c === 46 || // .
        c === 45;   // -
      if (!ok) break;
      i++;
    }
    if (i === nameStart) {
      i++;
      continue;
    }
    const key = s.slice(nameStart, i);
    while (i < len && s.charCodeAt(i) <= 32) i++;
    if (i >= len || s[i] !== '=') continue;
    i++; // consume '='
    while (i < len && s.charCodeAt(i) <= 32) i++;
    if (i >= len) break;
    const q = s[i];
    if (q !== '"' && q !== "'") continue;
    i++; // consume opening quote
    const valStart = i;
    const valEnd = s.indexOf(q, valStart);
    if (valEnd === -1 || valEnd > len) break;
    const val = decodeXmlEntities(s.slice(valStart, valEnd));
    i = valEnd + 1;
    attrs[key] = val;
    const colon = key.indexOf(':');
    if (colon >= 0) {
      const local = key.slice(colon + 1);
      if (attrs[local] === undefined) attrs[local] = val;
    }
    count++;
  }
  return attrs;
}

const MAX_XML_DEPTH = 256;
const MAX_XML_NODES = 120000;

/**
 * Fast, forgiving, zero-dependency XML tree parser designed for OOXML, ODF, and XHTML.
 * Returns a root document node: `{ tag: '#root', local: '#root', attrs: {}, children: [...] }`.
 */
export function parseXml(xmlInput, { maxDepth = MAX_XML_DEPTH, maxNodes = MAX_XML_NODES } = {}) {
  const src = String(xmlInput || '');
  const safeMaxDepth = Math.max(8, Math.min(1024, Number(maxDepth) || MAX_XML_DEPTH));
  const safeMaxNodes = Math.max(100, Math.min(500000, Number(maxNodes) || MAX_XML_NODES));
  const root = { tag: '#root', local: '#root', attrs: Object.create(null), children: [] };
  const stack = [root];
  const len = src.length;
  let i = 0;
  let nodeCount = 0;
  let overflowDepth = 0;

  while (i < len) {
    if (nodeCount >= safeMaxNodes) break;
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      if (i < len && overflowDepth === 0) {
        const txt = decodeXmlEntities(src.slice(i));
        if (txt) {
          stack[stack.length - 1].children.push({ text: txt });
          nodeCount++;
        }
      }
      break;
    }

    if (lt > i && overflowDepth === 0) {
      const txt = decodeXmlEntities(src.slice(i, lt));
      if (txt) {
        stack[stack.length - 1].children.push({ text: txt });
        nodeCount++;
      }
    }

    // Comments <!-- ... -->
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }

    // CDATA <![CDATA[ ... ]]>
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      const cdata = end === -1 ? src.slice(lt + 9) : src.slice(lt + 9, end);
      if (cdata && overflowDepth === 0) {
        stack[stack.length - 1].children.push({ text: cdata });
        nodeCount++;
      }
      i = end === -1 ? len : end + 3;
      continue;
    }

    // Processing instruction <? ... ?>
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    // DOCTYPE or other declaration <! ... >
    if (src.startsWith('<!', lt)) {
      let depth = 1;
      let j = lt + 2;
      let quote = '';
      while (j < len && depth > 0) {
        const ch = src[j];
        if (quote) {
          if (ch === quote) quote = '';
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '<') {
          depth++;
        } else if (ch === '>') {
          depth--;
        }
        j++;
      }
      i = j;
      continue;
    }

    // Scan to matching '>' outside quotes
    let gt = -1;
    let quote = '';
    for (let j = lt + 1; j < len; j++) {
      const ch = src[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        gt = j;
        break;
      }
    }
    if (gt === -1) break;

    const rawTag = src.slice(lt + 1, gt);
    i = gt + 1;

    if (!rawTag) continue;

    // Closing tag </...>
    if (rawTag[0] === '/') {
      if (overflowDepth > 0) {
        overflowDepth--;
        continue;
      }
      const closeName = rawTag.slice(1).trim();
      const closeLocal = localName(closeName);
      // Unwind stack defensively if mismatched
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closeName || stack[k].local === closeLocal) {
          stack.length = k;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag.trim();
    if (!body) continue;

    if (overflowDepth > 0) {
      if (!selfClosing) overflowDepth++;
      continue;
    }

    if (stack.length > safeMaxDepth) {
      if (!selfClosing) overflowDepth = 1;
      continue;
    }

    let nameEnd = 0;
    while (nameEnd < body.length && !/\s/.test(body[nameEnd])) nameEnd++;
    const tag = body.slice(0, nameEnd);
    const attrStr = body.slice(nameEnd);
    const node = {
      tag,
      local: localName(tag),
      attrs: parseAttributes(attrStr),
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    nodeCount++;
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

/**
 * Recursively resolves `<mc:AlternateContent>` nodes in-place by keeping `<mc:Choice>`
 * (when non-empty) and discarding duplicate `<mc:Fallback>` branches so shapes, images,
 * and Word/PPT textboxes are never rendered twice.
 */
export function pruneAlternateContent(node, depth = 0) {
  if (!node || !Array.isArray(node.children) || !node.children.length || depth > MAX_XML_DEPTH) return node;
  const next = [];
  for (const ch of node.children) {
    if (!ch || ch.text !== undefined) {
      next.push(ch);
      continue;
    }
    if (ch.local === 'AlternateContent') {
      const choice = findChild(ch, 'Choice');
      const fallback = findChild(ch, 'Fallback');
      const picked = choice && Array.isArray(choice.children) && choice.children.length ? choice : fallback;
      if (picked && Array.isArray(picked.children)) {
        pruneAlternateContent(picked, depth + 1);
        for (const sub of picked.children) next.push(sub);
      }
      continue;
    }
    pruneAlternateContent(ch, depth + 1);
    next.push(ch);
  }
  node.children = next;
  return node;
}

export function getAttr(node, name) {
  if (!node || !node.attrs) return '';
  if (node.attrs[name] !== undefined) return node.attrs[name];
  const loc = localName(name);
  return node.attrs[loc] !== undefined ? node.attrs[loc] : '';
}

export function findChild(node, targetLocal) {
  if (!node || !Array.isArray(node.children)) return null;
  for (const ch of node.children) {
    if (ch && ch.local === targetLocal) return ch;
  }
  return null;
}

export function findChildren(node, targetLocal) {
  if (!node || !Array.isArray(node.children)) return [];
  const out = [];
  for (const ch of node.children) {
    if (ch && ch.local === targetLocal) out.push(ch);
  }
  return out;
}

export function findAll(node, targetLocal, out = [], depth = 0) {
  if (!node || !Array.isArray(node.children) || depth > MAX_XML_DEPTH) return out;
  for (const ch of node.children) {
    if (!ch || ch.text !== undefined) continue;
    if (ch.local === targetLocal) out.push(ch);
    if (ch.children?.length) findAll(ch, targetLocal, out, depth + 1);
  }
  return out;
}

export function collectText(node, depth = 0) {
  if (!node || depth > MAX_XML_DEPTH) return '';
  if (node.text !== undefined) return node.text;
  if (!Array.isArray(node.children)) return '';
  let out = '';
  for (const ch of node.children) {
    out += collectText(ch, depth + 1);
  }
  return out;
}

export function parseRelsXml(xmlStr) {
  const map = new Map();
  if (!xmlStr) return map;
  const root = parseXml(xmlStr);
  for (const rel of findAll(root, 'Relationship')) {
    const id = getAttr(rel, 'Id');
    const target = getAttr(rel, 'Target');
    const type = getAttr(rel, 'Type');
    const targetMode = getAttr(rel, 'TargetMode');
    if (id && target) {
      map.set(id, { id, target, type, external: /^external$/i.test(targetMode) });
    }
  }
  return map;
}
