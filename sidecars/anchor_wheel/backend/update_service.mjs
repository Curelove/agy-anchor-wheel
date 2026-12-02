import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { atomicWriteFileSync } from './atomic_fs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_UPDATE_RESP_BYTES = 2 * 1024 * 1024;
const MAX_UPDATE_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 64 * 1024 * 1024;
const MAX_EXTRACTED_ENTRIES = 4096;

export const TRUSTED_RELEASE_HOSTS = Object.freeze([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
const TRUSTED_RELEASE_HOST_SET = new Set(TRUSTED_RELEASE_HOSTS);
const SELF_UPDATE_DEPLOY_ENTRIES = Object.freeze([
  'plugin.json',
  'agy-market.json',
  'package.json',
  'README.md',
  'LICENSE',
  'assets',
  'skills',
  'sidecars',
]);
const SELF_UPDATE_REQUIRED_FILES = Object.freeze([
  'plugin.json',
  'package.json',
  path.join('sidecars', 'anchor_wheel', 'main.mjs'),
]);
const SELF_UPDATE_PRESERVE_NAMES = new Set(['data', 'node_modules', '.git', 'backups']);

export function isTrustedReleaseAssetUrl(rawUrl, expectedOwnerRepo = '') {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 4096) return false;
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  const host = u.hostname.toLowerCase();
  if (!TRUSTED_RELEASE_HOST_SET.has(host)) return false;
  if (expectedOwnerRepo && host === 'github.com') {
    const cleanRepo = String(expectedOwnerRepo).trim().replace(/^\/+|\/+$/g, '').toLowerCase();
    if (cleanRepo && !u.pathname.toLowerCase().startsWith(`/${cleanRepo}/releases/`)) {
      return false;
    }
  }
  return true;
}

export function parseSha256Text(text, expectedFileName = '') {
  const src = String(text || '').trim();
  if (!src) return '';
  const targetBase = expectedFileName ? path.posix.basename(String(expectedFileName).replace(/\\/g, '/')) : '';
  let firstHex = '';
  for (const rawLine of src.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const bare = /^([0-9a-fA-F]{64})$/.exec(line);
    if (bare) {
      if (!firstHex) firstHex = bare[1].toLowerCase();
      if (!targetBase) return bare[1].toLowerCase();
      continue;
    }
    const pair = /^([0-9a-fA-F]{64})\s+[* ]?(.+)$/.exec(line);
    if (!pair) continue;
    const hex = pair[1].toLowerCase();
    if (!firstHex) firstHex = hex;
    const filePart = pair[2].trim().replace(/^\.[\\/]/, '');
    const base = filePart.split(/[\\/]/).filter(Boolean).pop() || '';
    if (!targetBase || base === targetBase) {
      return hex;
    }
  }
  return targetBase ? '' : firstHex;
}

function parseTarOctalOrBase256(buf, start, len) {
  if ((buf[start] & 0x80) !== 0) {
    let val = 0;
    for (let i = start + 1; i < start + len; i++) {
      val = val * 256 + buf[i];
    }
    return val;
  }
  const str = buf.subarray(start, start + len).toString('ascii').replace(/\0.*$/, '').trim();
  if (!str) return 0;
  if (!/^[0-7]+$/.test(str)) {
    throw new Error(`Invalid tar octal size: ${str}`);
  }
  return parseInt(str, 8);
}

function readTarString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const nul = slice.indexOf(0);
  return (nul === -1 ? slice : slice.subarray(0, nul)).toString('utf8');
}

function parsePaxHeader(paxBuf) {
  const attrs = Object.create(null);
  let pos = 0;
  while (pos < paxBuf.length) {
    const sp = paxBuf.indexOf(0x20, pos);
    if (sp === -1) break;
    const recLen = parseInt(paxBuf.subarray(pos, sp).toString('ascii'), 10);
    if (!Number.isFinite(recLen) || recLen <= 0 || pos + recLen > paxBuf.length) break;
    const rec = paxBuf.subarray(sp + 1, pos + recLen).toString('utf8').replace(/\n$/, '');
    const eq = rec.indexOf('=');
    if (eq > 0) {
      const k = rec.slice(0, eq);
      const v = rec.slice(eq + 1);
      if (k === 'path' || k === 'size') attrs[k] = v;
    }
    pos += recLen;
  }
  return attrs;
}

