import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AnnotationStore } from './backend/annotation_store.mjs';
import { BacklinkIndex } from './backend/backlink_index.mjs';
import { ConflictScanner, summarizeConflicts } from './backend/conflict_scanner.mjs';
import { HtmlPreviewService } from './backend/html_preview_service.mjs';
import { ImageBoardService } from './backend/image_board_service.mjs';
import { ConversationFileSearchService } from './backend/conversation_file_search.mjs';
import { CutDetectorService } from './backend/cut_detector_service.mjs';
import { EditService } from './backend/edit_service.mjs';
import { FfmpegManager } from './backend/ffmpeg_manager.mjs';
import { createRouterHandlers } from './backend/http_router.mjs';
import { PreviewService } from './backend/preview_service.mjs';
import { normalizeFilePath } from './backend/security.mjs';
import { StateStore } from './backend/state_store.mjs';
import { UpdateService } from './backend/update_service.mjs';
import { VideoService } from './backend/video_service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');

async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch {
    const globalSdk = path.join(os.homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'index.mjs');
    return await import(pathToFileUrlStr(globalSdk));
  }
}

function pathToFileUrlStr(p) {
  return pathToFileURL(path.resolve(String(p))).href;
}

export function parseCliArgs(argv) {
  const args = {
    standalone: argv.includes('--standalone'),
    noCdp: argv.includes('--no-cdp'),
    port: 0,
    dataDir: '',
    workspaceRoots: [],
    brainDir: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && argv[i + 1]) args.port = Number(argv[++i]) || 0;
    else if (a.startsWith('--port=')) args.port = Number(a.slice(7)) || 0;
    else if (a === '--data-dir' && argv[i + 1]) args.dataDir = argv[++i];
    else if (a.startsWith('--data-dir=')) args.dataDir = a.slice(11);
    else if (a === '--workspace' && argv[i + 1]) args.workspaceRoots.push(normalizeFilePath(argv[++i]));
    else if (a.startsWith('--workspace=')) args.workspaceRoots.push(normalizeFilePath(a.slice(12)));
    else if (a === '--brain-dir' && argv[i + 1]) args.brainDir = normalizeFilePath(argv[++i]);
    else if (a.startsWith('--brain-dir=')) args.brainDir = normalizeFilePath(a.slice(12));
  }
  return args;
}

const MAX_REQUEST_BODY_BYTES = 8 * 1024 * 1024;
const FORBIDDEN_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isAllowedLoopbackHost(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return false;
  const m = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/.exec(raw);
  if (!m) return false;
  if (m[1]) {
    const p = Number(m[1]);
    if (!Number.isInteger(p) || p <= 0 || p > 65535) return false;
  }
  return true;
}

function timingSafeTokenEqual(provided, expected) {
  const a = String(provided || '');
  const b = String(expected || '');
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isLoopbackHttpOrigin(origin) {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d+))?$/i.exec(String(origin || '').trim());
}

function isTrustedDesktopSchemeOrigin(origin) {
  return /^(?:vscode-file:\/\/vscode-app(?::\d+)?|vscode-webview:\/\/[a-z0-9._:-]+|antigravity(?:-ide)?:\/\/[a-z0-9._:-]+|app:\/\/[a-z0-9._:-]+)$/i.test(
    String(origin || '').trim()
  );
}

function resolveAllowedOrigin(
  req,
  activePort = 0,
  { allowAnyLoopbackPort = false, authorizedOrigins = null } = {}
) {
  const origin = String(req?.headers?.origin || '').trim();
  if (!origin || origin === 'null') return '';
  if (isTrustedDesktopSchemeOrigin(origin)) {
    return origin;
  }
  if (authorizedOrigins && typeof authorizedOrigins.has === 'function' && authorizedOrigins.has(origin)) {
    return origin;
  }
  const m = isLoopbackHttpOrigin(origin);
  if (m) {
    if (allowAnyLoopbackPort || !activePort || Number(m[1] || 0) === Number(activePort)) {
      return origin;
    }
  }
  return '';
}

