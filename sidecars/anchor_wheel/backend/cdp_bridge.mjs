import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AnnotationStore } from './annotation_store.mjs';
import { ConflictScanner, sanitizeConflictIdList, summarizeConflicts } from './conflict_scanner.mjs';
import { HtmlPreviewService } from './html_preview_service.mjs';
import { ImageBoardService } from './image_board_service.mjs';
import { ConversationFileSearchService } from './conversation_file_search.mjs';
import { CutDetectorService } from './cut_detector_service.mjs';
import { openExternalDocument, renderDocument } from './document_renderer.mjs';
import { EditService } from './edit_service.mjs';
import { convertFileToUtf8, inspectFileEncoding } from './encoding.mjs';
import { FfmpegManager } from './ffmpeg_manager.mjs';
import { renderSlidesWithLocalEngine } from './local_office_exporter.mjs';
import { buildNavContext, classifyFile, listDirectoryDirectFiles } from './nav_context.mjs';
import { PreviewService } from './preview_service.mjs';
import { revealInSystemExplorer } from './system_explorer.mjs';
import { UpdateService } from './update_service.mjs';
import { VideoService, isAudioFilePath } from './video_service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIDECAR_ROOT = path.resolve(__dirname, '..');

export const AW_BINDING = '__agAnchorWheelCall';
export const AW_RESOLVE = '__agAnchorWheelResolve';
export const AW_PROBE_WORLD = 'agy_anchor_wheel_probe';

const MAX_DISCOVERED_TARGETS = 64;
const REJECTED_TARGET_COOLDOWN_MS = 10000;
const HYDRATING_TARGET_COOLDOWN_MS = 1500;

function normalizeCdpOrigin(raw) {
  const s = String(raw || '').trim();
  if (!s || s === 'null' || s === '://' || s === 'file://') return '';
  return s;
}

function timingSafeStrEqual(a, b) {
  const sA = String(a || '');
  const sB = String(b || '');
  if (!sA || !sB) return false;
  const bufA = Buffer.from(sA, 'utf8');
  const bufB = Buffer.from(sB, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isValidCdpWebSocketUrl(wsUrl, expectedPort = null) {
  try {
    const u = new URL(String(wsUrl || '').trim());
    if (u.protocol !== 'ws:') return false;
    const h = u.hostname.toLowerCase();
    if (h !== '127.0.0.1' && h !== 'localhost' && h !== '::1' && h !== '[::1]') return false;
    const p = Number(u.port || 0);
    if (!Number.isInteger(p) || p <= 0 || p > 65535) return false;
    if (expectedPort !== null && expectedPort !== undefined && p !== Number(expectedPort)) {
      return false;
    }
    if (!/^\/devtools\/page\/[A-Za-z0-9._-]+$/.test(u.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isEligibleAntigravityUrl(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return { eligible: false, requiresDomVerification: false, origin: '' };
  const low = url.toLowerCase();
  if (
    low.startsWith('devtools://') ||
    low.startsWith('data:') ||
    low.startsWith('about:') ||
    low.startsWith('chrome:') ||
    low.startsWith('chrome-extension:') ||
    low.startsWith('edge:') ||
    low.startsWith('blob:') ||
    low.startsWith('plugin:') ||
    low.startsWith('javascript:')
  ) {
    return { eligible: false, requiresDomVerification: false, origin: '' };
  }
  if (/\/launchpad(?:\.html)?(?:[?#]|$)/i.test(low)) {
    return { eligible: false, requiresDomVerification: false, origin: '' };
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { eligible: false, requiresDomVerification: false, origin: '' };
  }
  const pathname = (parsed.pathname || '/').toLowerCase();
  if (/^\/(?:viewer(?:\/|$)|sandbox(?:\/|$)|stream(?:\/|$)|api(?:\/|$)|launchpad(?:\.html)?(?:\/|$))/.test(pathname)) {
    return { eligible: false, requiresDomVerification: false, origin: '' };
  }
  if (parsed.protocol === 'vscode-file:') {
    if (parsed.hostname.toLowerCase() !== 'vscode-app') {
      return { eligible: false, requiresDomVerification: false, origin: '' };
    }
    return { eligible: true, requiresDomVerification: false, origin: `${parsed.protocol}//${parsed.host}` };
  }
  if (parsed.protocol === 'antigravity-ide:' || parsed.protocol === 'antigravity:' || parsed.protocol === 'app:') {
    return { eligible: true, requiresDomVerification: false, origin: `${parsed.protocol}//${parsed.host}` };
  }
  if (parsed.protocol === 'file:') {
    const okPath = /(?:^|\/)(?:antigravity[^/]*\/.*\.(?:html?|asar)|workbench(?:\.[^/]+)?\.html)$/i.test(pathname);
    return { eligible: okPath, requiresDomVerification: true, origin: 'file://' };
  }
  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    const h = parsed.hostname.toLowerCase();
    if (h !== '127.0.0.1' && h !== 'localhost' && h !== '::1' && h !== '[::1]') {
      return { eligible: false, requiresDomVerification: false, origin: '' };
    }
    // Loopback web pages MUST pass isolated-world Antigravity workbench DOM verification
    // before any CDP binding or bundle injection is permitted (never trust <title>).
    return { eligible: true, requiresDomVerification: true, origin: parsed.origin };
  }
  return { eligible: false, requiresDomVerification: false, origin: '' };
}

export function getDefaultPortFilePath() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Antigravity', 'DevToolsActivePort');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'Antigravity', 'DevToolsActivePort');
}

export function readDevToolsPort(portFilePath = getDefaultPortFilePath()) {
  try {
    if (!fs.existsSync(portFilePath)) return null;
    const raw = fs.readFileSync(portFilePath, 'utf8').trim().split(/\r?\n/)[0]?.trim();
    const port = Number(raw);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return port;
  } catch {
    return null;
  }
}

export function isEligibleAntigravityTarget(target, expectedPort = null) {
  if (!target || target.type !== 'page' || !isValidCdpWebSocketUrl(target.webSocketDebuggerUrl, expectedPort)) {
    return false;
  }
  const title = String(target.title || '').trim();
  if (/^(?:untitled|launchpad)$/i.test(title)) {
    return false;
  }
  return isEligibleAntigravityUrl(target.url).eligible;
}

class MiniCdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    this.onClose = null;

    ws.addEventListener('message', (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.method) {
        for (const cb of this.listeners.get(msg.method) || []) {
          try { cb(msg.params); } catch {}
        }
        return;
      }
      const req = msg.id && this.pending.get(msg.id);
      if (!req) return;
      this.pending.delete(msg.id);
      clearTimeout(req.timer);
      if (msg.error) req.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else req.resolve(msg.result);
    });

    const closeHandler = () => {
      if (this.closed) return;
      this.closed = true;
      for (const req of this.pending.values()) {
        clearTimeout(req.timer);
        req.reject(new Error('CDP closed'));
      }
      this.pending.clear();
      if (this.onClose) {
        try { this.onClose(); } catch {}
      }
    };

    ws.addEventListener('close', closeHandler);
    ws.addEventListener('error', closeHandler);
  }

  static connect(wsUrl, timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP connect timeout'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new MiniCdpSession(ws));
      });
      ws.addEventListener('error', (err) => {
        clearTimeout(timer);
        reject(new Error(err?.message || 'CDP connect error'));
      });
    });
  }

  on(method, cb) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(cb);
  }

  send(method, params = {}, timeoutMs = 4000) {
    if (this.closed) return Promise.reject(new Error('Session closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  evaluate(expression) {
    return this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const req of this.pending.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('CDP closed'));
    }
    this.pending.clear();
    this.listeners.clear();
    try { this.ws.close(); } catch {}
  }
}

const BUNDLE_SOURCE_FILES = Object.freeze([
  ['shared', 'wheel_styles.css'],
  ['shared', 'review_styles.css'],
  ['shared', 'nav_shared.js'],
  ['shared', 'entity_actions.js'],
  ['shared', 'soundwave_orb.js'],
  ['shared', 'radial_wheel.js'],
  ['shared', 'bilateral_wheel.js'],
  ['shared', 'layout_wheel.js'],
  ['shared', 'ae_tree.js'],
  ['shared', 'settings_modal.js'],
  ['shared', 'file_finder_modal.js'],
  ['shared', 'markdown_render.js'],
  ['shared', 'review_annot_core.js'],
  ['shared', 'image_board.js'],
  ['shared', 'cut_inspector.js'],
  ['shared', 'media_studio.js'],
  ['shared', 'html_inspector.js'],
  ['shared', 'doc_viewer.js'],
  ['shared', 'text_editor.js'],
  ['native', 'native_enhancer.js'],
]);