function sanitizeArchiveRelativePath(rawName, stripTopDir = '') {
  let norm = String(rawName || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (!norm || norm === '.') return '';
  if (norm.includes('\0') || norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) {
    throw new Error(`Unsafe archive path: ${rawName}`);
  }
  const parts = norm.split('/').filter((s) => s.length > 0 && s !== '.');
  for (const seg of parts) {
    if (seg === '..') {
      throw new Error(`Path traversal in archive entry: ${rawName}`);
    }
  }
  if (stripTopDir && parts.length > 0 && parts[0] === stripTopDir) {
    parts.shift();
  }
  return parts.join('/');
}

/**
 * Pure-Node zero-shell `.tar.gz` extractor:
 * Rejects symlinks, hardlinks, devices, path traversal, and decompression bombs.
 */
export function extractTarGzSafe(
  gzBuffer,
  outDir,
  {
    stripTopDir = '',
    maxExtractedBytes = MAX_EXTRACTED_BYTES,
    maxEntries = MAX_EXTRACTED_ENTRIES,
  } = {}
) {
  if (!Buffer.isBuffer(gzBuffer) || gzBuffer.length === 0) {
    throw new Error('Empty archive buffer');
  }
  const tarBuf = zlib.gunzipSync(gzBuffer, { maxOutputLength: maxExtractedBytes + 4 * 1024 * 1024 });
  fs.mkdirSync(outDir, { recursive: true });
  const resolvedOut = path.resolve(outDir);

  let pos = 0;
  let entryCount = 0;
  let totalBytes = 0;
  let nextLongName = '';
  let nextPax = null;
  let inferredStrip = stripTopDir;
  const extractedFiles = [];

  while (pos + 512 <= tarBuf.length) {
    const hdr = tarBuf.subarray(pos, pos + 512);
    // Two zero blocks mark EOF
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (hdr[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readTarString(hdr, 0, 100);
    const mode = parseTarOctalOrBase256(hdr, 100, 8);
    let size = parseTarOctalOrBase256(hdr, 124, 12);
    const typeFlag = String.fromCharCode(hdr[156] || 0);
    const prefix = readTarString(hdr, 345, 155);
    let fullName = nextLongName || (prefix ? `${prefix}/${rawName}` : rawName);
    if (nextPax?.path) fullName = nextPax.path;
    if (nextPax?.size && /^\d+$/.test(nextPax.size)) size = Number(nextPax.size);

    pos += 512;
    if (size < 0 || pos + size > tarBuf.length) {
      throw new Error(`Truncated tar entry: ${fullName}`);
    }
    const content = tarBuf.subarray(pos, pos + size);
    const padded = Math.ceil(size / 512) * 512;
    pos += padded;

    if (typeFlag === 'L') {
      nextLongName = content.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (typeFlag === 'x') {
      nextPax = parsePaxHeader(content);
      continue;
    }
    if (typeFlag === 'g') {
      continue;
    }

    nextLongName = '';
    nextPax = null;

    if (typeFlag === '2' || typeFlag === '1' || typeFlag === '3' || typeFlag === '4' || typeFlag === '6') {
      throw new Error(`Refusing unsafe tar entry type "${typeFlag}": ${fullName}`);
    }
    if (typeFlag !== '0' && typeFlag !== '\0' && typeFlag !== '5') {
      // Ignore benign vendor metadata blocks (e.g. macOS PAX 'X' / 'V')
      continue;
    }

    entryCount += 1;
    if (entryCount > maxEntries) {
      throw new Error(`Archive exceeds maximum entry limit (${maxEntries})`);
    }

    if (!inferredStrip && fullName) {
      const firstSeg = String(fullName).replace(/\\/g, '/').replace(/^\.\//, '').split('/').filter(Boolean)[0] || '';
      if (firstSeg === 'agy-anchor-wheel') inferredStrip = firstSeg;
    }

    const rel = sanitizeArchiveRelativePath(fullName, inferredStrip);
    if (!rel) continue;

    const targetPath = path.resolve(resolvedOut, rel);
    if (targetPath !== resolvedOut && !targetPath.startsWith(resolvedOut + path.sep)) {
      throw new Error(`Extracted path escapes staging dir: ${rel}`);
    }

    if (typeFlag === '5') {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    totalBytes += size;
    if (totalBytes > maxExtractedBytes) {
      throw new Error(`Archive exceeds extracted size ceiling (${maxExtractedBytes} bytes)`);
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content);
    if (process.platform !== 'win32' && mode) {
      try { fs.chmodSync(targetPath, mode & 0o755); } catch {}
    }
    extractedFiles.push(rel);
  }

  return { extractedFiles, totalBytes, entryCount };
}

export function parseGithubRepo(repoUrl) {
  const raw = String(repoUrl || '').trim();
  if (!raw) return null;
  const httpsMatch = /github\.com\/([^/\s]+)\/([^/\s#?]+)/i.exec(raw);
  if (httpsMatch) {
    return { owner: httpsMatch[1], repo: httpsMatch[2].replace(/\.git$/i, '') };
  }
  const sshMatch = /github\.com:([^/\s]+)\/([^/\s#?]+)/i.exec(raw);
  if (sshMatch) {
    return { owner: sshMatch[1], repo: sshMatch[2].replace(/\.git$/i, '') };
  }
  return null;
}

function parseSemverParts(v) {
  const clean = String(v || '').trim().replace(/^v/i, '');
  const [coreRaw, preRaw = ''] = clean.split('-', 2);
  const nums = coreRaw.split('.').map((n) => {
    const x = parseInt(n, 10);
    return Number.isFinite(x) ? x : 0;
  });
  return {
    major: nums[0] || 0,
    minor: nums[1] || 0,
    patch: nums[2] || 0,
    pre: preRaw.trim(),
  };
}

export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] > pb[key]) return 1;
    if (pa[key] < pb[key]) return -1;
  }
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre > pb.pre ? 1 : -1;
}

export function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    })
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

export function extractTargetAgyFromNotes(body) {
  const text = String(body || '');
  if (!text) return '';
  const tagMatch = /<!--\s*aw-compat:\s*agy=([^\s>]+)\s*-->/i.exec(text);
  if (tagMatch?.[1]) return decodeHtmlEntities(tagMatch[1].trim());
  const plain = decodeHtmlEntities(text.replace(/<[^>]+>/g, ' '));
  const zhMatch = /(?:适配|适用|兼容)\s*(?:Antigravity|AGY)\s*[：:]\s*([^\r\n]+)/i.exec(plain);
  if (zhMatch?.[1]) {
    let picked = decodeHtmlEntities(zhMatch[1]).replace(/^[`*\s]+|[`*\s]+$/g, '');
    // Trim verbose parenthetical suffixes when a clean version/range precedes them
    const concise = /^([A-Za-z0-9.+_-]+(?:\s*[~～-]\s*[A-Za-z0-9.+_-]+)?)\s*[（(].+$/.exec(picked);
    if (concise?.[1]) picked = concise[1].trim();
    return picked.slice(0, 48);
  }
  return '';
}

function normalizeProxyString(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (s.includes('=')) {
    const parts = s.split(';').map((x) => x.trim());
    const httpsPart = parts.find((x) => /^https=/i.test(x));
    const httpPart = parts.find((x) => /^http=/i.test(x));
    const picked = httpsPart || httpPart || parts[0];
    s = picked.replace(/^[a-z]+=/i, '').trim();
  }
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  try {
    const u = new URL(s);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname) return '';
    return u.toString();
  } catch {
    return '';
  }
}

export function shouldBypassProxy(
  targetUrl,
  noProxyRaw = process.env.NO_PROXY || process.env.no_proxy || ''
) {
  const list = String(noProxyRaw || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!list.length) return false;
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }
  const host = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const port = target.port || (target.protocol === 'https:' ? '443' : '80');
  for (const rawRule of list) {
    if (rawRule === '*') return true;
    let ruleHost = rawRule;
    let rulePort = '';
    const bracketMatch = /^\[([^\]]+)\](?::(\d+))?$/.exec(rawRule);
    if (bracketMatch) {
      ruleHost = bracketMatch[1];
      rulePort = bracketMatch[2] || '';
    } else {
      const colonIdx = rawRule.lastIndexOf(':');
      if (colonIdx > 0 && /^\d+$/.test(rawRule.slice(colonIdx + 1))) {
        ruleHost = rawRule.slice(0, colonIdx);
        rulePort = rawRule.slice(colonIdx + 1);
      }
    }
    if (rulePort && rulePort !== port) continue;
    const bare = ruleHost.startsWith('.') ? ruleHost.slice(1) : ruleHost;
    if (!bare) continue;
    if (host === bare || host.endsWith(`.${bare}`)) return true;
  }
  return false;
}

export function detectSystemProxyUrl() {
  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy ||
    '';
  const normalizedEnv = normalizeProxyString(envProxy);
  if (normalizedEnv) return normalizedEnv;

  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg.exe',
        ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
        { encoding: 'utf8', timeout: 1500, windowsHide: true }
      );
      const enableMatch = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(out);
      const enabled = enableMatch ? parseInt(enableMatch[1], 16) === 1 : false;
      if (!enabled) return '';
      const srvMatch = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
      return normalizeProxyString(srvMatch?.[1] || '');
    } catch {
      return '';
    }
  }
  return '';
}