export function isAllowedRequestOrigin(
  req,
  activePort = 0,
  {
    allowCustomDesktopScheme = false,
    allowTokenAuthenticatedMediaOrigin = false,
    hasValidMediaToken = false,
    allowAnyLoopbackPort = false,
    authorizedOrigins = null,
  } = {}
) {
  const origin = String(req?.headers?.origin || '').trim();
  if (!origin) return true;
  // Unconditionally reject external http(s) internet origins on ALL routes (even if a token is attached)
  if (/^https?:\/\//i.test(origin) && !isLoopbackHttpOrigin(origin)) {
    return false;
  }
  if (resolveAllowedOrigin(req, activePort, { allowAnyLoopbackPort, authorizedOrigins })) {
    return true;
  }
  // Read-only, cookie-less, 192-bit token-authenticated media routes (/api/media/stream, /api/file/raw):
  // Mode 1 Electron workbench pages on `file://` emit `Origin: null` for `<video crossorigin="anonymous">`,
  // and Mode 1/Mode 2 workbench/gateway pages on another loopback port emit `http://localhost:<otherPort>`.
  // Gate these strictly on a valid per-instance mediaToken (including OPTIONS preflight).
  if (allowTokenAuthenticatedMediaOrigin && hasValidMediaToken) {
    if (origin === 'null' || origin === 'file://' || isLoopbackHttpOrigin(origin)) {
      return true;
    }
  }
  if (
    allowCustomDesktopScheme &&
    /^[a-z][a-z0-9+.-]*:\/\/[^\s]+$/i.test(origin) &&
    !/^(?:https?|file|javascript|data|blob):/i.test(origin)
  ) {
    return true;
  }
  return false;
}

function createSafePayloadObject(searchParams, parsedBody = null) {
  const data = Object.create(null);
  if (searchParams) {
    for (const [k, v] of searchParams.entries()) {
      if (!FORBIDDEN_MERGE_KEYS.has(k)) {
        data[k] = v;
      }
    }
  }
  if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
    for (const k of Object.keys(parsedBody)) {
      if (!FORBIDDEN_MERGE_KEYS.has(k)) {
        data[k] = parsedBody[k];
      }
    }
  }
  return data;
}

function applySafeCorsHeaders(
  req,
  res,
  { activePort = 0, skipAllowOrigin = false, allowAnyLoopbackPort = false, authorizedOrigins = null } = {}
) {
  if (!skipAllowOrigin) {
    const allowed = resolveAllowedOrigin(req, activePort, { allowAnyLoopbackPort, authorizedOrigins });
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', allowed);
      res.setHeader('Vary', 'Origin');
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Sidecar-Token, Range, If-Range');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, ETag, Last-Modified');
  res.setHeader('Access-Control-Max-Age', '600');
}