function safeJson(val) {
  return JSON.stringify(val ?? null).replace(/[<>/\u2028\u2029]/g, (ch) =>
    `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}

export class CdpBridge {
  constructor({ stateStore, annotationStore, backlinkIndex, conversationFileSearch, previewService, videoService, cutDetectorService, imageBoardService, htmlPreviewService, ffmpegManager, editService, updateService, conflictScanner, getMediaBaseUrl, portFilePath } = {}) {
    this.stateStore = stateStore;
    this.annotationStore = annotationStore || (stateStore ? new AnnotationStore(stateStore.dataDir) : null);
    this.backlinkIndex = backlinkIndex;
    this.conversationFileSearch = conversationFileSearch || new ConversationFileSearchService();
    this.previewService = previewService || (stateStore ? new PreviewService(stateStore.dataDir) : null);
    this.videoService = videoService || (stateStore ? new VideoService(stateStore.dataDir) : null);
    this.cutDetectorService =
      cutDetectorService || (stateStore ? new CutDetectorService(stateStore.dataDir, { videoService: this.videoService }) : null);
    this.htmlPreviewService = htmlPreviewService || new HtmlPreviewService();
    this.imageBoardService =
      imageBoardService ||
      (stateStore
        ? new ImageBoardService(stateStore.dataDir, {
            previewService: this.previewService,
            videoService: this.videoService,
            backlinkIndex: this.backlinkIndex,
          })
        : null);
    this.ffmpegManager =
      ffmpegManager ||
      (stateStore
        ? new FfmpegManager({
            dataDir: stateStore.dataDir,
            onChanged: (status) => {
              this.videoService?.refreshBinaries?.();
              this.previewService?.refreshBinaries?.();
              this.cutDetectorService?.refreshBinaries?.();
              this.imageBoardService?.refreshBinaries?.();
              this.pushSync({ ffmpegStatus: status });
            },
          })
        : null);
    this.editService = editService || (stateStore ? new EditService(stateStore.dataDir) : null);
    this.updateService =
      updateService ||
      (stateStore
        ? new UpdateService({
            dataDir: stateStore.dataDir,
            getIgnoredVersion: () => stateStore.getSettings().ignoredUpdateVersion,
          })
        : null);
    this.conflictScanner =
      conflictScanner ||
      new ConflictScanner({
        pluginRoot: path.resolve(SIDECAR_ROOT, '..', '..'),
      });
    this.getMediaBaseUrl = typeof getMediaBaseUrl === 'function' ? getMediaBaseUrl : () => '';
    this.portFilePath = portFilePath || getDefaultPortFilePath();
    this.sessions = new Map(); // target.id -> entry
    this.rejectedTargets = new Map(); // target.id -> { url, at }
    this.timer = null;
    this.running = false;
    this.tickInFlight = false;
    this.currentPort = null;
    this.lastError = '';
    this.lastSourceFingerprint = '';
    this._cachedBundle = null;
    this._cachedBundleFingerprint = '';
  }

  computeSourceFingerprint() {
    const parts = [];
    for (const segs of BUNDLE_SOURCE_FILES) {
      const p = path.join(SIDECAR_ROOT, ...segs);
      try {
        const st = fs.statSync(p);
        parts.push(`${segs.join('/')}:${st.mtimeMs}:${st.size}`);
      } catch {
        parts.push(`${segs.join('/')}:missing`);
      }
    }
    return parts.join('|');
  }

  computeBundle(authMeta = {}) {
    const fp = this.computeSourceFingerprint();
    const bundle = this.buildInjectBundle(authMeta);
    const hash = crypto.createHash('sha256').update(fp).digest('hex');
    this._cachedBundle = bundle;
    this._cachedBundleFingerprint = fp;
    return { bundle, hash, fingerprint: fp };
  }

  buildInjectBundle({ bindingName = '', resolveName = '', rpcNonce = '' } = {}) {
    const wheelCss =
      fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'wheel_styles.css'), 'utf8') +
      '\n' +
      fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'review_styles.css'), 'utf8');
    const navSharedJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'nav_shared.js'), 'utf8');
    const entityActionsJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'entity_actions.js'), 'utf8');
    const soundwaveJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'soundwave_orb.js'), 'utf8');
    const wheelJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'radial_wheel.js'), 'utf8');
    const bilateralJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'bilateral_wheel.js'), 'utf8');
    const layoutWheelJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'layout_wheel.js'), 'utf8');
    const aeTreeJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'ae_tree.js'), 'utf8');
    const settingsModalJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'settings_modal.js'), 'utf8');
    const fileFinderModalJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'file_finder_modal.js'), 'utf8');
    const mdJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'markdown_render.js'), 'utf8');
    const reviewAnnotCoreJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'review_annot_core.js'), 'utf8');
    const imageBoardPath = path.join(SIDECAR_ROOT, 'shared', 'image_board.js');
    const imageBoardJs = fs.existsSync(imageBoardPath) ? fs.readFileSync(imageBoardPath, 'utf8') : '';
    const cutInspectorJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'cut_inspector.js'), 'utf8');
    const mediaStudioJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'media_studio.js'), 'utf8');
    const docViewerJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'doc_viewer.js'), 'utf8');
    const textEditorJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'shared', 'text_editor.js'), 'utf8');
    const nativeJs = fs.readFileSync(path.join(SIDECAR_ROOT, 'native', 'native_enhancer.js'), 'utf8');
    const meta = this.updateService?.getPluginMeta?.() || null;

    const bootConfig = {
      settings: this.stateStore.getSettings(),
      wheelCss,
      version: meta?.version || '0.0.0',
      repoUrl: meta?.repoUrl || 'https://github.com/Curelove/agy-anchor-wheel',
      releasesUrl: meta?.releasesUrl || 'https://github.com/Curelove/agy-anchor-wheel/releases',
      compatibility: meta ? { ...meta.compatibility, localAntigravity: meta.localAntigravity } : null,
      ffmpegStatus: this.ffmpegManager?.getStatus?.() || null,
      mediaBaseUrl: this.getMediaBaseUrl?.() || '',
      mediaToken: this.videoService?.mediaToken || '',
      ...(bindingName ? { bindingName } : {}),
      ...(resolveName ? { resolveName } : {}),
      ...(rpcNonce ? { rpcNonce } : {}),
    };

    return [
      `window.__agAnchorWheelBoot = ${safeJson(bootConfig)};`,
      navSharedJs,
      entityActionsJs,
      soundwaveJs,
      wheelJs,
      bilateralJs,
      layoutWheelJs,
      aeTreeJs,
      settingsModalJs,
      fileFinderModalJs,
      mdJs,
      reviewAnnotCoreJs,
      imageBoardJs,
      cutInspectorJs,
      mediaStudioJs,
      docViewerJs,
      textEditorJs,
      nativeJs,
    ].join('\n;\n');
  }

  start(pollIntervalMs = 3000) {
    if (this.running) return;
    this._stopped = false;
    this._lifecycleEpoch = (this._lifecycleEpoch || 0) + 1;
    this.running = true;
    void this.tick();
    this.timer = setInterval(() => {
      if (this.running) void this.tick();
    }, pollIntervalMs);
    this.timer.unref?.();
  }

  async stop() {
    this._stopped = true;
    this._lifecycleEpoch = (this._lifecycleEpoch || 0) + 1;
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const entry of this.sessions.values()) {
      this._revokeEntry(entry);
      try { entry.session.close(); } catch {}
    }
    this.sessions.clear();
    this.rejectedTargets.clear();
  }

  async destroyOnAllPages() {
    for (const entry of this.sessions.values()) {
      if (!entry.authorized) continue;
      const ctxId = this._getAuthorizedMainContextId(entry);
      if (ctxId === null) continue;
      await entry.session
        .send('Runtime.evaluate', {
          expression: 'window.__agAnchorWheel?.destroy?.()',
          contextId: ctxId,
          returnByValue: false,
        })
        .catch(() => {});
    }
  }

  getAuthorizedOrigins() {
    const origins = new Set();
    if (!this.sessions || typeof this.sessions.values !== 'function') return origins;
    for (const entry of this.sessions.values()) {
      const origin = normalizeCdpOrigin(entry?.authorizedOrigin);
      if (entry && entry.authorized === true && origin) {
        origins.add(origin);
      }
    }
    return origins;
  }

  getStatus() {
    let authorizedPages = 0;
    for (const entry of this.sessions.values()) {
      if (entry.authorized) authorizedPages += 1;
    }
    return {
      connected: authorizedPages > 0,
      port: this.currentPort,
      pageCount: authorizedPages,
      reason: authorizedPages > 0 ? 'connected' : this.lastError || 'waiting',
    };
  }

  _getAuthorizedMainContextId(entry) {
    if (!entry || !entry.authorized) return null;
    for (const ctxId of entry.authorizedContextIds) {
      const meta = entry.contextFrames.get(ctxId);
      if (
        meta &&
        meta.isDefault === true &&
        meta.frameId === entry.mainFrameId &&
        meta.docGeneration === entry.docGeneration
      ) {
        return ctxId;
      }
    }
    return null;
  }

  pushSync(payload) {
    const expr = `window.__agAnchorWheel?.onBackendSync?.(${safeJson(payload)})`;
    for (const entry of this.sessions.values()) {
      const ctxId = this._getAuthorizedMainContextId(entry);
      if (ctxId === null) continue;
      void entry.session
        .send('Runtime.evaluate', {
          expression: expr,
          contextId: ctxId,
          returnByValue: false,
        })
        .catch(() => {});
    }
  }

  async insertIntoComposer({ text = '', conversationId = '' } = {}) {
    const str = typeof text === 'string' ? text : String(text ?? '');
    if (!str.trim()) {
      return { ok: false, inserted: false, error: 'Empty text' };
    }
    if (str.length > 32768 || Buffer.byteLength(str, 'utf8') > 131072) {
      return { ok: false, inserted: false, error: 'Text exceeds maximum length of 32768 characters' };
    }
    const cleanCid = String(conversationId || '').trim();
    const hasSpecificCid = Boolean(cleanCid && cleanCid !== 'default' && cleanCid !== 'standalone');
    const candidates = [];
    for (const entry of this.sessions.values()) {
      if (!entry || !entry.authorized || entry.session?.closed) continue;
      const ctxId = this._getAuthorizedMainContextId(entry);
      if (ctxId === null) continue;
      const matchesUrl = Boolean(hasSpecificCid && String(entry.authorizedUrl || '').includes(cleanCid));
      candidates.push({ entry, ctxId, matchesUrl, score: matchesUrl ? 100 : 0 });
    }
    if (!candidates.length) {
      return { ok: false, inserted: false, reason: 'cdp_disconnected' };
    }

    // Multi-window disambiguation: run a side-effect-free probe first so we match exact conversationId
    // (even on Electron vscode-file:// URLs) or prefer the focused visible workbench window, and never double-insert.
    if (candidates.length > 1) {
      const probeExpr = `window.__agAnchorWheel?.probeComposerTarget?.(${safeJson({ conversationId: cleanCid })})`;
      for (const cand of candidates) {
        try {
          const pr = await cand.entry.session.send(
            'Runtime.evaluate',
            {
              expression: probeExpr,
              contextId: cand.ctxId,
              returnByValue: true,
              awaitPromise: false,
            },
            1500
          );
          if (pr?.exceptionDetails) continue;
          const pv = pr?.result?.value;
          if (!pv || pv.ok === false) {
            cand.skip = true;
            continue;
          }
          if (hasSpecificCid) {
            if (pv.matchesCid) {
              cand.score += 1000;
            } else if (pv.conversationId && pv.conversationId !== 'default' && pv.conversationId !== cleanCid) {
              cand.skip = true;
              cand.mismatch = true;
            }
          }
          if (pv.hasComposer) cand.score += 50;
          else cand.skip = true;
          if (pv.hasFocus) cand.score += 20;
          if (pv.visible) cand.score += 10;
        } catch {}
      }
    }

    const viable = candidates
      .filter((c) => !c.skip)
      .sort((a, b) => b.score - a.score);

    if (!viable.length) {
      const hadMismatch = candidates.some((c) => c.mismatch);
      return {
        ok: true,
        inserted: false,
        reason: hadMismatch ? 'conversation_mismatch' : 'no_composer_found',
      };
    }

    const expr = `window.__agAnchorWheel?.insertIntoChatComposer?.(${safeJson({ text: str, conversationId: cleanCid })})`;
    let lastReason = 'no_composer_found';
    for (const { entry, ctxId } of viable) {
      try {
        const res = await entry.session.send(
          'Runtime.evaluate',
          {
            expression: expr,
            contextId: ctxId,
            returnByValue: true,
            awaitPromise: false,
          },
          3000
        );
        if (res?.exceptionDetails) {
          lastReason = 'eval_exception';
          continue;
        }
        const val = res?.result?.value;
        if (val && val.ok && val.inserted) {
          return { ok: true, inserted: true, conversationId: val.conversationId || cleanCid };
        }
        const reportedReason = val?.reason || val?.error;
        if (reportedReason) lastReason = String(reportedReason);
        // If we did not request a specific conversationId, stop after trying the top-ranked window
        // unless it explicitly reported no composer element or conversation mismatch.
        if (!hasSpecificCid && lastReason !== 'no_composer_found' && lastReason !== 'conversation_mismatch') {
          break;
        }
      } catch (err) {
        const msg = String(err?.message || err);
        if (/timeout/i.test(msg)) {
          // Never continue to another window on evaluation timeout (prevents duplicate insertion)
          return { ok: false, inserted: false, uncertain: true, reason: 'cdp_eval_timeout' };
        }
        lastReason = msg;
      }
    }
    return { ok: true, inserted: false, reason: lastReason };
  }

  _revokeEntry(entry, { removeBinding = false, advanceDocGeneration = false } = {}) {
    if (!entry) return;
    entry.authorized = false;
    entry.authGeneration += 1;
    if (advanceDocGeneration) {
      entry.docGeneration += 1;
    }
    entry.authorizedContextIds.clear();
    entry.authorizedOrigin = '';
    const oldBinding = entry.bindingName;
    entry.bindingName = '';
    entry.resolveName = '';
    entry.rpcNonce = '';
    if (entry.reauthTimer) {
      clearTimeout(entry.reauthTimer);
      entry.reauthTimer = null;
    }
    if (removeBinding && oldBinding && entry.session && !entry.session.closed) {
      void entry.session.send('Runtime.removeBinding', { name: oldBinding }).catch(() => {});
    }
  }

  _isTrustedMainFrameCall(entry, executionContextId, parsed = null) {
    if (!entry || entry.authorized !== true) return false;
    if (typeof executionContextId !== 'number') return false;
    const meta = entry.contextFrames.get(executionContextId);
    if (!meta) return false;
    if (meta.isDefault !== true) return false;
    if (meta.type && meta.type !== 'default') return false;
    if (!entry.mainFrameId || !meta.frameId || meta.frameId !== entry.mainFrameId) return false;
    if (meta.docGeneration !== entry.docGeneration) return false;
    if (!entry.authorizedContextIds.has(executionContextId)) return false;
    const authOriginNorm = normalizeCdpOrigin(entry.authorizedOrigin);
    const metaOriginNorm = normalizeCdpOrigin(meta.origin);
    if (authOriginNorm && metaOriginNorm && metaOriginNorm !== authOriginNorm) return false;
    if (!entry.rpcNonce || !timingSafeStrEqual(parsed?.nonce, entry.rpcNonce)) return false;
    return true;
  }

  async _captureHtmlViewport(req, caller) {
    const fallback = { ok: false, fallback: true };
    const { entry, callCtxId, callAuthGen, callDocGen } = caller || {};
    const live = () => entry?.authorized && !entry.session?.closed && entry.docGeneration === callDocGen &&
      entry.authGeneration === callAuthGen && entry.authorizedContextIds?.has(callCtxId);
    const mount = this.htmlPreviewService.lookupMount(req.mountId);
    const c = req.clip;
    if (!live() || !mount || !this.imageBoardService || !c ||
        ![c.x,c.y,c.width,c.height].every(Number.isFinite) || c.width <= 0 || c.height <= 0 ||
        c.width * c.height > 16000000 || c.width > 8192 || c.height > 8192) return fallback;
    try {
      // Identify a single preview by its approved mount AND visible clip.
      // Coarse hit testing rejects covered previews; this is not an occlusion proof.
      const url = this.getMediaBaseUrl?.() || '';
      const geometry = await entry.session.send('Runtime.evaluate', {
        contextId: callCtxId, returnByValue: true,
        expression: `(() => {
          const origin = ${safeJson(url)}, prefix = ${safeJson('/api/html/mount/' + mount.mountId + '/')};
          const req = ${safeJson({ x: c.x, y: c.y, width: c.width, height: c.height })};
          const x = Math.ceil(Math.max(0, req.x)), y = Math.ceil(Math.max(0, req.y));
          const right = Math.floor(Math.min(innerWidth, req.x + req.width));
          const bottom = Math.floor(Math.min(innerHeight, req.y + req.height));
          const width = right - x, height = bottom - y;
          if (width < 1 || height < 1) return null;

          let frame = null;
          for (const candidate of document.querySelectorAll('iframe[data-aw-html-frame]')) {
            const r = candidate.getBoundingClientRect();
            let left = r.left, top = r.top, endX = r.right, endY = r.bottom, hidden = false;
            for (let el = candidate; el; el = el.parentElement) {
              const css = getComputedStyle(el);
              if (el.hidden || css.display === 'none' || css.visibility !== 'visible' || Number(css.opacity) <= 0) {
                hidden = true;
                break;
              }
              if (el !== candidate) {
                const bounds = el.getBoundingClientRect();
                if (css.overflowX !== 'visible') { left = Math.max(left, bounds.left); endX = Math.min(endX, bounds.right); }
                if (css.overflowY !== 'visible') { top = Math.max(top, bounds.top); endY = Math.min(endY, bounds.bottom); }
              }
            }
            if (hidden || endX <= left || endY <= top || endX <= x || endY <= y || left >= right || top >= bottom) continue;
            if (frame || left > x || top > y || endX < right || endY < bottom) return null;
            frame = candidate;
          }
          if (!frame || !frame.hasAttribute('sandbox') || frame.sandbox.contains('allow-same-origin')) return null;
          const src = new URL(frame.src, location.href);
          if (src.origin !== origin || !src.pathname.startsWith(prefix)) return null;
          for (const dx of [.02, .5, .98]) for (const dy of [.02, .5, .98]) {
            if (document.elementFromPoint(x + width * dx, y + height * dy) !== frame) return null;
          }
          return { x, y, width, height, sx: scrollX, sy: scrollY };
        })()`,
      });
      const r = geometry?.result?.value;
      if (!r || !live() || ![r.x, r.y, r.width, r.height, r.sx, r.sy].every(Number.isFinite) ||
          r.width < 1 || r.height < 1 || r.width > c.width || r.height > c.height) return fallback;
      const clip = { x: r.x + r.sx, y: r.y + r.sy, width: r.width, height: r.height, scale: 1 };
      const shot=await entry.session.send('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:false});
      if (!shot?.data || !live()) return fallback;
      const saved=await this.imageBoardService.saveCompositeCapture(mount.filePath,{tag:'html',imageBase64:'data:image/png;base64,'+shot.data});
      return saved?.ok ? saved : fallback;
    } catch { return fallback; }
  }

  async _handleRpc(req, caller = null) {
    const { action } = req;
    const cid = String(req.conversationId || 'default').trim() || 'default';
    switch (action) {
      case 'getBoot': {
        const meta = this.updateService
          ? this.updateService.getPluginMeta()
          : { version: '0.0.0', repoUrl: 'https://github.com/Curelove/agy-anchor-wheel', releasesUrl: 'https://github.com/Curelove/agy-anchor-wheel/releases', compatibility: {}, localAntigravity: null };
        const curSettings = this.stateStore.getSettings();
        const cachedConflict = this.conflictScanner?.getCachedResult?.() || null;
        return {
          ok: true,
          version: meta.version,
          repoUrl: meta.repoUrl,
          releasesUrl: meta.releasesUrl,
          compatibility: { ...meta.compatibility, localAntigravity: meta.localAntigravity },
          updateInfo: this.updateService?.getCachedResult?.() || null,
          conflictReport: cachedConflict
            ? {
                ...cachedConflict,
                summary: summarizeConflicts(cachedConflict.items, curSettings.ignoredConflictIds),
                ignoredConflictIds: curSettings.ignoredConflictIds || [],
                mutedConflictToastIds: curSettings.mutedConflictToastIds || [],
              }
            : null,
          ffmpegStatus: this.ffmpegManager?.getStatus?.() || null,
          mediaBaseUrl: this.getMediaBaseUrl?.() || '',
          mediaToken: this.videoService?.mediaToken || '',
          settings: curSettings,
          session: this.stateStore.getSession(cid),
          indexStats: this.backlinkIndex.getStats(),
        };
      }
      case 'getFfmpegStatus':
        if (!this.ffmpegManager) return { ok: false, error: 'FFmpeg manager unavailable' };
        return this.ffmpegManager.getStatus({
          force: req.force === true || req.force === 'true' || req.force === '1',
        });
      case 'downloadFfmpeg':
        if (!this.ffmpegManager) return { ok: false, error: 'FFmpeg manager unavailable' };
        return this.ffmpegManager.startDownload();
      case 'cancelFfmpegDownload':
        if (!this.ffmpegManager) return { ok: false, error: 'FFmpeg manager unavailable' };
        return this.ffmpegManager.cancelDownload();
      case 'removeFfmpeg':
        if (!this.ffmpegManager) return { ok: false, error: 'FFmpeg manager unavailable' };
        return this.ffmpegManager.removeManaged();
      case 'checkUpdate':
        if (!this.updateService) return { ok: false, error: 'Update service unavailable' };
        return this.updateService.checkForUpdates({
          force: req.force === true || req.force === 'true' || req.force === '1',
        });
      case 'getUpdateApplyStatus':
        if (!this.updateService) return { ok: false, error: 'Update service unavailable' };
        return this.updateService.getApplyStatus();
      case 'applyUpdate': {
        if (!this.updateService) return { ok: false, error: 'Update service unavailable' };
        return this.updateService.applyUpdate({
          confirm: req.confirm !== false,
          force: req.force === true || req.force === 'true' || req.force === '1',
        });
      }
      case 'reloadFrontend': {
        const reloadTimer = setTimeout(() => {
          void this._hotReloadSessions();
        }, 80);
        reloadTimer.unref?.();
        return { ok: true };
      }
      case 'ignoreUpdateVersion': {
        const version = String(req.version || '').trim();
        const next = this.stateStore.updateSettings({ ignoredUpdateVersion: version });
        const updateInfo = this.updateService?.getCachedResult?.() || null;
        this.pushSync({ settings: next, updateInfo });
        return { ok: true, settings: next, updateInfo };
      }
      case 'getCompatStatus':
        if (!this.updateService) return { ok: false, error: 'Update service unavailable' };
        return { ok: true, ...this.updateService.getPluginMeta(), cdp: this.getStatus() };
      case 'getConflicts': {
        if (!this.conflictScanner) return { ok: false, error: 'Conflict scanner unavailable' };
        const curSettings = this.stateStore.getSettings();
        const report = await this.conflictScanner.scan({
          force: req.force === true || req.force === 'true' || req.force === '1',
          currentSettings: curSettings,
        });
        return {
          ...report,
          summary: summarizeConflicts(report.items, curSettings.ignoredConflictIds),
          ignoredConflictIds: curSettings.ignoredConflictIds || [],
          mutedConflictToastIds: curSettings.mutedConflictToastIds || [],
        };
      }
      case 'ignoreConflict': {
        const cur = this.stateStore.getSettings();
        const id = String(req.conflictId || '').trim();
        const restoreAll = req.restoreAll === true || req.restoreAll === 'true' || req.restoreAll === '1';
        const muteToastOnly = req.muteToastOnly === true || req.muteToastOnly === 'true' || req.muteToastOnly === '1';
        const ignored = req.ignored !== false && req.ignored !== 'false' && req.ignored !== '0';
        let nextIgnored = sanitizeConflictIdList(cur.ignoredConflictIds || []);
        let nextMuted = sanitizeConflictIdList(cur.mutedConflictToastIds || []);
        if (restoreAll) {
          nextIgnored = [];
          nextMuted = [];
        } else if (id) {
          if (muteToastOnly) {
            nextMuted = ignored
              ? sanitizeConflictIdList([...nextMuted, id])
              : nextMuted.filter((x) => x !== id);
          } else {
            nextIgnored = ignored
              ? sanitizeConflictIdList([...nextIgnored, id])
              : nextIgnored.filter((x) => x !== id);
            if (!ignored) nextMuted = nextMuted.filter((x) => x !== id);
          }
        }
        const next = this.stateStore.updateSettings({
          ignoredConflictIds: nextIgnored,
          mutedConflictToastIds: nextMuted,
        });
        const report = this.conflictScanner
          ? await this.conflictScanner.scan({ force: false, currentSettings: next })
          : { ok: true, items: [], scannedCount: 0, disabledCount: 0, uiInjectingCount: 0 };
        const conflictReport = {
          ...report,
          summary: summarizeConflicts(report.items, next.ignoredConflictIds),
          ignoredConflictIds: next.ignoredConflictIds || [],
          mutedConflictToastIds: next.mutedConflictToastIds || [],
        };
        this.pushSync({ settings: next, conflictReport });
        return { ok: true, settings: next, conflictReport };
      }
      case 'getSession':
        return { ok: true, session: this.stateStore.getSession(cid) };
      case 'sessionOp': {
        const op = String(req.op || '');
        let result = null;
        if (op === 'pinAnchor') result = { session: this.stateStore.pinAnchor(cid, req) };
        else if (op === 'unpinGroup') result = { session: this.stateStore.unpinGroup(cid, req.groupId) };
        else if (op === 'adoptChild') result = this.stateStore.adoptChild(cid, req);
        else if (op === 'touchChild') result = { session: this.stateStore.touchChild(cid, req) };
        else if (op === 'toggleLock') result = { session: this.stateStore.toggleChildLock(cid, req) };
        else if (op === 'removeChild') result = { session: this.stateStore.removeChild(cid, req) };
        else if (op === 'restoreEvicted') result = this.stateStore.restoreEvicted(cid, req);
        else if (op === 'setGroupLimit') result = this.stateStore.setGroupLimit(cid, req);
        else if (op === 'history') {
          result = this.stateStore.navigateHistory(cid, { ...req, action: req.historyAction || req.action });
        } else if (op === 'recordLineage') {
          result = { session: this.stateStore.recordLineage(cid, req) };
        } else {
          return { ok: false, error: `Unknown op: ${op}` };
        }
        if (result?.session) {
          this.pushSync({ conversationId: cid, session: result.session });
        }
        return { ok: true, ...result };
      }
      case 'getNavContext': {
        if (Array.isArray(req.workspaceRoots) && req.workspaceRoots.length) {
          this.backlinkIndex.updateConfig({ workspaceRoots: req.workspaceRoots });
        }
        await this.backlinkIndex.ensureFreshAsync({ maxWaitMs: 220 });
        return {
          ok: true,
          ...buildNavContext({
            stateStore: this.stateStore,
            backlinkIndex: this.backlinkIndex,
            conversationId: cid,
            activePath: req.path || req.activePath || '',
            activeIsDirectory: Boolean(req.isDirectory),
            openTabs: Array.isArray(req.openTabs) ? req.openTabs : [],
            scopeOverride: req.scope || '',
          }),
        };
      }
      case 'listDir': {
        const settings = this.stateStore.getSettings();
        const listing = listDirectoryDirectFiles(req.path || '', {
          maxFiles: req.maxFiles,
          includeStats: req.includeStats !== false,
        });
        if (!listing.ok) return listing;
        const files = listing.files.map((f) => {
          const cls = classifyFile(f.path, settings.categoryRules, false);
          return {
            ...f,
            title: f.name,
            ext: cls.ext,
            isDirectory: false,
            categoryId: cls.id,
            categoryLabel: cls.label,
          };
        });
        return {
          ok: true,
          isDirectory: true,
          path: listing.dirPath,
          key: listing.key,
          title: listing.title,
          files,
          totalFiles: listing.totalFiles,
          skippedSubdirCount: listing.skippedSubdirCount,
          truncated: listing.truncated,
          maxFiles: listing.maxFiles,
        };
      }
      case 'getPreview': {
        if (!this.previewService) {
          return { ok: false, error: 'Preview service unavailable' };
        }
        const animated =
          typeof req.animated === 'boolean' ? req.animated : this.stateStore.getSettings().videoPreviewAnimated !== false;
        return this.previewService.getPreview(req.path || '', { animated });
      }
      case 'updateSettings': {
        const next = this.stateStore.updateSettings(req.settings || {});
        const cfgChanged = this.backlinkIndex.updateConfig({
          extraScanDirs: next.extraScanDirs,
          scanWorkspace: next.scanWorkspace,
          scanArtifacts: next.scanArtifacts,
        });
        if (cfgChanged) {
          this.backlinkIndex.scheduleBackgroundRescan({ force: false });
        }
        const updateInfo = this.updateService?.getCachedResult?.() || null;
        this.pushSync({ settings: next, updateInfo });
        return { ok: true, settings: next, updateInfo };
      }
      case 'getBacklinks': {
        if (Array.isArray(req.workspaceRoots) && req.workspaceRoots.length) {
          this.backlinkIndex.updateConfig({ workspaceRoots: req.workspaceRoots });
        }
        await this.backlinkIndex.ensureFreshAsync({ maxWaitMs: 220 });
        return { ok: true, ...this.backlinkIndex.getLinksForFile(req.path || '') };
      }
      case 'rescanIndex': {
        if (Array.isArray(req.workspaceRoots) && req.workspaceRoots.length) {
          this.backlinkIndex.updateConfig({ workspaceRoots: req.workspaceRoots });
        }
        return { ok: true, stats: await this.backlinkIndex.rescanAsync({ force: Boolean(req.force) }) };
      }
      case 'inspectEncoding':
        return inspectFileEncoding(req.path, { overrideEncoding: req.encoding || '', maxBytes: 256 * 1024 });
      case 'readFile':
        return inspectFileEncoding(req.path, { overrideEncoding: req.encoding || '', maxBytes: 4 * 1024 * 1024 });
      case 'convertUtf8':
        if (req.confirm !== true) return { ok: false, error: 'Explicit confirm required' };
        return convertFileToUtf8(req.path, req.encoding || '');
      case 'openForEdit':
        if (!this.editService) return { ok: false, error: 'Edit service unavailable' };
        return this.editService.openForEdit(req.path || '');
      case 'saveEditedFile': {
        if (!this.editService) return { ok: false, error: 'Edit service unavailable' };
        const res = this.editService.saveEditedFile({
          path: req.path || '',
          sessionId: req.sessionId || '',
          content: req.content ?? '',
          baseMtimeMs: req.baseMtimeMs,
          forceSave: Boolean(req.forceSave),
          forceOverwrite: Boolean(req.forceOverwrite),
        });
        if (res?.ok && /\.(?:md|mdx|markdown)$/i.test(res.path || '')) {
          this.backlinkIndex?.scheduleBackgroundRescan?.({ force: false });
        }
        return res;
      }
      case 'getEditHistory':
        if (!this.editService) return { ok: false, error: 'Edit service unavailable' };
        return this.editService.getEditHistory({ path: req.path || '', limit: req.limit || 20 });
      case 'renderDocument': {
        const targetPath = req.path || '';
        const wsRoots = Array.isArray(req.workspaceRoots) ? req.workspaceRoots : [];
        if (/\.(?:md|mdx|markdown)$/i.test(targetPath)) {
          if (wsRoots.length) this.backlinkIndex.updateConfig({ workspaceRoots: wsRoots });
          await this.backlinkIndex.ensureFreshAsync({ maxWaitMs: 120 });
        }
        return renderDocument(targetPath, {
          snippetOnly: Boolean(req.snippetOnly),
          backlinkIndex: this.backlinkIndex,
          workspaceRoots: wsRoots,
        });
      }
      case 'resolveMdRef': {
        const wsRoots = Array.isArray(req.workspaceRoots) ? req.workspaceRoots : [];
        if (wsRoots.length) this.backlinkIndex.updateConfig({ workspaceRoots: wsRoots });
        this.backlinkIndex.scheduleBackgroundRescan({ force: false });
        const ref = this.backlinkIndex.resolveReference(req.sourcePath || '', req.rawTarget || '', {
          kind: req.kind || 'inline_path',
          label: req.label || '',
          workspaceRoots: wsRoots,
        });
        return { ok: true, ref };
      }
      case 'renderSlidesHiRes':
        return renderSlidesWithLocalEngine(req.path || '', {
          dataDir: this.stateStore?.dataDir,
          dryRun: Boolean(req.dryRun),
        });
      case 'probeVideo':
      case 'probeMedia': {
        if (!this.videoService) return { ok: false, error: 'Video service unavailable' };
        const quality = req.quality || this.stateStore.getSettings().mediaPreviewQuality || 'balanced';
        return this.videoService.inspectMediaCompatibility(req.path || '', { quality });
      }
      case 'prepareVideo':
      case 'prepareMedia': {
        if (!this.videoService) return { ok: false, error: 'Video service unavailable' };
        const targetPath = req.path || '';
        const isAud = isAudioFilePath(targetPath);
        const quality = req.quality || this.stateStore.getSettings().mediaPreviewQuality || 'balanced';
        const cachedPoster =
          !isAud && this.previewService?.getCachedVideoPosterDataUrl
            ? this.previewService.getCachedVideoPosterDataUrl(targetPath)
            : '';
        const res = await this.videoService.prepareMedia(targetPath, {
          mediaBaseUrl: this.getMediaBaseUrl?.() || '',
          posterDataUrl: String(cachedPoster || ''),
          quality,
        });
        if (!isAud && res?.ok && !res.posterDataUrl && this.previewService) {
          const hasAlpha = Boolean(res.hasAlpha || res.videoMeta?.hasAlpha);
          if (!res.ready) {
            // Transcode/remux pending: fetch fast single-keyframe poster for the preparing screen
            let posterTimer = null;
            try {
              const posterDataUrl = await Promise.race([
                this.previewService.getVideoPosterDataUrl(targetPath, { hasAlpha }),
                new Promise((r) => {
                  posterTimer = setTimeout(() => r(''), 1200);
                  posterTimer.unref?.();
                }),
              ]);
              if (posterDataUrl) res.posterDataUrl = String(posterDataUrl);
            } catch {} finally {
              if (posterTimer) clearTimeout(posterTimer);
            }
          } else {
            // Direct/cached playable video: return immediately so <video> GPU-decodes frame 0 with zero poster wait!
            const warmTimer = setTimeout(() => {
              void this.previewService?.getVideoPosterDataUrl?.(targetPath, { hasAlpha }).catch(() => {});
            }, 600);
            warmTimer.unref?.();
          }
        }
        return res;
      }
      case 'getMediaWaveform': {
        if (!this.videoService) return { ok: false, error: 'Video service unavailable' };
        const quality = req.quality || this.stateStore.getSettings().mediaPreviewQuality || 'balanced';
        return this.videoService.getWaveform(req.path || '', {
          buckets: Number(req.buckets) || 0,
          quality,
        });
      }
      case 'getVideoSprite': {
        if (!this.videoService) return { ok: false, error: 'Video service unavailable' };
        const quality = req.quality || this.stateStore.getSettings().mediaPreviewQuality || 'balanced';
        return this.videoService.getVideoSprite(req.path || '', {
          mediaBaseUrl: this.getMediaBaseUrl?.() || '',
          quality,
        });
      }
      case 'captureVideoFrame': {
        if (!this.videoService) return { ok: false, error: 'Video service unavailable' };
        return this.videoService.captureVideoFrame(req.path || '', {
          timeSec: Number(req.timeSec || 0),
          saveToCache: req.saveToCache !== false,
          pngBase64: typeof req.pngBase64 === 'string' ? req.pngBase64 : '',
          imageBase64: typeof req.imageBase64 === 'string' ? req.imageBase64 : '',
          tag: typeof req.tag === 'string' ? req.tag : '',
        });
      }
      case 'detectVideoCuts': {
        if (!this.cutDetectorService) return { ok: false, error: 'Cut detector service unavailable' };
        return this.cutDetectorService.detectSceneCuts(req.path || '', {
          sensitivity: req.sensitivity || 'standard',
          threshold: req.threshold ?? null,
          minIntervalSec: req.minIntervalSec !== undefined ? Number(req.minIntervalSec) : 0.25,
          rangeStartSec: req.rangeStartSec !== undefined && req.rangeStartSec !== null && req.rangeStartSec !== '' ? Number(req.rangeStartSec) : null,
          rangeEndSec: req.rangeEndSec !== undefined && req.rangeEndSec !== null && req.rangeEndSec !== '' ? Number(req.rangeEndSec) : null,
          force: req.force === true || req.force === 'true' || req.force === '1',
        });
      }
      case 'cancelVideoCuts': {
        if (!this.cutDetectorService) return { ok: false, error: 'Cut detector service unavailable' };
        return this.cutDetectorService.cancelCutDetection(req.path || '');
      }
      case 'getCutFrameStrip': {
        if (!this.cutDetectorService) return { ok: false, error: 'Cut detector service unavailable' };
        return this.cutDetectorService.extractCutFrameStrip(req.path || '', {
          centerTimeSec: Number(req.centerTimeSec ?? req.timeSec ?? 0),
          radius: Number(req.radius ?? 3),
          fpsHint: Number(req.fpsHint ?? req.fps ?? 0),
          thumbWidth: Number(req.thumbWidth ?? 220),
          saveComposite: req.saveComposite === true || req.saveComposite === 'true' || req.saveComposite === '1',
        });
      }
      case 'prepareHtmlPreview':
        return this.htmlPreviewService.prepareHtmlPreview(req.path || '', {
          workspaceRoots: this.backlinkIndex?.workspaceRoots || [], mediaBaseUrl: this.getMediaBaseUrl?.() || '',
        });
      case 'captureHtmlViewport':
        return this._captureHtmlViewport(req, caller);
      case 'getBoardCardPreview':
        return this.imageBoardService?.getCardPreview(req.path || '', {
          isDirectory: req.isDirectory === true, mediaBaseUrl: this.getMediaBaseUrl?.() || '',
        }) || { ok: false };
      case 'getImageBoard': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        const wsRoots = Array.isArray(req.workspaceRoots) ? req.workspaceRoots : [];
        return this.imageBoardService.resolveBoard(req.path || '', {
          sourceType: req.sourceType || 'auto',
          workspaceRoots: wsRoots,
          maxImages: req.maxImages !== undefined ? Number(req.maxImages) : 200,
          mediaBaseUrl: this.getMediaBaseUrl?.() || '',
          includeAllFiles: req.includeAllFiles === true,
          includeSiblings:
            req.includeSiblings === true ||
            req.includeSiblings === 'true' ||
            req.includeSiblings === '1' ||
            req.includeSiblings === 1,
        });
      }
      case 'saveImageBoardLayout': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        return this.imageBoardService.saveLayout(req.sourcePath || req.path || '', {
          sourceType: req.sourceType || 'auto',
          viewport: req.viewport && typeof req.viewport === 'object' ? req.viewport : null,
          items: req.items !== undefined ? req.items : {},
          extraItems: Array.isArray(req.extraItems) ? req.extraItems : undefined,
          removedKeys: Array.isArray(req.removedKeys) ? req.removedKeys : undefined,
          prefs: req.prefs && typeof req.prefs === 'object' ? req.prefs : undefined,
        });
      }
      case 'resetImageBoardLayout': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        return this.imageBoardService.resetLayout(req.sourcePath || req.path || '', {
          sourceType: req.sourceType || 'auto',
        });
      }
      case 'resolveImageBoardItem': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        return this.imageBoardService.resolveItemOrFolder(req.input || req.path || '', {
          asFolderCard: req.asFolderCard === true,
          maxImages: req.maxImages !== undefined ? Number(req.maxImages) : 60,
          mediaBaseUrl: this.getMediaBaseUrl?.() || '',
        });
      }
      case 'importImageBoardDrop': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        return this.imageBoardService.importDroppedFile({
          dataBase64:
            typeof req.dataBase64 === 'string'
              ? req.dataBase64
              : typeof req.imageBase64 === 'string'
              ? req.imageBase64
              : '',
          fileName: typeof req.fileName === 'string' ? req.fileName : '',
          mediaBaseUrl: this.getMediaBaseUrl?.() || '',
        });
      }
      case 'getImageBoardThumb': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        return this.imageBoardService.getImageThumb(req.path || '', {
          width: Number(req.width ?? 320),
        });
      }
      case 'saveImageBoardCapture': {
        if (!this.imageBoardService) return { ok: false, error: 'Image board service unavailable' };
        return this.imageBoardService.saveCompositeCapture(req.sourcePath || req.path || '', {
          imageBase64:
            typeof req.imageBase64 === 'string'
              ? req.imageBase64
              : typeof req.pngBase64 === 'string'
              ? req.pngBase64
              : '',
          tag: typeof req.tag === 'string' ? req.tag : 'board',
        });
      }
      case 'readMediaBlob': {
        if (!this.videoService) return { ok: false, error: 'Video service unavailable' };
        const quality = req.quality || this.stateStore.getSettings().mediaPreviewQuality || 'balanced';
        return this.videoService.readMediaBlob(req.path || '', { mode: req.mode || '', quality });
      }
      case 'logMediaDiag': {
        const clean = (v, max = 160) =>
          String(v ?? '')
            .replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ')
            .replace(/\?[^\s"']*/g, '?<redacted>')
            .trim()
            .slice(0, max);
        console.error(
          `[anchor-wheel:media-diag] reason=${clean(req.reason, 48)} file=${clean(path.basename(String(req.path || '')), 80)} rs=${Number(req.readyState || 0)} ns=${Number(req.networkState || 0)} err=${Number(req.errorCode || 0)} errMsg="${clean(req.errorMessage, 120)}" http=${clean(req.httpProbe, 64)} corsOff=${Boolean(req.crossOriginDegraded)} origin=${clean(req.origin, 80)} host=${clean(req.streamHost, 64)}`
        );
        return { ok: true };
      }
      case 'loadMediaAnnotations':
        if (!this.annotationStore) return { ok: false, error: 'Annotation store unavailable' };
        return this.annotationStore.loadForFile(req.path || '', { mediaKind: req.mediaKind || '' });
      case 'saveMediaAnnotations':
        if (!this.annotationStore) return { ok: false, error: 'Annotation store unavailable' };
        return this.annotationStore.saveForFile(req.path || '', {
          mediaKind: req.mediaKind || 'video',
          annotations: Array.isArray(req.annotations) ? req.annotations : [],
          nextSeq: Number(req.nextSeq || 1),
        });
      case 'listMediaAnnotations':
        if (!this.annotationStore) return { ok: false, error: 'Annotation store unavailable' };
        return this.annotationStore.listRecords({
          checkExists: req.checkExists !== false,
          mediaKind: req.mediaKind || '',
        });
      case 'relinkMediaAnnotations':
        if (!this.annotationStore) return { ok: false, error: 'Annotation store unavailable' };
        return this.annotationStore.relinkRecord(req.recordId || '', req.targetPath || '', {
          mode: req.mode === 'copy' ? 'copy' : 'move',
        });
      case 'deleteMediaAnnotations':
        if (!this.annotationStore) return { ok: false, error: 'Annotation store unavailable' };
        return this.annotationStore.deleteRecord(req.recordId || '');
      case 'pruneMissingMediaAnnotations':
        if (!this.annotationStore) return { ok: false, error: 'Annotation store unavailable' };
        return this.annotationStore.pruneMissingRecords();
      case 'openExternal':
        return openExternalDocument(req.path || '', { dryRun: Boolean(req.dryRun) });
      case 'revealInExplorer':
        return revealInSystemExplorer(req.path || '', {
          preferDirectory: Boolean(req.preferDirectory),
          dryRun: Boolean(req.dryRun),
        });
      case 'searchConversationFiles':
        if (!this.conversationFileSearch) return { ok: false, error: 'Conversation file search unavailable' };
        return this.conversationFileSearch.search({
          category: req.category || 'all',
          extensions: req.extensions || req.ext || '',
          onlyExisting:
            req.onlyExisting !== undefined && req.onlyExisting !== ''
              ? !(req.onlyExisting === false || req.onlyExisting === 'false' || req.onlyExisting === '0')
              : undefined,
          workspace: req.workspace || '',
          timeRange: req.timeRange || 'all',
          query: req.query || req.q || '',
          sortBy: req.sortBy || 'recent',
          limit: req.limit || 120,
          refresh: req.refresh === true || req.refresh === 'true' || req.refresh === '1',
        });
      default:
        return { ok: false, error: `Unknown action: ${action}` };
    }
  }

  async _verifyWorkbenchIdentity(entry, fallbackUrl = '') {
    if (!entry || !entry.mainFrameId || entry.session.closed) {
      return { ok: false, reason: 'no_main_frame' };
    }
    const world = await entry.session
      .send('Page.createIsolatedWorld', {
        frameId: entry.mainFrameId,
        worldName: AW_PROBE_WORLD,
      })
      .catch(() => null);
    if (!world || typeof world.executionContextId !== 'number') {
      return { ok: false, reason: 'isolated_world_failed' };
    }
    const probeRes = await entry.session
      .send('Runtime.evaluate', {
        contextId: world.executionContextId,
        returnByValue: true,
        awaitPromise: false,
        expression: `(() => {
          const href = String(location.href || '');
          const origin = String(location.origin || '');
          const hasLandmark = Boolean(document.querySelector(
            '[data-testid="aux-pane-split"], [data-testid="side-panel-split"], ' +
            '[data-testid="agent-input-box"], [data-testid="conversation-view"], ' +
            '[data-testid="sidebar-toggle"], [data-testid="conversation-row-sidebar"], ' +
            '[data-testid="sidebar-search-button"], .agy-aux-tab, .agy-layout-vars, .monaco-workbench'
          ));
          return { href, origin, hasLandmark };
        })()`,
      })
      .catch(() => null);
    const val = probeRes?.result?.value;
    if (!val || typeof val.href !== 'string' || !val.href.trim()) {
      return { ok: false, reason: 'probe_eval_failed' };
    }
    const liveHref = val.href.trim();
    const urlCheck = isEligibleAntigravityUrl(liveHref);
    if (!urlCheck.eligible) {
      return { ok: false, reason: 'ineligible_live_url', href: liveHref };
    }
    if (urlCheck.requiresDomVerification && !val.hasLandmark) {
      return { ok: false, reason: 'missing_workbench_landmark', href: liveHref };
    }
    return {
      ok: true,
      href: liveHref,
      origin: normalizeCdpOrigin(val.origin) || normalizeCdpOrigin(urlCheck.origin) || '',
    };
  }

  _findCurrentMainDefaultContextId(entry) {
    let best = null;
    for (const [ctxId, meta] of entry.contextFrames.entries()) {
      if (
        meta &&
        meta.isDefault === true &&
        (!meta.type || meta.type === 'default') &&
        meta.frameId === entry.mainFrameId &&
        meta.docGeneration === entry.docGeneration
      ) {
        best = ctxId;
      }
    }
    return best;
  }

  async _authorizeEntry(entry, targetUrl = '') {
    if (!entry || entry.session.closed) return false;
    const docGen = entry.docGeneration;
    const authGen = entry.authGeneration;
    const identity = await this._verifyWorkbenchIdentity(entry, targetUrl);
    entry.lastAuthReason = identity.ok ? '' : String(identity.reason || 'verify_failed');
    if (!identity.ok || entry.session.closed || entry.docGeneration !== docGen || entry.authGeneration !== authGen) {
      return false;
    }

    const mainCtxId = this._findCurrentMainDefaultContextId(entry);
    if (mainCtxId === null) {
      entry.lastAuthReason = 'no_main_context';
      return false;
    }

    const bindingName = `__aw_rpc_${crypto.randomBytes(12).toString('hex')}`;
    const resolveName = `__aw_res_${crypto.randomBytes(12).toString('hex')}`;
    const rpcNonce = crypto.randomBytes(24).toString('hex');

    await entry.session.send('Runtime.addBinding', { name: bindingName });
    if (entry.session.closed || entry.docGeneration !== docGen || entry.authGeneration !== authGen) {
      await entry.session.send('Runtime.removeBinding', { name: bindingName }).catch(() => {});
      return false;
    }

    const { bundle, fingerprint } = this.computeBundle({ bindingName, resolveName, rpcNonce });
    this.lastSourceFingerprint = fingerprint;

    // Authorize right before evaluating so immediate boot RPCs inside the same document generation succeed
    entry.bindingName = bindingName;
    entry.resolveName = resolveName;
    entry.rpcNonce = rpcNonce;
    entry.authorizedOrigin = identity.origin;
    entry.authorizedUrl = identity.href;
    entry.authorizedContextIds.clear();
    entry.authorizedContextIds.add(mainCtxId);
    entry.authorized = true;

    const evalRes = await entry.session
      .send('Runtime.evaluate', {
        expression: bundle,
        contextId: mainCtxId,
        returnByValue: false,
        awaitPromise: false,
      })
      .catch((err) => ({ exceptionDetails: { text: String(err?.message || err) } }));

    if (evalRes?.exceptionDetails || entry.session.closed || entry.docGeneration !== docGen || entry.authGeneration !== authGen) {
      if (evalRes?.exceptionDetails) {
        entry.lastAuthReason = 'bundle_exception';
        console.error(
          '[anchor-wheel] cdp inject exception:',
          evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || 'unknown'
        );
      }
      this._revokeEntry(entry, { removeBinding: true });
      return false;
    }
    return true;
  }

  async _attachTarget(target, expectedEpoch = null) {
    if (this._stopped || (expectedEpoch !== null && expectedEpoch !== (this._lifecycleEpoch || 0))) return false;
    const session = await MiniCdpSession.connect(target.webSocketDebuggerUrl);
    if (this._stopped || (expectedEpoch !== null && expectedEpoch !== (this._lifecycleEpoch || 0))) {
      try { session.close(); } catch {}
      return false;
    }
    const entry = {
      id: target.id,
      session,
      mainFrameId: null,
      docGeneration: 1,
      authGeneration: 1,
      authorized: false,
      authorizedOrigin: '',
      authorizedUrl: '',
      authorizedContextIds: new Set(),
      bindingName: '',
      resolveName: '',
      rpcNonce: '',
      contextFrames: new Map(),
      reauthTimer: null,
      pendingReauthUrl: '',
    };

    session.onClose = () => {
      this._revokeEntry(entry, { removeBinding: false, advanceDocGeneration: true });
      if (this.sessions.get(target.id) === entry) {
        this.sessions.delete(target.id);
      }
    };

    session.on('Runtime.executionContextCreated', (params) => {
      const ctx = params?.context;
      if (ctx && typeof ctx.id === 'number') {
        entry.contextFrames.set(ctx.id, {
          frameId: ctx.auxData?.frameId || '',
          isDefault: ctx.auxData?.isDefault === true,
          type: ctx.auxData?.type || 'default',
          origin: String(ctx.origin || ''),
          docGeneration: entry.docGeneration,
        });
      }
    });
    session.on('Runtime.executionContextDestroyed', (params) => {
      if (typeof params?.executionContextId === 'number') {
        entry.contextFrames.delete(params.executionContextId);
        entry.authorizedContextIds.delete(params.executionContextId);
      }
    });
    session.on('Runtime.executionContextsCleared', () => {
      entry.contextFrames.clear();
      entry.authorizedContextIds.clear();
    });

    const triggerPendingReauth = (isFinalAttempt = false) => {
      if (!entry.pendingReauthUrl || entry.session.closed) return;
      const urlToAuth = entry.pendingReauthUrl;
      const genAtSchedule = entry.docGeneration;
      entry.pendingReauthUrl = '';
      if (entry.reauthTimer) {
        clearTimeout(entry.reauthTimer);
        entry.reauthTimer = null;
      }
      void (async () => {
        const ok = await this._authorizeEntry(entry, urlToAuth);
        if (!ok && entry.docGeneration === genAtSchedule && !entry.session.closed) {
          // If the workbench DOM is still hydrating at domContentEventFired, retry once instead of killing the session
          if (!isFinalAttempt && entry.lastAuthReason === 'missing_workbench_landmark') {
            entry.pendingReauthUrl = urlToAuth;
            entry.reauthTimer = setTimeout(() => triggerPendingReauth(true), 1200);
            entry.reauthTimer.unref?.();
            return;
          }
          this._revokeEntry(entry, { removeBinding: true });
          try { entry.session.close(); } catch {}
          if (this.sessions.get(entry.id) === entry) {
            this.sessions.delete(entry.id);
          }
        }
      })();
    };

    session.on('Page.frameNavigated', (params) => {
      if (params?.frame && !params.frame.parentId && params.frame.id) {
        entry.mainFrameId = params.frame.id;
        // Immediately revoke prior document authorization & advance document generation
        this._revokeEntry(entry, { removeBinding: true, advanceDocGeneration: true });
        const navUrl = String(params.frame.url || '').trim();
        const urlCheck = isEligibleAntigravityUrl(navUrl);
        if (!urlCheck.eligible) {
          try { session.close(); } catch {}
          if (this.sessions.get(entry.id) === entry) {
            this.sessions.delete(entry.id);
          }
          return;
        }
        entry.pendingReauthUrl = navUrl;
        entry.reauthTimer = setTimeout(() => triggerPendingReauth(false), 400);
        entry.reauthTimer.unref?.();
      }
    });
    session.on('Page.domContentEventFired', () => triggerPendingReauth(false));
    session.on('Page.loadEventFired', () => triggerPendingReauth(true));

    session.on('Runtime.bindingCalled', async (params) => {
      if (!params || !entry.authorized || !entry.bindingName || params.name !== entry.bindingName) return;
      let parsed;
      try {
        parsed = JSON.parse(params.payload || '{}');
      } catch {
        return;
      }
      const callCtxId = params.executionContextId;
      const callDocGen = entry.docGeneration;
      const callAuthGen = entry.authGeneration;
      const callResolveName = entry.resolveName;
      if (!this._isTrustedMainFrameCall(entry, callCtxId, parsed)) return;
      const { id } = parsed;
      let res;
      try {
        res = await this._handleRpc(parsed, { entry, callCtxId, callAuthGen, callDocGen });
      } catch (err) {
        res = { ok: false, error: String(err?.message || err) };
      }
      // Deliver async RPC reply ONLY if the exact document & authorization generation and context are still valid
      if (
        id !== undefined &&
        !session.closed &&
        entry.authorized &&
        entry.docGeneration === callDocGen &&
        entry.authGeneration === callAuthGen &&
        entry.resolveName === callResolveName &&
        entry.authorizedContextIds.has(callCtxId) &&
        entry.contextFrames.has(callCtxId)
      ) {
        await session
          .send('Runtime.evaluate', {
            expression: `window[${safeJson(callResolveName)}]?.(${safeJson(id)}, ${safeJson(res)})`,
            contextId: callCtxId,
            returnByValue: false,
          })
          .catch(() => {});
      }
    });

    try {
      await session.send('Page.enable');
      await session.send('Runtime.enable');

      const frameTree = await session.send('Page.getFrameTree').catch(() => null);
      if (frameTree?.frameTree?.frame?.id) {
        entry.mainFrameId = frameTree.frameTree.frame.id;
      }

      const ok = await this._authorizeEntry(entry, target.url);
      if (this._stopped || (expectedEpoch !== null && expectedEpoch !== (this._lifecycleEpoch || 0))) {
        this._revokeEntry(entry, { removeBinding: true });
        try { session.close(); } catch {}
        return false;
      }
      if (!ok) {
        const cooldownMs =
          entry.lastAuthReason === 'missing_workbench_landmark'
            ? HYDRATING_TARGET_COOLDOWN_MS
            : REJECTED_TARGET_COOLDOWN_MS;
        this._revokeEntry(entry, { removeBinding: true });
        session.close();
        this.rejectedTargets.set(target.id, { url: String(target.url || ''), at: Date.now(), cooldownMs });
        return false;
      }

      this.rejectedTargets.delete(target.id);
      this.sessions.set(target.id, entry);
      return true;
    } catch (err) {
      this._revokeEntry(entry, { removeBinding: true });
      try { session.close(); } catch {}
      throw err;
    }
  }

  async _hotReloadSessions() {
    for (const entry of this.sessions.values()) {
      if (!entry.authorized || entry.session.closed) continue;
      const url = entry.authorizedUrl || '';
      this._revokeEntry(entry, { removeBinding: true });
      const ok = await this._authorizeEntry(entry, url);
      if (!ok && !entry.session.closed) {
        try { entry.session.close(); } catch {}
        if (this.sessions.get(entry.id) === entry) {
          this.sessions.delete(entry.id);
        }
      }
    }
  }

  async tick() {
    if (this.tickInFlight || this._stopped) return;
    const myEpoch = this._lifecycleEpoch || 0;
    this.tickInFlight = true;
    try {
      const port = readDevToolsPort(this.portFilePath);
      if (!port) {
        this.currentPort = null;
        this.lastError = 'DevToolsActivePort not found';
        return;
      }
      this.currentPort = port;
      let pages;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
          redirect: 'error',
          signal: AbortSignal.timeout(2000),
        });
        if (!res.ok) {
          this.lastError = `Port ${port} returned HTTP ${res.status}`;
          return;
        }
        pages = await res.json();
      } catch {
        this.lastError = `Port ${port} unreachable`;
        return;
      }
      if (this._stopped || myEpoch !== (this._lifecycleEpoch || 0)) return;

      const eligible = (Array.isArray(pages) ? pages.slice(0, MAX_DISCOVERED_TARGETS) : []).filter((t) =>
        isEligibleAntigravityTarget(t, port)
      );
      const eligibleIds = new Set(eligible.map((t) => t.id));
      for (const [id, entry] of this.sessions.entries()) {
        if (!eligibleIds.has(id)) {
          this._revokeEntry(entry, { removeBinding: true });
          try { entry.session.close(); } catch {}
          this.sessions.delete(id);
        }
      }

      const now = Date.now();
      for (const target of eligible) {
        if (this._stopped || myEpoch !== (this._lifecycleEpoch || 0)) return;
        if (this.sessions.has(target.id)) continue;
        const rej = this.rejectedTargets.get(target.id);
        const cooldownMs = Number(rej?.cooldownMs || REJECTED_TARGET_COOLDOWN_MS);
        if (rej && rej.url === String(target.url || '') && now - rej.at < cooldownMs) {
          continue;
        }
        try {
          const attached = await this._attachTarget(target, myEpoch);
          if (attached) this.lastError = '';
        } catch (err) {
          this.lastError = String(err?.message || err);
        }
      }

      // Lightweight stat-only fingerprint check: zero disk reads unless source files actually changed
      if (this.sessions.size > 0) {
        const fp = this.computeSourceFingerprint();
        if (fp !== this.lastSourceFingerprint) {
          this.lastSourceFingerprint = fp;
          await this._hotReloadSessions();
        }
      }
    } finally {
      this.tickInFlight = false;
    }
  }
}