function requestViaHttpConnect(
  targetUrl,
  proxyUrl,
  { timeoutMs = 7000, headers = {}, maxBytes = MAX_UPDATE_RESP_BYTES, asBuffer = false, onProgress = null } = {}
) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl);
    const proxy = new URL(proxyUrl);
    const port = Number(target.port) || 443;
    const hostPort = `${target.hostname}:${port}`;

    let settled = false;
    let connectReq = null;
    let tlsSock = null;
    let httpsReq = null;

    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { connectReq?.destroy?.(); } catch {}
      try { httpsReq?.destroy?.(); } catch {}
      try { tlsSock?.destroy?.(); } catch {}
      reject(err);
    };

    const timer = setTimeout(() => {
      finishErr(new Error(`HTTPS request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const proxyTransport = proxy.protocol === 'https:' ? https : http;
    const proxyPort = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80);
    const connectHeaders = { Host: hostPort };
    if (proxy.username || proxy.password) {
      const auth = Buffer.from(
        `${decodeURIComponent(proxy.username || '')}:${decodeURIComponent(proxy.password || '')}`,
        'utf8'
      ).toString('base64');
      connectHeaders['Proxy-Authorization'] = `Basic ${auth}`;
    }

    connectReq = proxyTransport.request({
      host: proxy.hostname,
      port: proxyPort,
      method: 'CONNECT',
      path: hostPort,
      headers: connectHeaders,
    });

    connectReq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        try { socket.destroy(); } catch {}
        finishErr(new Error(`Proxy CONNECT failed (${res.statusCode})`));
        return;
      }

      tlsSock = tls.connect({
        socket,
        servername: target.hostname,
      });

      tlsSock.once('error', finishErr);

      httpsReq = https.request(
        {
          hostname: target.hostname,
          port,
          path: `${target.pathname}${target.search}`,
          method: 'GET',
          headers: {
            Host: target.hostname,
            'User-Agent': 'agy-anchor-wheel-updater',
            Accept: 'application/vnd.github+json',
            ...headers,
          },
          createConnection: () => tlsSock,
          agent: null,
        },
        (httpsRes) => {
          const declaredLen = Number(httpsRes.headers?.['content-length'] || 0);
          if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
            finishErr(new Error('HTTPS response exceeded size limit'));
            return;
          }
          const chunks = [];
          let totalBytes = 0;
          httpsRes.on('error', finishErr);
          httpsRes.on('data', (c) => {
            totalBytes += c.length;
            if (totalBytes > maxBytes) {
              finishErr(new Error('HTTPS response exceeded size limit'));
              return;
            }
            chunks.push(c);
            if (typeof onProgress === 'function' && httpsRes.statusCode >= 200 && httpsRes.statusCode < 300) {
              const pct = declaredLen > 0 ? Math.min(100, Math.round((totalBytes / declaredLen) * 100)) : 0;
              try { onProgress({ bytesDownloaded: totalBytes, totalBytes: declaredLen, percent: pct }); } catch {}
            }
          });
          httpsRes.on('end', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try { tlsSock?.destroy?.(); } catch {}
            const rawBuf = Buffer.concat(chunks, totalBytes);
            resolve({
              statusCode: httpsRes.statusCode || 0,
              headers: httpsRes.headers || {},
              body: asBuffer ? rawBuf : rawBuf.toString('utf8'),
            });
          });
        }
      );

      httpsReq.on('error', finishErr);
      httpsReq.end();
    });

    connectReq.on('error', finishErr);
    connectReq.end();
  });
}

function requestDirectHttps(
  targetUrl,
  { timeoutMs = 7000, headers = {}, maxBytes = MAX_UPDATE_RESP_BYTES, asBuffer = false, onProgress = null } = {}
) {
  return new Promise((resolve, reject) => {
    const target = new URL(targetUrl);
    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { req.destroy(); } catch {}
      reject(err);
    };
    const req = https.request(
      {
        hostname: target.hostname,
        port: Number(target.port) || 443,
        path: `${target.pathname}${target.search}`,
        method: 'GET',
        headers: {
          'User-Agent': 'agy-anchor-wheel-updater',
          Accept: 'application/vnd.github+json',
          ...headers,
        },
      },
      (res) => {
        const declaredLen = Number(res.headers?.['content-length'] || 0);
        if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
          finishErr(new Error('HTTPS response exceeded size limit'));
          return;
        }
        const chunks = [];
        let totalBytes = 0;
        res.on('error', finishErr);
        res.on('data', (c) => {
          totalBytes += c.length;
          if (totalBytes > maxBytes) {
            finishErr(new Error('HTTPS response exceeded size limit'));
            return;
          }
          chunks.push(c);
          if (typeof onProgress === 'function' && res.statusCode >= 200 && res.statusCode < 300) {
            const pct = declaredLen > 0 ? Math.min(100, Math.round((totalBytes / declaredLen) * 100)) : 0;
            try { onProgress({ bytesDownloaded: totalBytes, totalBytes: declaredLen, percent: pct }); } catch {}
          }
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const rawBuf = Buffer.concat(chunks, totalBytes);
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers || {},
            body: asBuffer ? rawBuf : rawBuf.toString('utf8'),
          });
        });
      }
    );

    const timer = setTimeout(() => {
      finishErr(new Error(`HTTPS request timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    req.on('error', finishErr);
    req.end();
  });
}

export async function httpsGetBuffer(
  url,
  {
    proxyUrl = '',
    noProxy = undefined,
    timeoutMs = 60000,
    headers = {},
    maxRedirects = 5,
    maxBytes = MAX_UPDATE_ARCHIVE_BYTES,
    trustedHostsOnly = true,
    expectedOwnerRepo = '',
    onProgress = null,
  } = {}
) {
  let curUrl = String(url || '').trim();
  if (trustedHostsOnly && !isTrustedReleaseAssetUrl(curUrl, expectedOwnerRepo)) {
    throw new Error(`Untrusted release asset URL: ${curUrl}`);
  }
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let resp;
    const bypass = shouldBypassProxy(curUrl, noProxy);
    const reqOpts = { timeoutMs, headers, maxBytes, asBuffer: true, onProgress };
    if (proxyUrl && !bypass) {
      const proxyTimeout = timeoutMs;
      const directTimeout = Math.min(timeoutMs, 20000);
      try {
        resp = await requestViaHttpConnect(curUrl, proxyUrl, { ...reqOpts, timeoutMs: proxyTimeout });
      } catch (proxyErr) {
        try {
          resp = await requestDirectHttps(curUrl, { ...reqOpts, timeoutMs: directTimeout });
        } catch {
          throw proxyErr;
        }
      }
    } else {
      resp = await requestDirectHttps(curUrl, reqOpts);
    }

    if ([301, 302, 303, 307, 308].includes(resp.statusCode) && resp.headers?.location) {
      const nextParsed = new URL(resp.headers.location, curUrl);
      if (nextParsed.protocol !== 'https:') {
        throw new Error(`Unsafe redirect protocol: ${nextParsed.protocol}`);
      }
      const nextUrl = nextParsed.toString();
      if (trustedHostsOnly && !isTrustedReleaseAssetUrl(nextUrl)) {
        throw new Error(`Untrusted redirect host: ${nextParsed.hostname}`);
      }
      curUrl = nextUrl;
      continue;
    }

    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      const err = new Error(`HTTP ${resp.statusCode}`);
      err.statusCode = resp.statusCode;
      throw err;
    }

    return Buffer.isBuffer(resp.body) ? resp.body : Buffer.from(resp.body || '');
  }
  throw new Error('Too many redirects');
}

export async function httpsGetText(
  url,
  { proxyUrl = '', noProxy = undefined, timeoutMs = 7000, headers = {}, maxRedirects = 3 } = {}
) {
  let curUrl = url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let resp;
    const bypass = shouldBypassProxy(curUrl, noProxy);
    if (proxyUrl && !bypass) {
      const proxyTimeout = Math.min(timeoutMs, 4500);
      const directTimeout = Math.min(timeoutMs, 3500);
      try {
        resp = await requestViaHttpConnect(curUrl, proxyUrl, { timeoutMs: proxyTimeout, headers });
      } catch (proxyErr) {
        try {
          resp = await requestDirectHttps(curUrl, { timeoutMs: directTimeout, headers });
        } catch {
          throw proxyErr;
        }
      }
    } else {
      resp = await requestDirectHttps(curUrl, { timeoutMs, headers });
    }

    if ([301, 302, 307, 308].includes(resp.statusCode) && resp.headers?.location) {
      const nextParsed = new URL(resp.headers.location, curUrl);
      if (nextParsed.protocol !== 'https:') {
        throw new Error(`Unsafe redirect protocol: ${nextParsed.protocol}`);
      }
      curUrl = nextParsed.toString();
      continue;
    }

    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      const err = new Error(`HTTP ${resp.statusCode}`);
      err.statusCode = resp.statusCode;
      err.responseBody = resp.body;
      throw err;
    }

    return resp.body || '';
  }
  throw new Error('Too many redirects');
}

export async function httpsGetJson(url, opts = {}) {
  const text = await httpsGetText(url, opts);
  return JSON.parse(text || 'null');
}

function decodeXmlEntities(str) {
  return decodeHtmlEntities(str);
}