function sanitizeLogField(val, maxLen = 96) {
  return String(val ?? '')
    .replace(/[\x00-\x1f\x7f\u2028\u2029]+/g, ' ')
    .replace(/\?[^\s"']*/g, '?<redacted>')
    .trim()
    .slice(0, maxLen);
}

function handleOptionsPreflight(req, res) {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const isMediaOrRaw = url.pathname === '/api/media/stream' || url.pathname === '/api/file/raw';
    if (isMediaOrRaw && !res.getHeader('Access-Control-Allow-Origin')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    }
    const wantsPna = String(req.headers?.['access-control-request-private-network'] || '').trim().toLowerCase() === 'true';
    const reqMethod = String(req.headers?.['access-control-request-method'] || '').trim().toUpperCase();
    const pnaMethodAllowed = !isMediaOrRaw || !reqMethod || reqMethod === 'GET' || reqMethod === 'HEAD';
    if (wantsPna && (isMediaOrRaw || url.pathname.startsWith('/api/')) && pnaMethodAllowed) {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
  } catch {}
  res.writeHead(204);
  res.end();
}

export function attachCorsAndMediaMiddleware(server, videoService, getActivePort, getAuthorizedOrigins = null, htmlPreviewService = null) {
  if (!server || typeof server.listeners !== 'function') return;
  // Never kill paused loopback <video>/<audio> HTTP 206 streams after Node's 5-minute default requestTimeout
  try { server.requestTimeout = 0; } catch {}
  const existing = server.listeners('request');
  if (!existing.length) return;
  const sidecarUiToken = String(process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '').trim();
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    try {
      const port = typeof getActivePort === 'function' ? getActivePort() : 0;
      if (!isAllowedLoopbackHost(req.headers?.host, port)) {
        if (String(req.url || '').startsWith('/api/media/stream')) {
          console.error(`[anchor-wheel:media] rejected 403 reason=forbidden_host host=${sanitizeLogField(req.headers?.host, 64)}`);
        }
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden Host header' }));
        return;
      }
      let url = null;
      try {
        url = new URL(req.url, `http://127.0.0.1:${port || 80}`);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Malformed request URL' }));
        return;
      }
      const method = String(req.method || '').toUpperCase();
      if ((method === 'GET' || method === 'HEAD') && url.pathname.startsWith('/api/html/mount/') && htmlPreviewService?.handleMount(req, res)) return;
      const isMediaStream = url.pathname === '/api/media/stream';
      const isRawFile = url.pathname === '/api/file/raw';
      const isTokenMedia = isMediaStream || isRawFile;
      const hasValidMediaToken = Boolean(
        isTokenMedia && videoService?.verifyMediaToken?.(url.searchParams.get('token') || '')
      );
      const providedUiTok = String(req.headers['x-sidecar-token'] || url.searchParams.get('token') || '').trim();
      const hasValidSidecarUiToken = Boolean(
        sidecarUiToken && timingSafeTokenEqual(providedUiTok, sidecarUiToken)
      );
      let authorizedOrigins = null;
      if (typeof getAuthorizedOrigins === 'function') {
        try {
          authorizedOrigins = getAuthorizedOrigins();
        } catch (err) {
          console.error('[anchor-wheel] getAuthorizedOrigins failed:', err?.message || err);
          authorizedOrigins = null;
        }
      }
      // Browsers omit custom headers (like X-Sidecar-Token) on CORS OPTIONS preflight; allow loopback HTTP preflights
      // for non-media sidecar APIs while external internet origins remain unconditionally rejected.
      const isLoopbackApiPreflight =
        method === 'OPTIONS' && !isTokenMedia && Boolean(isLoopbackHttpOrigin(req.headers?.origin || ''));
      const allowAnyLoopbackPort =
        (isTokenMedia && hasValidMediaToken) || hasValidSidecarUiToken || isLoopbackApiPreflight;
      if (
        !isAllowedRequestOrigin(req, port, {
          allowCustomDesktopScheme: isTokenMedia,
          allowTokenAuthenticatedMediaOrigin: isTokenMedia,
          hasValidMediaToken,
          allowAnyLoopbackPort,
          authorizedOrigins,
        })
      ) {
        if (isMediaStream) {
          console.error(
            `[anchor-wheel:media] rejected 403 reason=forbidden_origin origin=${sanitizeLogField(req.headers?.origin, 80)} method=${sanitizeLogField(method, 12)} validTok=${hasValidMediaToken}`
          );
        }
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Forbidden Origin header' }));
        return;
      }
      applySafeCorsHeaders(req, res, { activePort: port, allowAnyLoopbackPort, authorizedOrigins });
      if (method === 'OPTIONS') {
        handleOptionsPreflight(req, res);
        return;
      }
      if (videoService && (method === 'GET' || method === 'HEAD')) {
        if (isMediaStream) {
          videoService.handleMediaStreamHttp(req, res, url);
          return;
        }
        if (isRawFile) {
          if (videoService.handleRawFileHttp(req, res, url)) return;
        }
      }
      // Enforce Sidecar UI token on ALL non-media /api/* endpoints (matching sidecar_sdk header + query contract)
      if (sidecarUiToken && url.pathname.startsWith('/api/') && !isTokenMedia) {
        if (!hasValidSidecarUiToken) {
          res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: 'Unauthorized sidecar API request' }));
          return;
        }
      }
      for (const listener of existing) listener.call(server, req, res);
    } catch (err) {
      console.error('[anchor-wheel] sidecar HTTP middleware error:', err?.message || err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Internal sidecar middleware error' }));
      }
    }
  });
}