export function computeUpdateNotificationState(result, ignoredVersion = '') {
  const cleanIgnored = String(ignoredVersion || '').trim().replace(/^v/i, '');
  if (!result || !result.ok || !result.latestVersion) {
    return {
      ignoredVersion: cleanIgnored,
      isIgnored: false,
      shouldNotify: false,
    };
  }
  const updateAvailable = Boolean(result.updateAvailable);
  const isIgnored = Boolean(
    updateAvailable &&
    cleanIgnored &&
    compareSemver(result.latestVersion, cleanIgnored) <= 0
  );
  return {
    ignoredVersion: cleanIgnored,
    isIgnored,
    shouldNotify: Boolean(updateAvailable && !isIgnored),
  };
}

function parseSingleAtomEntry(entryXml, fallbackRepoUrl) {
  const linkMatch = /<link\b[^>]*href=["']([^"']+)["'][^>]*>/i.exec(entryXml);
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(entryXml);
  const updatedMatch = /<updated\b[^>]*>([\s\S]*?)<\/updated>/i.exec(entryXml);
  const contentMatch = /<content\b[^>]*>([\s\S]*?)<\/content>/i.exec(entryXml);
  const idMatch = /<id\b[^>]*>([\s\S]*?)<\/id>/i.exec(entryXml);

  const rawHref = linkMatch?.[1] ? decodeXmlEntities(linkMatch[1].trim()) : '';
  let releaseUrl = `${fallbackRepoUrl}/releases`;
  if (rawHref) {
    try {
      releaseUrl = new URL(rawHref, fallbackRepoUrl).toString();
    } catch {}
  }

  let tagName = '';
  const tagFromUrl = /\/releases\/tag\/([^/?#]+)/i.exec(releaseUrl);
  if (tagFromUrl?.[1]) {
    try { tagName = decodeURIComponent(tagFromUrl[1].trim()); } catch { tagName = tagFromUrl[1].trim(); }
  }
  if (!tagName && idMatch?.[1]) {
    const idSegs = idMatch[1].trim().split('/');
    tagName = idSegs[idSegs.length - 1] || '';
  }
  if (!tagName) return null;

  // Title may be double-encoded inside XML Atom feeds; decode cleanly
  const title = decodeHtmlEntities(
    decodeXmlEntities((titleMatch?.[1] || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
  ).trim();
  const updated = (updatedMatch?.[1] || '').trim();
  // Pass 1: unwrap Atom XML layer -> raw HTML
  const rawHtml = decodeXmlEntities((contentMatch?.[1] || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  const targetAntigravity = extractTargetAgyFromNotes(rawHtml);
  // Pass 2: strip HTML tags and decode HTML-layer entities (fixes double-encoded &gt; / &amp; / &quot;)
  const plainBody = decodeHtmlEntities(
    rawHtml
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<\/(?:p|li|h[1-6]|div|tr|blockquote)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 900);

  return {
    tag_name: tagName,
    name: title || tagName,
    html_url: releaseUrl,
    published_at: updated,
    body: plainBody,
    targetAntigravity,
    assets: [],
    _source: 'github_atom',
  };
}

export function parseReleasesAtom(xml, fallbackRepoUrl = 'https://github.com/Curelove/agy-anchor-wheel') {
  const src = String(xml || '');
  const entryRe = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  const parsed = [];
  let m;
  while ((m = entryRe.exec(src)) !== null && parsed.length < 20) {
    const item = parseSingleAtomEntry(m[1], fallbackRepoUrl);
    if (item && item.tag_name) parsed.push(item);
  }
  if (!parsed.length) return null;
  if (parsed.length === 1) return parsed[0];

  const isSemverTag = (tag) => /^v?\d+\.\d+\.\d+/i.test(String(tag || '').trim());
  const semverItems = parsed.filter((item) => isSemverTag(item.tag_name));
  if (!semverItems.length) return parsed[0];

  const stableItems = semverItems.filter((item) => !parseSemverParts(item.tag_name).pre);
  const pool = stableItems.length ? stableItems : semverItems;
  pool.sort((a, b) => compareSemver(b.tag_name, a.tag_name));
  return pool[0];
}

function parseUninstallBlocks(regOutput) {
  const blocks = String(regOutput || '').split(/\r?\n\r?\n+/);
  const found = [];
  for (const blk of blocks) {
    const keyMatch = /^(HKEY_[^\r\n]+)/im.exec(blk.trim());
    const nameMatch = /DisplayName\s+REG_SZ\s+([^\r\n]+)/i.exec(blk);
    const verMatch = /DisplayVersion\s+REG_SZ\s+([^\r\n]+)/i.exec(blk);
    if (!nameMatch) continue;
    const keyPath = keyMatch ? keyMatch[1].trim() : '';
    const displayName = nameMatch[1].trim();
    let displayVersion = verMatch ? verMatch[1].trim() : '';
    if (!displayVersion && keyPath) {
      try {
        const verOut = execFileSync('reg.exe', ['query', keyPath, '/v', 'DisplayVersion'], {
          encoding: 'utf8',
          timeout: 1200,
          windowsHide: true,
        });
        const m = /DisplayVersion\s+REG_SZ\s+([^\r\n]+)/i.exec(verOut);
        if (m?.[1]) displayVersion = m[1].trim();
      } catch {}
    }
    if (!displayVersion) {
      const mVer = /\b(\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.]+)?)\b/.exec(displayName);
      if (mVer?.[1]) displayVersion = mVer[1];
    }
    if (/^Antigravity(?:\s|$)/i.test(displayName) && displayVersion) {
      found.push({ displayName, displayVersion });
    }
  }
  return found;
}

export function evaluateCompatibility(installedVersion, compatibility = {}) {
  const testedVersions = Array.isArray(compatibility?.testedAntigravityVersions)
    ? compatibility.testedAntigravityVersions.map((v) => String(v))
    : [];
  const testedRange = String(compatibility?.testedRange || testedVersions.join(', ') || '');
  const notice = String(compatibility?.nativeEnhancerNotice || '');

  if (!installedVersion) {
    return {
      installedVersion: '',
      testedVersions,
      testedRange,
      compatLevel: 'unknown',
      nativeEnhancerNotice: notice,
    };
  }

  const inst = parseSemverParts(installedVersion);
  const exactOrMinor = testedVersions.some((tv) => {
    const tp = parseSemverParts(tv);
    return inst.major === tp.major && inst.minor === tp.minor;
  });
  if (exactOrMinor) {
    return {
      installedVersion,
      testedVersions,
      testedRange,
      compatLevel: 'verified',
      nativeEnhancerNotice: notice,
    };
  }

  const sameMajor = testedVersions.some((tv) => parseSemverParts(tv).major === inst.major);
  return {
    installedVersion,
    testedVersions,
    testedRange,
    compatLevel: sameMajor ? 'same_major' : 'untested',
    nativeEnhancerNotice: notice,
  };
}

export function detectInstalledAntigravityVersion(compatibility = {}) {
  let installedVersion = '';
  if (process.platform === 'win32') {
    const roots = [
      'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
      'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
    ];
    const entries = [];
    for (const root of roots) {
      try {
        const out = execFileSync('reg.exe', ['query', root, '/s', '/f', 'Antigravity', '/d'], {
          encoding: 'utf8',
          timeout: 1800,
          windowsHide: true,
        });
        entries.push(...parseUninstallBlocks(out));
        if (entries.some((e) => !/\bIDE\b/i.test(e.displayName))) break;
      } catch {
        // Ignore missing/blocked registry hive
      }
    }
    const primary = entries.find((e) => !/\bIDE\b/i.test(e.displayName)) || entries[0];
    if (primary) installedVersion = primary.displayVersion;
  } else if (process.platform === 'darwin') {
    const plistCandidates = [
      '/Applications/Antigravity.app/Contents/Info.plist',
      path.join(os.homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Info.plist'),
    ];
    for (const plistPath of plistCandidates) {
      try {
        if (!fs.existsSync(plistPath)) continue;
        const xml = fs.readFileSync(plistPath, 'utf8');
        const m = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/i.exec(xml);
        if (m?.[1]) {
          installedVersion = m[1].trim();
          break;
        }
      } catch {}
    }
  } else {
    const pkgCandidates = [
      '/usr/share/antigravity/resources/app/package.json',
      '/opt/Antigravity/resources/app/package.json',
      '/opt/antigravity/resources/app/package.json',
    ];
    for (const pkgPath of pkgCandidates) {
      try {
        if (!fs.existsSync(pkgPath)) continue;
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (parsed?.version) {
          installedVersion = String(parsed.version).trim();
          break;
        }
      } catch {}
    }
  }
  return evaluateCompatibility(installedVersion, compatibility);
}

function formatUpdateBackupStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function assertNoSymlinksTree(rootPath, { skipNames = SELF_UPDATE_PRESERVE_NAMES, label = 'path' } = {}) {
  if (!fs.existsSync(rootPath)) return;
  const lst = fs.lstatSync(rootPath);
  if (lst.isSymbolicLink()) {
    throw new Error(`Refusing symlink/junction at ${label}: ${rootPath}`);
  }
  if (!lst.isDirectory()) return;
  for (const ent of fs.readdirSync(rootPath, { withFileTypes: true })) {
    if (skipNames.has(ent.name)) continue;
    const full = path.join(rootPath, ent.name);
    const cLst = fs.lstatSync(full);
    if (cLst.isSymbolicLink()) {
      throw new Error(`Refusing symlink/junction inside ${label}: ${full}`);
    }
    if (cLst.isDirectory()) {
      assertNoSymlinksTree(full, { skipNames, label });
    }
  }
}

function copyTreeChecked(src, dst, { skipNames = SELF_UPDATE_PRESERVE_NAMES, atomic = false } = {}) {
  if (fs.existsSync(dst)) {
    const dLst = fs.lstatSync(dst);
    if (dLst.isSymbolicLink()) throw new Error(`Refusing symlink in target tree: ${dst}`);
    if (!dLst.isDirectory()) fs.unlinkSync(dst);
  }
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(ent.name)) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    const sLst = fs.lstatSync(s);
    if (sLst.isSymbolicLink()) throw new Error(`Refusing symlink in source tree: ${s}`);
    if (fs.existsSync(d)) {
      const dLst = fs.lstatSync(d);
      if (dLst.isSymbolicLink()) throw new Error(`Refusing symlink in target tree: ${d}`);
      if (sLst.isDirectory() && !dLst.isDirectory()) fs.unlinkSync(d);
      else if (sLst.isFile() && dLst.isDirectory()) fs.rmSync(d, { recursive: true, force: true });
    }
    if (sLst.isDirectory()) {
      copyTreeChecked(s, d, { skipNames, atomic });
    } else if (sLst.isFile()) {
      if (atomic) {
        const buf = fs.readFileSync(s);
        const mode = process.platform === 'win32' ? 0o666 : (sLst.mode & 0o777) || 0o644;
        atomicWriteFileSync(d, buf, { mode });
      } else {
        fs.copyFileSync(s, d);
      }
    }
  }
}

function pruneStaleCodeTree(stageDir, targetDir, preserveNames = SELF_UPDATE_PRESERVE_NAMES) {
  if (!fs.existsSync(targetDir)) return;
  for (const ent of fs.readdirSync(targetDir, { withFileTypes: true })) {
    if (preserveNames.has(ent.name)) continue;
    const tChild = path.join(targetDir, ent.name);
    const sChild = path.join(stageDir, ent.name);
    if (fs.lstatSync(tChild).isSymbolicLink()) {
      throw new Error(`Refusing symlink during cleanup: ${tChild}`);
    }
    if (!fs.existsSync(sChild)) {
      fs.rmSync(tChild, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    } else if (ent.isDirectory() && fs.statSync(sChild).isDirectory()) {
      pruneStaleCodeTree(sChild, tChild, new Set(['data', 'node_modules', '.git']));
    }
  }
}

function pruneOldUpdateBackups(backupRoot, maxKeep = 5) {
  if (!backupRoot || !fs.existsSync(backupRoot)) return;
  const dirs = fs
    .readdirSync(backupRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  while (dirs.length > maxKeep) {
    const oldest = dirs.shift();
    try { fs.rmSync(path.join(backupRoot, oldest), { recursive: true, force: true }); } catch {}
  }
}

export class UpdateService {
  constructor({
    dataDir,
    pluginRoot = DEFAULT_PLUGIN_ROOT,
    fetchJsonImpl = null,
    fetchTextImpl = null,
    fetchBufferImpl = null,
    detectAgyImpl = null,
    detectProxyImpl = null,
    getIgnoredVersion = null,
    onApplyProgress = null,
    onApplied = null,
    _afterStageHook = null,
  } = {}) {
    this.dataDir = dataDir;
    this.pluginRoot = pluginRoot;
    this.cachePath = dataDir ? path.join(dataDir, 'update_cache.json') : '';
    this.fetchJsonImpl = fetchJsonImpl;
    this.fetchTextImpl = fetchTextImpl;
    this.fetchBufferImpl = fetchBufferImpl;
    this.detectAgyImpl = detectAgyImpl;
    this.detectProxyImpl = detectProxyImpl;
    this.getIgnoredVersion = typeof getIgnoredVersion === 'function' ? getIgnoredVersion : () => '';
    this.onApplyProgress = typeof onApplyProgress === 'function' ? onApplyProgress : null;
    this.onApplied = typeof onApplied === 'function' ? onApplied : null;
    this._afterStageHook = typeof _afterStageHook === 'function' ? _afterStageHook : null;
    this._localAgyCache = null;
    this._localAgyAt = 0;
    this._inflightCheck = null;
    this._applyInFlight = null;
    this._applyState = {
      phase: 'idle',
      applying: false,
      targetVersion: '',
      installedVersion: '',
      percent: 0,
      bytesDownloaded: 0,
      totalBytes: 0,
      message: '',
      error: '',
      sha256: '',
      backupPath: '',
      restartRecommended: false,
      updatedAt: 0,
    };
  }

  isGitCheckout() {
    try {
      return fs.existsSync(path.join(this.pluginRoot, '.git'));
    } catch {
      return false;
    }
  }

  getApplyStatus() {
    return { ...this._applyState };
  }

  _setApplyState(patch) {
    this._applyState = {
      ...this._applyState,
      ...patch,
      updatedAt: Date.now(),
    };
    if (this.onApplyProgress) {
      try { this.onApplyProgress({ ...this._applyState }); } catch {}
    }
  }

  _withNotificationState(res) {
    if (!res || typeof res !== 'object') return res;
    let ignored = '';
    try {
      ignored = String(this.getIgnoredVersion?.() || '');
    } catch {}
    const isGit = this.isGitCheckout();
    return {
      ...res,
      canSelfUpdate: !isGit,
      selfUpdateBlockedReason: isGit ? 'git_checkout' : '',
      applyState: this.getApplyStatus(),
      ...computeUpdateNotificationState(res, ignored),
    };
  }

  readManifest() {
    try {
      const p = path.join(this.pluginRoot, 'plugin.json');
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
      return {
        name: 'agy-anchor-wheel',
        version: '0.0.0',
        repository: { url: 'https://github.com/Curelove/agy-anchor-wheel' },
      };
    }
  }

  readCompatibility(manifest = null) {
    const candidates = [
      path.join(this.pluginRoot, 'sidecars', 'anchor_wheel', 'compatibility.json'),
      path.join(this.pluginRoot, 'compatibility.json'),
    ];
    for (const filePath of candidates) {
      try {
        if (!fs.existsSync(filePath)) continue;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed;
        }
      } catch {
        // ignore malformed or unreadable fallback file
      }
    }
    if (manifest?.compatibility && typeof manifest.compatibility === 'object' && !Array.isArray(manifest.compatibility)) {
      return manifest.compatibility;
    }
    return {};
  }

  getLocalCompatibility(compatibility) {
    const now = Date.now();
    if (this._localAgyCache && now - this._localAgyAt < 10 * 60 * 1000) {
      return evaluateCompatibility(this._localAgyCache.installedVersion, compatibility);
    }
    const res = this.detectAgyImpl
      ? evaluateCompatibility(this.detectAgyImpl(), compatibility)
      : detectInstalledAntigravityVersion(compatibility);
    this._localAgyCache = res;
    this._localAgyAt = now;
    return res;
  }

  getPluginMeta() {
    const mf = this.readManifest();
    const version = String(mf.version || '0.0.0');
    const rawRepoUrl = typeof mf.repository === 'string' ? mf.repository : mf.repository?.url;
    const repoUrl = String(rawRepoUrl || 'https://github.com/Curelove/agy-anchor-wheel').replace(/\.git$/i, '');
    const parsed = parseGithubRepo(repoUrl) || { owner: 'Curelove', repo: 'agy-anchor-wheel' };
    const compatibility = this.readCompatibility(mf);
    return {
      name: mf.name || 'agy-anchor-wheel',
      version,
      repoUrl,
      releasesUrl: `${repoUrl}/releases`,
      owner: parsed.owner,
      repo: parsed.repo,
      compatibility,
      localAntigravity: this.getLocalCompatibility(compatibility),
    };
  }

  _readCacheFile() {
    if (!this.cachePath) return null;
    try {
      if (!fs.existsSync(this.cachePath)) return null;
      return JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
    } catch {
      return null;
    }
  }

  _writeCacheFile(obj) {
    if (!this.cachePath) return;
    const payload = JSON.stringify(obj, null, 2) + '\n';
    try {
      atomicWriteFileSync(this.cachePath, payload, { encoding: 'utf8', mode: 0o600 });
    } catch {
      // Cache persistence is best-effort; never corrupt existing cache file on transient lock
    }
  }

  getCachedResult() {
    const meta = this.getPluginMeta();
    const cached = this._readCacheFile();
    if (!cached || !cached.latestVersion) return null;
    if (!cached.repoUrl || cached.repoUrl !== meta.repoUrl) {
      return null;
    }
    const updateAvailable = compareSemver(cached.latestVersion, meta.version) > 0;
    const cleanTargetAgy = cached.targetAntigravity ? decodeHtmlEntities(cached.targetAntigravity) : '';
    const cleanSnippet = cached.bodySnippet ? decodeHtmlEntities(cached.bodySnippet) : '';
    return this._withNotificationState({
      ...cached,
      targetAntigravity: cleanTargetAgy,
      bodySnippet: cleanSnippet,
      currentVersion: meta.version,
      updateAvailable,
      repoUrl: meta.repoUrl,
      releasesUrl: meta.releasesUrl,
      compatibility: meta.compatibility,
      localAntigravity: meta.localAntigravity,
      fromCache: true,
    });
  }

  async _fetchGithubJson(url) {
    const proxyUrl = this.detectProxyImpl ? this.detectProxyImpl() : detectSystemProxyUrl();
    if (this.fetchJsonImpl) {
      return this.fetchJsonImpl(url, { proxyUrl });
    }
    return httpsGetJson(url, { proxyUrl, timeoutMs: 7000 });
  }

  async _fetchGithubText(url) {
    const proxyUrl = this.detectProxyImpl ? this.detectProxyImpl() : detectSystemProxyUrl();
    if (this.fetchTextImpl) {
      return this.fetchTextImpl(url, { proxyUrl });
    }
    return httpsGetText(url, {
      proxyUrl,
      timeoutMs: 7000,
      headers: { Accept: 'application/atom+xml, application/xml, text/xml;q=0.9, text/html;q=0.8' },
    });
  }

  async checkForUpdates({ force = false } = {}) {
    const meta = this.getPluginMeta();
    if (!force) {
      const cached = this.getCachedResult();
      if (cached && cached.checkedAt && Date.now() - Number(cached.checkedAt) < CACHE_TTL_MS && cached.repoUrl === meta.repoUrl) {
        return cached;
      }
    }
    if (this._inflightCheck) {
      return this._inflightCheck;
    }
    const run = this._performCheckForUpdates(meta).finally(() => {
      if (this._inflightCheck === run) this._inflightCheck = null;
    });
    this._inflightCheck = run;
    return run;
  }

  async _performCheckForUpdates(meta) {

    const latestApi = `https://api.github.com/repos/${meta.owner}/${meta.repo}/releases/latest`;
    const listApi = `https://api.github.com/repos/${meta.owner}/${meta.repo}/releases?per_page=1`;
    const atomUrl = `${meta.repoUrl}/releases.atom`;
    const checkedAt = Date.now();

    try {
      let release = null;
      let apiErr = null;
      try {
        release = await this._fetchGithubJson(latestApi);
      } catch (err) {
        if (err?.statusCode === 404) {
          const list = await this._fetchGithubJson(listApi).catch(() => null);
          if (Array.isArray(list) && list.length > 0) {
            release = list[0];
          }
        } else {
          apiErr = err;
        }
      }

      // Fallback to GitHub Releases Atom feed whenever API hits rate limit (403/429), fails, or returns empty
      let atomEmptyConfirmed = false;
      if (!release || !release.tag_name) {
        try {
          const atomXml = await this._fetchGithubText(atomUrl);
          const atomRelease = parseReleasesAtom(atomXml, meta.repoUrl);
          if (atomRelease && atomRelease.tag_name) {
            release = atomRelease;
            apiErr = null;
          } else {
            atomEmptyConfirmed = true;
            apiErr = null;
          }
        } catch (atomErr) {
          if (!apiErr) apiErr = atomErr;
        }
      }

      if (apiErr) throw apiErr;

      if (!release || !release.tag_name || atomEmptyConfirmed) {
        return this._withNotificationState({
          ok: false,
          noReleases: true,
          error: 'GitHub 仓库暂未发布正式 Release',
          currentVersion: meta.version,
          repoUrl: meta.repoUrl,
          releasesUrl: meta.releasesUrl,
          compatibility: meta.compatibility,
          localAntigravity: meta.localAntigravity,
          checkedAt,
        });
      }

      const tagName = String(release.tag_name || '').trim();
      const latestVersion = tagName.replace(/^v/i, '');
      const bodyRaw = String(release.body || '');
      const bodySnippet = bodyRaw
        .replace(/<!--[\s\S]*?-->/g, '')
        .trim()
        .slice(0, 900);
      const assets = Array.isArray(release.assets)
        ? release.assets.slice(0, 8).map((a) => ({
            name: String(a.name || ''),
            size: Number(a.size || 0),
            downloadUrl: String(a.browser_download_url || ''),
            digest: String(a.digest || ''),
          }))
        : [];

      const result = {
        ok: true,
        source: release._source || 'github_api',
        currentVersion: meta.version,
        latestVersion,
        tagName,
        releaseName: String(release.name || tagName),
        updateAvailable: compareSemver(latestVersion, meta.version) > 0,
        releaseUrl: String(release.html_url || meta.releasesUrl),
        publishedAt: String(release.published_at || ''),
        targetAntigravity: release.targetAntigravity || extractTargetAgyFromNotes(bodyRaw),
        bodySnippet,
        assets,
        repoUrl: meta.repoUrl,
        releasesUrl: meta.releasesUrl,
        compatibility: meta.compatibility,
        localAntigravity: meta.localAntigravity,
        checkedAt,
        fromCache: false,
      };

      this._writeCacheFile(result);
      return this._withNotificationState(result);
    } catch (err) {
      const msg = String(err?.message || err || '网络请求失败');
      return this._withNotificationState({
        ok: false,
        error: msg.includes('403') ? 'GitHub API 请求频率受限，可稍后再试或直接打开 Releases 页面查看' : `无法连接 GitHub（${msg}）`,
        currentVersion: meta.version,
        repoUrl: meta.repoUrl,
        releasesUrl: meta.releasesUrl,
        compatibility: meta.compatibility,
        localAntigravity: meta.localAntigravity,
        checkedAt,
      });
    }
  }

  async _fetchReleaseBuffer(url, { maxBytes = MAX_UPDATE_ARCHIVE_BYTES, timeoutMs = 90000, expectedOwnerRepo = '', onProgress = null } = {}) {
    const proxyUrl = this.detectProxyImpl ? this.detectProxyImpl() : detectSystemProxyUrl();
    if (this.fetchBufferImpl) {
      if (!isTrustedReleaseAssetUrl(url, expectedOwnerRepo)) {
        throw new Error(`Untrusted release asset URL: ${url}`);
      }
      const res = await this.fetchBufferImpl(url, { proxyUrl, maxBytes, timeoutMs, onProgress });
      const buf = Buffer.isBuffer(res) ? res : Buffer.from(res || '');
      if (buf.length > maxBytes) throw new Error('HTTPS response exceeded size limit');
      return buf;
    }
    return httpsGetBuffer(url, {
      proxyUrl,
      timeoutMs,
      maxBytes,
      trustedHostsOnly: true,
      expectedOwnerRepo,
      headers: { Accept: 'application/octet-stream, text/plain;q=0.8' },
      onProgress,
    });
  }

  _resolveArchiveAssets(checkRes, meta) {
    const tagName = String(checkRes?.tagName || (checkRes?.latestVersion ? `v${checkRes.latestVersion}` : '')).trim();
    const expectedName = `${meta.name || 'agy-anchor-wheel'}-${tagName}.tar.gz`;
    const expectedShaName = `${expectedName}.sha256`;
    const assets = Array.isArray(checkRes?.assets) ? checkRes.assets : [];

    const tarAsset =
      assets.find((a) => String(a?.name || '').toLowerCase() === expectedName.toLowerCase()) ||
      assets.find((a) => /\.tar\.gz$/i.test(String(a?.name || ''))) ||
      null;
    const shaAsset =
      assets.find((a) => String(a?.name || '').toLowerCase() === expectedShaName.toLowerCase()) ||
      assets.find((a) => /\.tar\.gz\.sha256$/i.test(String(a?.name || '')) || String(a?.name || '') === 'SHA256SUMS.txt') ||
      null;

    const ownerRepo = `${meta.owner}/${meta.repo}`;
    const fallbackTarUrl = tagName ? `${meta.repoUrl}/releases/download/${encodeURIComponent(tagName)}/${encodeURIComponent(expectedName)}` : '';
    const archiveName = tarAsset?.name || expectedName;
    const archiveUrl = String(tarAsset?.downloadUrl || fallbackTarUrl).trim();
    const sha256Url = String(shaAsset?.downloadUrl || (archiveUrl ? `${archiveUrl}.sha256` : '')).trim();
    const digestMatch = /^sha256:([0-9a-f]{64})$/i.exec(String(tarAsset?.digest || '').trim());
    const assetDigestSha256 = digestMatch ? digestMatch[1].toLowerCase() : '';

    return {
      tagName,
      ownerRepo,
      archiveName,
      archiveUrl,
      sha256Url,
      assetDigestSha256,
    };
  }

  /**
   * One-click in-plugin self-update (Windows / macOS / Linux):
   * Downloads official `.tar.gz` + `.sha256` from trusted GitHub Release hosts,
   * verifies SHA-256 integrity, extracts cleanly in pure Node (rejecting symlinks/traversal),
   * backs up the existing plugin tree, commits atomically while preserving all `data/`,
   * and automatically rolls back on any mid-commit error.
   */
  async applyUpdate({ confirm = true, force = false, allowGitWorktree = false } = {}) {
    if (confirm !== true) {
      return { ok: false, applied: false, error: '需要明确确认后才能执行一键更新' };
    }
    if (this._applyInFlight) {
      return this._applyInFlight;
    }

    const run = async () => {
      let tmpDir = '';
      let backupPath = '';
      try {
        const meta = this.getPluginMeta();
        if (this.isGitCheckout() && !allowGitWorktree) {
          const msg = '当前运行在 Git 源码开发目录中，请使用 git pull && npm run install:plugin 更新，避免覆盖未提交源码';
          this._setApplyState({ phase: 'error', applying: false, error: msg, message: msg });
          return { ok: false, applied: false, blocked: 'git_checkout', error: msg };
        }

        this._setApplyState({
          phase: 'checking',
          applying: true,
          targetVersion: '',
          percent: 5,
          bytesDownloaded: 0,
          totalBytes: 0,
          message: '正在核对最新发行版本信息...',
          error: '',
          restartRecommended: false,
        });

        const checkRes = await this.checkForUpdates({ force: Boolean(force) || !this.getCachedResult() });
        if (!checkRes?.ok) {
          const msg = checkRes?.error || '无法获取最新 Release 信息';
          this._setApplyState({ phase: 'error', applying: false, error: msg, message: msg });
          return { ok: false, applied: false, error: msg };
        }
        if (!checkRes.updateAvailable) {
          this._setApplyState({
            phase: 'idle',
            applying: false,
            targetVersion: checkRes.latestVersion,
            installedVersion: meta.version,
            percent: 100,
            message: `当前已是最新版本 v${meta.version}`,
            error: '',
          });
          return {
            ok: true,
            applied: false,
            upToDate: true,
            currentVersion: meta.version,
            latestVersion: checkRes.latestVersion,
            updateInfo: checkRes,
          };
        }

        const targetVersion = checkRes.latestVersion;
        const resolved = this._resolveArchiveAssets(checkRes, meta);
        if (!resolved.archiveUrl || !isTrustedReleaseAssetUrl(resolved.archiveUrl, resolved.ownerRepo)) {
          throw new Error('发行包下载地址不受信任或缺失，已中止自动更新');
        }

        // 1. Resolve expected SHA-256 digest (mandatory cryptographic integrity gate)
        this._setApplyState({
          phase: 'verifying',
          applying: true,
          targetVersion,
          percent: 12,
          message: `正在获取 v${targetVersion} 校验指纹（SHA-256）...`,
        });
        let expectedSha256 = resolved.assetDigestSha256;
        if (!expectedSha256) {
          if (!resolved.sha256Url || !isTrustedReleaseAssetUrl(resolved.sha256Url, resolved.ownerRepo)) {
            throw new Error('缺少可信 SHA-256 校验文件，已拒绝自动覆盖');
          }
          const shaBuf = await this._fetchReleaseBuffer(resolved.sha256Url, {
            maxBytes: 256 * 1024,
            timeoutMs: 20000,
            expectedOwnerRepo: resolved.ownerRepo,
          });
          expectedSha256 = parseSha256Text(shaBuf.toString('utf8'), resolved.archiveName);
        }
        if (!/^[0-9a-f]{64}$/i.test(expectedSha256)) {
          throw new Error('SHA-256 校验值格式无效，已中止自动更新');
        }

        // 2. Download `.tar.gz` archive with live progress
        this._setApplyState({
          phase: 'downloading',
          applying: true,
          targetVersion,
          percent: 18,
          bytesDownloaded: 0,
          totalBytes: 0,
          message: `正在下载 v${targetVersion} 更新包...`,
        });
        let lastProgressEmit = 0;
        const archiveBuf = await this._fetchReleaseBuffer(resolved.archiveUrl, {
          maxBytes: MAX_UPDATE_ARCHIVE_BYTES,
          timeoutMs: 120000,
          expectedOwnerRepo: resolved.ownerRepo,
          onProgress: ({ bytesDownloaded, totalBytes, percent }) => {
            const now = Date.now();
            if (now - lastProgressEmit < 140 && percent < 100) return;
            lastProgressEmit = now;
            const mappedPct = 18 + Math.round((Math.max(0, Math.min(100, percent)) / 100) * 58);
            const mbText = `${(bytesDownloaded / (1024 * 1024)).toFixed(1)} MB`;
            const totalText = totalBytes > 0 ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : '';
            this._setApplyState({
              phase: 'downloading',
              applying: true,
              targetVersion,
              percent: mappedPct,
              bytesDownloaded,
              totalBytes,
              message: `正在下载 v${targetVersion}（${mbText}${totalText}）...`,
            });
          },
        });

        // 3. Verify SHA-256 digest with constant-time comparison
        this._setApplyState({
          phase: 'verifying',
          applying: true,
          targetVersion,
          percent: 78,
          message: '正在校验更新包 SHA-256 完整性...',
        });
        const actualSha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex').toLowerCase();
        const eq = crypto.timingSafeEqual(Buffer.from(actualSha256, 'hex'), Buffer.from(expectedSha256.toLowerCase(), 'hex'));
        if (!eq) {
          throw new Error('更新包 SHA-256 校验不匹配，文件可能已损坏，已自动中止');
        }

        // 4. Extract safely into isolated temp staging directory (pure Node, zero symlinks, zero traversal)
        this._setApplyState({
          phase: 'extracting',
          applying: true,
          targetVersion,
          percent: 84,
          message: '正在安全解包并校验插件文件...',
        });
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-selfupd-'));
        const stageDir = path.join(tmpDir, 'stage');
        extractTarGzSafe(archiveBuf, stageDir, {
          maxExtractedBytes: MAX_EXTRACTED_BYTES,
          maxEntries: MAX_EXTRACTED_ENTRIES,
        });

        for (const reqFile of SELF_UPDATE_REQUIRED_FILES) {
          if (!fs.existsSync(path.join(stageDir, reqFile))) {
            throw new Error(`更新包缺少关键文件：${reqFile}`);
          }
        }
        const stagedManifest = JSON.parse(fs.readFileSync(path.join(stageDir, 'plugin.json'), 'utf8'));
        if (String(stagedManifest?.name || '') !== meta.name) {
          throw new Error('更新包插件标识不匹配，已拒绝覆盖');
        }
        const installedVersion = String(stagedManifest?.version || targetVersion).trim();
        if (!installedVersion || compareSemver(installedVersion, meta.version) < 0) {
          throw new Error(`更新包版本（v${installedVersion}）低于当前版本（v${meta.version}），已拒绝覆盖`);
        }

        // Assemble clean allowlisted staging root before touching pluginRoot
        const cleanStage = path.join(tmpDir, 'clean');
        fs.mkdirSync(cleanStage, { recursive: true });
        for (const entry of SELF_UPDATE_DEPLOY_ENTRIES) {
          const src = path.join(stageDir, entry);
          const dst = path.join(cleanStage, entry);
          if (!fs.existsSync(src)) continue;
          const lst = fs.lstatSync(src);
          if (lst.isSymbolicLink()) throw new Error(`更新包包含非法符号链接：${entry}`);
          if (lst.isDirectory()) copyTreeChecked(src, dst, { skipNames: SELF_UPDATE_PRESERVE_NAMES, atomic: false });
          else if (lst.isFile()) fs.copyFileSync(src, dst);
        }

        // 5. Transactional backup + atomic commit + automatic rollback on failure (preserving all data/)
        this._setApplyState({
          phase: 'installing',
          applying: true,
          targetVersion: installedVersion,
          percent: 91,
          message: `正在备份旧版并无损升级至 v${installedVersion}（保留全部个人数据）...`,
        });
        assertNoSymlinksTree(this.pluginRoot, { skipNames: SELF_UPDATE_PRESERVE_NAMES, label: 'pluginRoot' });

        const backupBase = this.dataDir ? path.join(this.dataDir, 'update_backups') : path.join(tmpDir, 'backup');
        backupPath = path.join(backupBase, `${formatUpdateBackupStamp()}-v${meta.version}`);
        copyTreeChecked(this.pluginRoot, backupPath, { skipNames: SELF_UPDATE_PRESERVE_NAMES, atomic: false });
        if (this.dataDir) pruneOldUpdateBackups(backupBase, 5);

        try {
          if (this._afterStageHook) {
            this._afterStageHook({ cleanStage, pluginRoot: this.pluginRoot, backupPath });
          }
          copyTreeChecked(cleanStage, this.pluginRoot, { skipNames: SELF_UPDATE_PRESERVE_NAMES, atomic: true });
          pruneStaleCodeTree(cleanStage, this.pluginRoot, SELF_UPDATE_PRESERVE_NAMES);
        } catch (commitErr) {
          if (backupPath && fs.existsSync(backupPath)) {
            try {
              copyTreeChecked(backupPath, this.pluginRoot, { skipNames: SELF_UPDATE_PRESERVE_NAMES, atomic: true });
              pruneStaleCodeTree(backupPath, this.pluginRoot, SELF_UPDATE_PRESERVE_NAMES);
            } catch (rbErr) {
              commitErr.rollbackError = rbErr;
            }
          }
          throw commitErr;
        }

        // Refresh cached update status so plugin immediately reflects the upgraded version
        const updatedCache = {
          ...checkRes,
          currentVersion: installedVersion,
          latestVersion: installedVersion,
          updateAvailable: false,
          checkedAt: Date.now(),
        };
        delete updatedCache.applyState;
        this._writeCacheFile(updatedCache);

        const doneState = {
          phase: 'completed',
          applying: false,
          targetVersion: installedVersion,
          installedVersion,
          percent: 100,
          message: `已一键更新至 v${installedVersion}（原有设置、分组与批注已完整保留）`,
          error: '',
          sha256: actualSha256,
          backupPath,
          restartRecommended: true,
        };
        this._setApplyState(doneState);

        const freshInfo = this.getCachedResult() || this._withNotificationState(updatedCache);
        const finalOut = {
          ok: true,
          applied: true,
          previousVersion: meta.version,
          installedVersion,
          targetVersion: installedVersion,
          sha256: actualSha256,
          sha256Verified: true,
          backupPath,
          dataPreserved: true,
          restartRecommended: true,
          updateInfo: freshInfo,
          applyState: this.getApplyStatus(),
        };
        if (this.onApplied) {
          try { await this.onApplied(finalOut); } catch {}
        }
        return finalOut;
      } catch (err) {
        const msg = String(err?.message || err || '一键更新失败');
        this._setApplyState({
          phase: 'error',
          applying: false,
          error: msg,
          message: msg,
        });
        return {
          ok: false,
          applied: false,
          error: msg,
          applyState: this.getApplyStatus(),
        };
      } finally {
        if (tmpDir) {
          try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }); } catch {}
        }
        this._applyInFlight = null;
      }
    };

    const p = run();
    this._applyInFlight = p;
    return p;
  }
}