export async function startServer(options = {}) {
  const dataDir =
    options.dataDir ||
    process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
    path.join(PLUGIN_ROOT, 'data');

  const stateStore = new StateStore(dataDir);
  const annotationStore = new AnnotationStore(dataDir);
  const previewService = new PreviewService(dataDir);
  const videoService = new VideoService(dataDir);
  const cutDetectorService = new CutDetectorService(dataDir, { videoService });
  const editService = new EditService(dataDir);
  let cdpBridge = null;
  const htmlPreviewService = new HtmlPreviewService();
  let imageBoardService = null;
  const pushNativeSync = (payload) => cdpBridge?.pushSync?.(payload);
  const ffmpegManager = new FfmpegManager({
    dataDir,
    ...(options.ffmpegOptions || {}),
    onChanged: (status) => {
      videoService.refreshBinaries();
      previewService.refreshBinaries();
      cutDetectorService.refreshBinaries();
      imageBoardService?.refreshBinaries?.();
      pushNativeSync({ ffmpegStatus: status });
    },
  });
  const updateService = new UpdateService({
    dataDir,
    pluginRoot: PLUGIN_ROOT,
    getIgnoredVersion: () => stateStore.getSettings().ignoredUpdateVersion,
    onApplyProgress: (applyState) => {
      pushNativeSync({ updateApplyState: applyState });
    },
    onApplied: (res) => {
      // Advance fingerprint so the 3s CDP tick does not abruptly close the user's open settings modal mid-read
      if (cdpBridge && typeof cdpBridge.computeSourceFingerprint === 'function') {
        try { cdpBridge.lastSourceFingerprint = cdpBridge.computeSourceFingerprint(); } catch {}
      }
      pushNativeSync({
        updateInfo: res?.updateInfo || updateService.getCachedResult(),
        updateApplyState: res?.applyState || updateService.getApplyStatus(),
      });
    },
  });
  const settings = stateStore.getSettings();
  const backlinkIndex = new BacklinkIndex({
    workspaceRoots: options.workspaceRoots || [],
    extraScanDirs: settings.extraScanDirs,
    scanWorkspace: settings.scanWorkspace,
    scanArtifacts: settings.scanArtifacts,
    brainDir: options.brainDir || undefined,
  });
  const conversationFileSearch = new ConversationFileSearchService({
    ...(options.fileSearchOptions || {}),
    ...(options.brainDir && !options.fileSearchOptions?.brainDir ? { brainDir: options.brainDir } : {}),
  });
  imageBoardService = new ImageBoardService(dataDir, {
    previewService,
    videoService,
    backlinkIndex,
  });

  const conflictScanner = new ConflictScanner({
    pluginRoot: PLUGIN_ROOT,
    ...(options.conflictScannerOptions || {}),
  });

  // Initial cooperative async scan in background tick so boot & media RPCs never block the event loop
  setImmediate(() => {
    void backlinkIndex.rescanAsync({ force: false }).catch(() => {});
    void conflictScanner
      .scan({ force: false, currentSettings: stateStore.getSettings() })
      .then((report) => {
        const curSettings = stateStore.getSettings();
        pushNativeSync({
          conflictReport: {
            ...report,
            summary: summarizeConflicts(report.items, curSettings.ignoredConflictIds),
            ignoredConflictIds: curSettings.ignoredConflictIds || [],
            mutedConflictToastIds: curSettings.mutedConflictToastIds || [],
          },
        });
      })
      .catch(() => {});
  });

  let activePort = 0;
  const getMediaBaseUrl = () => (activePort ? `http://127.0.0.1:${activePort}` : '');

  if (!options.noCdp) {
    try {
      const mod = await import('./backend/cdp_bridge.mjs');
      cdpBridge = new mod.CdpBridge({
        stateStore,
        annotationStore,
        backlinkIndex,
        conversationFileSearch,
        previewService,
        videoService,
        cutDetectorService,
        imageBoardService,
        htmlPreviewService,
        ffmpegManager,
        editService,
        updateService,
        conflictScanner,
        getMediaBaseUrl,
        ...(options.cdpPortFilePath ? { portFilePath: options.cdpPortFilePath } : {}),
      });
    } catch (err) {
      console.error('[anchor-wheel] cdp_bridge init skipped:', err?.message || err);
    }
  }

  const getCdpStatus = () => (cdpBridge ? cdpBridge.getStatus() : { connected: false, reason: 'disabled' });
  const insertIntoComposer = async (payload) =>
    cdpBridge?.insertIntoComposer
      ? cdpBridge.insertIntoComposer(payload)
      : { ok: false, inserted: false, reason: 'cdp_disconnected' };

  const runSilentUpdateCheck = async () => {
    if (stateStore.getSettings().autoCheckUpdates === false) return;
    try {
      const res = await updateService.checkForUpdates({ force: false });
      if (res && (res.ok || res.error)) {
        pushNativeSync({ updateInfo: res });
      }
    } catch {}
  };

  let bgUpdateTimer = null;
  let bgUpdateInterval = null;
  if (!options.noUpdateCheck) {
    bgUpdateTimer = setTimeout(() => {
      void runSilentUpdateCheck();
    }, 5000);
    bgUpdateTimer.unref?.();
    // Periodic 6-hour check so long-running Antigravity sessions receive new version pushes automatically
    bgUpdateInterval = setInterval(() => {
      void runSilentUpdateCheck();
    }, 6 * 60 * 60 * 1000);
    bgUpdateInterval.unref?.();
  }

  const isSidecarMode = !options.standalone && Boolean(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT);
  if (!isSidecarMode && !options.standalone) {
    clearTimeout(bgUpdateTimer);
    clearInterval(bgUpdateInterval);
    await cdpBridge?.stop?.();
    ffmpegManager.dispose();
    previewService.dispose();
    cutDetectorService.dispose();
    imageBoardService?.dispose?.();
    videoService.dispose();
    backlinkIndex.dispose();
    throw new Error('ANTIGRAVITY_SIDECAR_WEB_PORT is not set; pass standalone: true (or --standalone) explicitly for standalone mode');
  }
  if (isSidecarMode) {
    const { SidecarApp, Response } = await loadSidecarSdk();
    const app = new SidecarApp();
    const routes = createRouterHandlers({
      stateStore,
      annotationStore,
      backlinkIndex,
      conversationFileSearch,
      previewService,
      videoService,
      cutDetectorService,
      imageBoardService,
      htmlPreviewService,
      ffmpegManager,
      editService,
      updateService,
      conflictScanner,
      getCdpStatus,
      pushNativeSync,
      insertIntoComposer,
      ResponseCtor: Response,
      isStandalone: false,
    });

    for (const [key, handler] of routes.entries()) {
      const idx = key.indexOf(' ');
      const method = key.slice(0, idx);
      const routePath = key.slice(idx + 1);
      if (method === 'GET' && routePath === '/') {
        app.page('/', handler);
      } else {
        app.api(routePath, handler, method);
      }
    }

    const server = await app.run();
    activePort = server.address().port;
    const getAuthorizedOrigins = () => cdpBridge?.getAuthorizedOrigins?.() || null;
    attachCorsAndMediaMiddleware(server, videoService, () => activePort, getAuthorizedOrigins, htmlPreviewService);
    try {
      cdpBridge?.start?.();
    } catch (err) {
      console.error('[anchor-wheel] cdp_bridge start skipped:', err?.message || err);
    }
    return {
      server,
      port: activePort,
      stateStore,
      annotationStore,
      backlinkIndex,
      conversationFileSearch,
      videoService,
      cutDetectorService,
      imageBoardService,
      htmlPreviewService,
      ffmpegManager,
      updateService,
      conflictScanner,
      cdpBridge,
      async stop() {
        clearTimeout(bgUpdateTimer);
        clearInterval(bgUpdateInterval);
        await cdpBridge?.stop?.();
        ffmpegManager.dispose();
        previewService.dispose();
        cutDetectorService.dispose();
        imageBoardService?.dispose?.();
        videoService.dispose();
        backlinkIndex.dispose();
        stateStore.flush();
        await app.close();
      },
    };
  }

  // Standalone HTTP server mode (for explicit --standalone local preview and automated tests)
  const standaloneToken = crypto.randomBytes(24).toString('hex');
  const routes = createRouterHandlers({
    stateStore,
    annotationStore,
    backlinkIndex,
    conversationFileSearch,
    previewService,
    videoService,
    cutDetectorService,
    imageBoardService,
    htmlPreviewService,
    ffmpegManager,
    editService,
    updateService,
    conflictScanner,
    getCdpStatus,
    pushNativeSync,
    insertIntoComposer,
    ResponseCtor: null,
    isStandalone: true,
    standaloneToken,
  });

  const server = http.createServer((req, res) => {
    // 1. DNS Rebinding defense: verify exact loopback Host header before touching body or routing
    if (!isAllowedLoopbackHost(req.headers?.host, activePort)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden Host header' }));
      return;
    }

    let url;
    try {
      url = new URL(req.url, `http://127.0.0.1:${activePort || 80}`);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Malformed request URL' }));
      return;
    }

    const method = String(req.method || '').toUpperCase();
    if ((method === 'GET' || method === 'HEAD') && url.pathname.startsWith('/api/html/mount/') && htmlPreviewService?.handleMount(req, res)) return;
    const isMediaStream = url.pathname === '/api/media/stream';
    const isRawFile = url.pathname === '/api/file/raw';
    const isTokenMedia = isMediaStream || isRawFile;
    const isPreload = url.pathname === '/preload.js';
    const hasValidMediaToken = Boolean(
      isTokenMedia && videoService?.verifyMediaToken?.(url.searchParams.get('token') || '')
    );
    let authorizedOrigins = null;
    try {
      authorizedOrigins = cdpBridge?.getAuthorizedOrigins?.() || null;
    } catch (err) {
      console.error('[anchor-wheel] getAuthorizedOrigins failed:', err?.message || err);
    }
    const allowAnyLoopbackPort = isTokenMedia && hasValidMediaToken;

    // 2. Reject untrusted Origin before executing any side-effect or reading body
    if (
      !isAllowedRequestOrigin(req, activePort, {
        allowCustomDesktopScheme: isTokenMedia,
        allowTokenAuthenticatedMediaOrigin: isTokenMedia,
        hasValidMediaToken,
        allowAnyLoopbackPort,
        authorizedOrigins,
      })
    ) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Forbidden Origin header' }));
      return;
    }

    applySafeCorsHeaders(req, res, {
      activePort,
      skipAllowOrigin: isPreload,
      allowAnyLoopbackPort,
      authorizedOrigins,
    });
    if (method === 'OPTIONS') {
      handleOptionsPreflight(req, res);
      return;
    }

    // 3. Protect /preload.js from cross-site <script> inclusion
    if (isPreload) {
      const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden cross-site preload request');
        return;
      }
    }

    // 4. Token-authenticated media & raw file streaming endpoints
    if (method === 'GET' || method === 'HEAD') {
      if (isMediaStream) {
        videoService.handleMediaStreamHttp(req, res, url);
        return;
      }
      if (isRawFile) {
        if (videoService.handleRawFileHttp(req, res, url)) return;
      }
    }

    // 5. Require per-instance session token on ALL other /api/* routes before reading body
    if (url.pathname.startsWith('/api/')) {
      const providedToken = String(req.headers['x-sidecar-token'] || '').trim();
      if (!timingSafeTokenEqual(providedToken, standaloneToken)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized standalone API request' }));
        return;
      }
    }

    const routeKey = `${method} ${url.pathname}`;
    if (!routes.has(routeKey)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    // 6. Reject non-JSON POST media types (CSRF simple-request defense)
    const contentType = String(req.headers['content-type'] || '').trim().toLowerCase();
    const hasContentType = contentType.length > 0;
    const isJsonContentType = contentType === 'application/json' || contentType.startsWith('application/json;');
    if (method === 'POST' && hasContentType && !isJsonContentType) {
      res.writeHead(415, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Unsupported Media Type: application/json required' }));
      return;
    }

    const handler = routes.get(routeKey);
    const chunks = [];
    let bodyBytes = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      bodyBytes += chunk.length;
      if (bodyBytes > MAX_REQUEST_BODY_BYTES) {
        tooLarge = true;
        res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'Request payload too large' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', async () => {
      if (tooLarge) return;
      try {
        let parsed = null;
        if (chunks.length) {
          const body = Buffer.concat(chunks).toString('utf8');
          if (body.trim()) {
            if (method === 'POST' && !isJsonContentType) {
              res.writeHead(415, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: 'Unsupported Media Type: application/json required' }));
              return;
            }
            try {
              parsed = JSON.parse(body);
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: 'Invalid JSON request body' }));
              return;
            }
          }
        }
        const data =
          url.pathname === '/api/composer/insert'
            ? parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? createSafePayloadObject(null, parsed)
              : null
            : createSafePayloadObject(url.searchParams, parsed);
        const out = await handler(data);
        if (out && typeof out === 'object' && out.contentType && out.body !== undefined) {
          res.writeHead(out.status || 200, { 'Content-Type': out.contentType, ...(out.headers || {}) });
          res.end(typeof out.body === 'string' ? out.body : Buffer.from(out.body));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(out));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }));
      }
    });
  });

  try { server.requestTimeout = 0; } catch {}
  // Avoid OS-assigned ephemeral ports that WHATWG Fetch/Chromium treat as forbidden (>= 1024)
  const WHATWG_BAD_PORTS = new Set([
    1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697, 10080,
  ]);
  const requestedPort = Number(options.port || 0);
  const listenOnce = (srv, portNum) =>
    new Promise((resolve, reject) => {
      const onErr = (err) => {
        srv.off('listening', onOk);
        reject(err);
      };
      const onOk = () => {
        srv.off('error', onErr);
        resolve();
      };
      srv.once('error', onErr);
      srv.once('listening', onOk);
      srv.listen(portNum, '127.0.0.1');
    });
  const heldBadServers = [];
  let listeningOk = false;
  try {
    const maxAttempts = requestedPort === 0 ? 10 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await listenOnce(server, requestedPort);
      activePort = server.address().port;
      if (requestedPort !== 0 || !WHATWG_BAD_PORTS.has(activePort)) {
        listeningOk = true;
        break;
      }
      await new Promise((resolve) => server.close(() => resolve()));
      if (attempt < maxAttempts - 1) {
        // Briefly hold the bad port with a dummy socket so the OS assigns a different ephemeral port
        const blocker = http.createServer();
        try {
          await listenOnce(blocker, activePort);
          heldBadServers.push(blocker);
        } catch {}
      }
    }
  } finally {
    for (const s of heldBadServers) {
      try { s.close(); } catch {}
    }
  }
  if (!listeningOk) {
    throw new Error(`Failed to allocate a non-restricted ephemeral loopback port after retries (last=${activePort})`);
  }
  console.log(`[anchor-wheel] standalone listening on http://127.0.0.1:${activePort}`);
  try {
    cdpBridge?.start?.();
  } catch (err) {
    console.error('[anchor-wheel] cdp_bridge start skipped:', err?.message || err);
  }

  return {
    server,
    port: activePort,
    authToken: standaloneToken,
    stateStore,
    annotationStore,
    backlinkIndex,
    conversationFileSearch,
    videoService,
    cutDetectorService,
    imageBoardService,
    htmlPreviewService,
    ffmpegManager,
    updateService,
    cdpBridge,
    async stop() {
      clearTimeout(bgUpdateTimer);
      clearInterval(bgUpdateInterval);
      await cdpBridge?.stop?.();
      ffmpegManager.dispose();
      previewService.dispose();
      cutDetectorService.dispose();
      imageBoardService?.dispose?.();
      videoService.dispose();
      backlinkIndex.dispose();
      stateStore.flush();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  const cli = parseCliArgs(process.argv.slice(2));
  if (!cli.standalone && !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
    console.error('[anchor-wheel] Refusing to start without ANTIGRAVITY_SIDECAR_WEB_PORT. Pass --standalone explicitly for local preview.');
    process.exit(1);
  }
  const inst = await startServer(cli);
  const shutdown = async () => {
    await inst.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
