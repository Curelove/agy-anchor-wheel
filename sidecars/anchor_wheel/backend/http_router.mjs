import fs from 'node:fs';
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
import { resolveSafeReadPath } from './security.mjs';
import { revealInSystemExplorer } from './system_explorer.mjs';
import { UpdateService } from './update_service.mjs';
import { VideoService, getMediaMimeForExt, isAudioFilePath } from './video_service.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIDECAR_ROOT = path.resolve(__dirname, '..');
const PLUGIN_ROOT = path.resolve(SIDECAR_ROOT, '..', '..');

const MAX_RAW_SERVE_BYTES = 64 * 1024 * 1024;

export function parseBoolFlag(value, defaultValue = false) {
  if (value === undefined || value === null || value === '') return defaultValue;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const s = String(value).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return defaultValue;
}

function readAsset(relPath) {
  return fs.readFileSync(path.join(SIDECAR_ROOT, relPath));
}

function readPluginAsset(relPath) {
  return fs.readFileSync(path.join(PLUGIN_ROOT, relPath));
}

function buildStandalonePreloadStub(standaloneToken = '') {
  const tokJson = JSON.stringify(String(standaloneToken || ''));
  return `
(function(){
  if (window.sidecar) return;
  const qs = new URLSearchParams(window.location.search);
  const token = ${tokJson};
  window.sidecar = {
    conversationId: qs.get('conversationId') || 'standalone',
    fetch: (url, opts = {}) => fetch(url, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'X-Sidecar-Token': token } : {}),
        ...(opts.headers || {})
      }
    }),
    getWorkspaceUris: async () => [],
    onWorkspaceChange: () => () => {},
    ui: {
      toggleAuxPane: () => {},
      toggleConversation: () => {},
      addArtifactComment: () => {}
    }
  };
})();
`;
}

export function createRouterHandlers({
  stateStore,
  annotationStore,
  backlinkIndex,
  conversationFileSearch,
  previewService,
  videoService,
  cutDetectorService,
  imageBoardService,
  htmlPreviewService = new HtmlPreviewService(),
  ffmpegManager,
  editService,
  updateService,
  conflictScanner,
  getCdpStatus,
  pushNativeSync,
  insertIntoComposer,
  ResponseCtor,
  isStandalone = false,
  standaloneToken = '',
}) {
  const effectiveAnnotationStore = annotationStore || new AnnotationStore(stateStore.dataDir);
  const effectiveFileSearch = conversationFileSearch || new ConversationFileSearchService();
  const effectivePreviewService = previewService || new PreviewService(stateStore.dataDir);
  const effectiveVideoService = videoService || new VideoService(stateStore.dataDir);
  const effectiveCutDetectorService =
    cutDetectorService || new CutDetectorService(stateStore.dataDir, { videoService: effectiveVideoService });
  const effectiveImageBoardService =
    imageBoardService ||
    new ImageBoardService(stateStore.dataDir, {
      previewService: effectivePreviewService,
      videoService: effectiveVideoService,
      backlinkIndex,
    });
  const effectiveFfmpegManager =
    ffmpegManager ||
    new FfmpegManager({
      dataDir: stateStore.dataDir,
      onChanged: (status) => {
        effectiveVideoService.refreshBinaries();
        effectivePreviewService.refreshBinaries();
        effectiveCutDetectorService.refreshBinaries();
        effectiveImageBoardService.refreshBinaries();
        if (typeof pushNativeSync === 'function') {
          try { pushNativeSync({ ffmpegStatus: status }); } catch {}
        }
      },
    });
  const effectiveEditService = editService || new EditService(stateStore.dataDir);
  const effectiveUpdateService =
    updateService ||
    new UpdateService({
      dataDir: stateStore.dataDir,
      pluginRoot: PLUGIN_ROOT,
      getIgnoredVersion: () => stateStore.getSettings().ignoredUpdateVersion,
    });
  const effectiveConflictScanner =
    conflictScanner ||
    new ConflictScanner({
      pluginRoot: PLUGIN_ROOT,
    });
  const makeResp = (body, contentType = 'text/plain; charset=utf-8', status = 200, headers = {}) => {
    if (ResponseCtor) {
      return new ResponseCtor(body, { contentType, status, headers });
    }
    return { body, contentType, status, headers };
  };

  const staticPages = [
    ['/', 'frontend/index.html', 'text/html; charset=utf-8'],
    ['/styles.css', 'frontend/styles.css', 'text/css; charset=utf-8'],
    ['/app.js', 'frontend/app.js', 'application/javascript; charset=utf-8'],
    ['/wheel.css', 'shared/wheel_styles.css', 'text/css; charset=utf-8'],
    ['/review_styles.css', 'shared/review_styles.css', 'text/css; charset=utf-8'],
    ['/nav_shared.js', 'shared/nav_shared.js', 'application/javascript; charset=utf-8'],
    ['/entity_actions.js', 'shared/entity_actions.js', 'application/javascript; charset=utf-8'],
    ['/soundwave_orb.js', 'shared/soundwave_orb.js', 'application/javascript; charset=utf-8'],
    ['/wheel.js', 'shared/radial_wheel.js', 'application/javascript; charset=utf-8'],
    ['/bilateral_wheel.js', 'shared/bilateral_wheel.js', 'application/javascript; charset=utf-8'],
    ['/layout_wheel.js', 'shared/layout_wheel.js', 'application/javascript; charset=utf-8'],
    ['/ae_tree.js', 'shared/ae_tree.js', 'application/javascript; charset=utf-8'],
    ['/settings_modal.js', 'shared/settings_modal.js', 'application/javascript; charset=utf-8'],
    ['/file_finder_modal.js', 'shared/file_finder_modal.js', 'application/javascript; charset=utf-8'],
    ['/markdown.js', 'shared/markdown_render.js', 'application/javascript; charset=utf-8'],
    ['/review_annot_core.js', 'shared/review_annot_core.js', 'application/javascript; charset=utf-8'],
    ['/image_board.js', 'shared/image_board.js', 'application/javascript; charset=utf-8'],
    ['/cut_inspector.js', 'shared/cut_inspector.js', 'application/javascript; charset=utf-8'],
    ['/media_studio.js', 'shared/media_studio.js', 'application/javascript; charset=utf-8'],
    ['/html_inspector.js', 'shared/html_inspector.js', 'application/javascript; charset=utf-8'],
    ['/doc_viewer.js', 'shared/doc_viewer.js', 'application/javascript; charset=utf-8'],
    ['/text_editor.js', 'shared/text_editor.js', 'application/javascript; charset=utf-8'],
  ];

  const routes = new Map();

  for (const [route, file, mime] of staticPages) {
    routes.set(`GET ${route}`, () => {
      try {
        const buf = readAsset(file);
        return makeResp(buf.toString('utf8'), mime, 200);
      } catch (err) {
        return makeResp(`Asset not found: ${file}`, 'text/plain; charset=utf-8', 404);
      }
    });
  }

  routes.set('GET /logo.svg', () => {
    try {
      return makeResp(readPluginAsset('assets/logo.svg').toString('utf8'), 'image/svg+xml; charset=utf-8', 200);
    } catch {
      return makeResp('Not found', 'text/plain', 404);
    }
  });

  if (isStandalone) {
    const preloadBody = buildStandalonePreloadStub(standaloneToken);
    routes.set('GET /preload.js', () =>
      makeResp(preloadBody, 'application/javascript; charset=utf-8', 200, {
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      })
    );
  }

  const buildStatusPayload = () => {
    const meta = effectiveUpdateService.getPluginMeta();
    return {
      ok: true,
      version: meta.version,
      standalone: isStandalone,
      cdp: typeof getCdpStatus === 'function' ? getCdpStatus() : { connected: false, reason: 'disabled' },
      index: backlinkIndex.getStats(),
      settings: stateStore.getSettings(),
      compatibility: { ...meta.compatibility, localAntigravity: meta.localAntigravity },
      repoUrl: meta.repoUrl,
      releasesUrl: meta.releasesUrl,
      update: effectiveUpdateService.getCachedResult(),
      conflicts: (() => {
        const cached = effectiveConflictScanner.getCachedResult();
        if (!cached) return null;
        const curSettings = stateStore.getSettings();
        return {
          ...cached,
          summary: summarizeConflicts(cached.items, curSettings.ignoredConflictIds),
          ignoredConflictIds: curSettings.ignoredConflictIds || [],
          mutedConflictToastIds: curSettings.mutedConflictToastIds || [],
        };
      })(),
      ffmpegStatus: effectiveFfmpegManager.getStatus(),
      mediaToken: effectiveVideoService?.mediaToken || '',
    };
  };

  routes.set('GET /api/status', buildStatusPayload);
  routes.set('GET /api/boot', buildStatusPayload);

  routes.set('GET /api/ffmpeg/status', (data) =>
    effectiveFfmpegManager.getStatus({
      force: parseBoolFlag(data?.force, false),
    })
  );
  routes.set('POST /api/ffmpeg/download', () => effectiveFfmpegManager.startDownload());
  routes.set('POST /api/ffmpeg/cancel', () => effectiveFfmpegManager.cancelDownload());
  routes.set('POST /api/ffmpeg/remove', () => effectiveFfmpegManager.removeManaged());

  routes.set('GET /api/update/check', (data) =>
    effectiveUpdateService.checkForUpdates({
      force: parseBoolFlag(data?.force, false),
    })
  );

  routes.set('POST /api/update/check', (data) =>
    effectiveUpdateService.checkForUpdates({ force: parseBoolFlag(data?.force, false) })
  );

  routes.set('GET /api/update/status', () => effectiveUpdateService.getApplyStatus());

  routes.set('POST /api/update/apply', async (data) => {
    const res = await effectiveUpdateService.applyUpdate({
      confirm: parseBoolFlag(data?.confirm, true),
      force: parseBoolFlag(data?.force, false),
    });
    if (typeof pushNativeSync === 'function') {
      try {
        pushNativeSync({
          updateInfo: res?.updateInfo || effectiveUpdateService.getCachedResult(),
          updateApplyState: res?.applyState || effectiveUpdateService.getApplyStatus(),
        });
      } catch {}
    }
    return res;
  });

  routes.set('POST /api/update/ignore', (data) => {
    const version = String(data?.version || '').trim();
    const next = stateStore.updateSettings({ ignoredUpdateVersion: version });
    const update = effectiveUpdateService.getCachedResult();
    if (typeof pushNativeSync === 'function') {
      try { pushNativeSync({ settings: next, updateInfo: update }); } catch {}
    }
    return { ok: true, settings: next, update };
  });

  const buildConflictResponse = async (force = false) => {
    const curSettings = stateStore.getSettings();
    const report = await effectiveConflictScanner.scan({ force, currentSettings: curSettings });
    const summary = summarizeConflicts(report.items, curSettings.ignoredConflictIds);
    return {
      ...report,
      summary,
      ignoredConflictIds: curSettings.ignoredConflictIds || [],
      mutedConflictToastIds: curSettings.mutedConflictToastIds || [],
    };
  };

  routes.set('GET /api/conflicts', (data) => buildConflictResponse(parseBoolFlag(data?.force, false)));
  routes.set('POST /api/conflicts/scan', () => buildConflictResponse(true));
  routes.set('POST /api/conflicts/ignore', async (data) => {
    const cur = stateStore.getSettings();
    const id = String(data?.conflictId || data?.id || '').trim();
    const restoreAll = parseBoolFlag(data?.restoreAll, false);
    const muteToastOnly = parseBoolFlag(data?.muteToastOnly, false);
    const ignored = parseBoolFlag(data?.ignored, true);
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
    const next = stateStore.updateSettings({
      ignoredConflictIds: nextIgnored,
      mutedConflictToastIds: nextMuted,
    });
    const conflictReport = await buildConflictResponse(false);
    if (typeof pushNativeSync === 'function') {
      try { pushNativeSync({ settings: next, conflictReport }); } catch {}
    }
    return { ok: true, settings: next, conflictReport };
  });

  routes.set('GET /api/settings', () => ({ ok: true, settings: stateStore.getSettings() }));

  routes.set('POST /api/settings', (data) => {
    const next = stateStore.updateSettings(data?.settings || data);
    const cfgChanged = backlinkIndex.updateConfig({
      extraScanDirs: next.extraScanDirs,
      scanWorkspace: next.scanWorkspace,
      scanArtifacts: next.scanArtifacts,
    });
    if (cfgChanged) {
      backlinkIndex.scheduleBackgroundRescan({ force: false });
    }
    const updateInfo = effectiveUpdateService.getCachedResult();
    if (typeof pushNativeSync === 'function') {
      try { pushNativeSync({ settings: next, updateInfo }); } catch {}
    }
    return { ok: true, settings: next, update: updateInfo, updateInfo };
  });

  routes.set('GET /api/session', (data) => {
    const cid = data?.conversationId || 'default';
    return { ok: true, session: stateStore.getSession(cid) };
  });

  routes.set('POST /api/session', (data) => {
    const cid = data?.conversationId || 'default';
    const op = String(data?.op || '');
    let result = { session: stateStore.getSession(cid), evicted: [] };

    switch (op) {
      case 'pinAnchor':
        result = { session: stateStore.pinAnchor(cid, data) };
        break;
      case 'unpinGroup':
        result = { session: stateStore.unpinGroup(cid, data.groupId) };
        break;
      case 'adoptChild':
        result = stateStore.adoptChild(cid, data);
        break;
      case 'touchChild':
        result = { session: stateStore.touchChild(cid, data) };
        break;
      case 'toggleLock':
        result = { session: stateStore.toggleChildLock(cid, data) };
        break;
      case 'removeChild':
        result = { session: stateStore.removeChild(cid, data) };
        break;
      case 'restoreEvicted':
        result = stateStore.restoreEvicted(cid, data);
        break;
      case 'setGroupLimit':
        result = stateStore.setGroupLimit(cid, data);
        break;
      case 'history':
        result = stateStore.navigateHistory(cid, data);
        break;
      case 'recordLineage':
        result = { session: stateStore.recordLineage(cid, data) };
        break;
      default:
        return { ok: false, error: `Unknown session op: ${op}` };
    }

    if (typeof pushNativeSync === 'function') {
      try { pushNativeSync({ conversationId: cid, session: result.session }); } catch {}
    }
    return { ok: true, ...result };
  });

  routes.set('POST /api/nav-context', async (data) => {
    if (Array.isArray(data?.workspaceRoots) && data.workspaceRoots.length) {
      backlinkIndex.updateConfig({ workspaceRoots: data.workspaceRoots });
    }
    await backlinkIndex.ensureFreshAsync({ maxWaitMs: 220 });
    const ctx = buildNavContext({
      stateStore,
      backlinkIndex,
      conversationId: data?.conversationId || 'default',
      activePath: data?.path || data?.activePath || '',
      activeIsDirectory: Boolean(data?.isDirectory),
      openTabs: Array.isArray(data?.openTabs) ? data.openTabs : [],
      scopeOverride: data?.scope || '',
    });
    return { ok: true, ...ctx };
  });

  routes.set('POST /api/dir/list', (data) => {
    const settings = stateStore.getSettings();
    const listing = listDirectoryDirectFiles(data?.path || '', {
      maxFiles: data?.maxFiles,
      includeStats: data?.includeStats !== false,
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
  });

  routes.set('POST /api/preview', async (data) => {
    const animated =
      typeof data?.animated === 'boolean' ? data.animated : stateStore.getSettings().videoPreviewAnimated !== false;
    return effectivePreviewService.getPreview(data?.path || '', { animated });
  });

  routes.set('GET /api/backlinks', async (data) => {
    if (data?.workspace) {
      const incoming = String(data.workspace).split('|').filter(Boolean);
      if (incoming.length) {
        backlinkIndex.updateConfig({ workspaceRoots: incoming });
      }
    }
    await backlinkIndex.ensureFreshAsync({ maxWaitMs: 220 });
    const targetPath = String(data?.path || '').trim();
    return { ok: true, ...backlinkIndex.getLinksForFile(targetPath) };
  });

  routes.set('POST /api/index/rescan', async (data) => {
    if (Array.isArray(data?.workspaceRoots) && data.workspaceRoots.length) {
      backlinkIndex.updateConfig({ workspaceRoots: data.workspaceRoots });
    }
    const stats = await backlinkIndex.rescanAsync({ force: Boolean(data?.force) });
    return { ok: true, stats };
  });

  routes.set('GET /api/files/tree', async (data) => {
    if (data?.root) {
      backlinkIndex.updateConfig({ workspaceRoots: String(data.root).split('|').filter(Boolean) });
    }
    await backlinkIndex.ensureFreshAsync({ maxWaitMs: 220 });
    const files = backlinkIndex.listFiles({
      filter: data?.filter || 'all',
      query: data?.q || '',
      limit: data?.limit || 140,
    });
    return { ok: true, files, stats: backlinkIndex.getStats() };
  });

  routes.set('GET /api/search-conversation-files', async (data) => {
    try {
      return await effectiveFileSearch.search({
        category: data?.category || 'all',
        extensions: data?.extensions || data?.ext || '',
        onlyExisting:
          data?.onlyExisting !== undefined && data?.onlyExisting !== ''
            ? parseBoolFlag(data.onlyExisting, true)
            : undefined,
        workspace: data?.workspace || '',
        timeRange: data?.timeRange || 'all',
        query: data?.query || data?.q || '',
        sortBy: data?.sortBy || 'recent',
        limit: data?.limit || 120,
        refresh: parseBoolFlag(data?.refresh, false),
      });
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  routes.set('POST /api/file/inspect', (data) => {
    return inspectFileEncoding(data?.path, {
      overrideEncoding: data?.encoding || '',
      maxBytes: 256 * 1024,
    });
  });

  routes.set('POST /api/file/read', (data) => {
    return inspectFileEncoding(data?.path, {
      overrideEncoding: data?.encoding || '',
      maxBytes: 4 * 1024 * 1024,
    });
  });

  routes.set('POST /api/file/convert-utf8', (data) => {
    if (data?.confirm !== true) {
      return { ok: false, error: 'Explicit user confirmation required' };
    }
    return convertFileToUtf8(data?.path, data?.encoding || '');
  });

  routes.set('POST /api/file/edit-open', (data) => {
    return effectiveEditService.openForEdit(data?.path || '');
  });

  routes.set('POST /api/file/edit-save', (data) => {
    const res = effectiveEditService.saveEditedFile({
      path: data?.path || '',
      sessionId: data?.sessionId || '',
      content: data?.content ?? '',
      baseMtimeMs: data?.baseMtimeMs,
      forceSave: Boolean(data?.forceSave),
      forceOverwrite: Boolean(data?.forceOverwrite),
    });
    if (res?.ok && /\.(?:md|mdx|markdown)$/i.test(res.path || '')) {
      backlinkIndex.scheduleBackgroundRescan({ force: false });
    }
    return res;
  });

  routes.set('POST /api/file/edit-history', (data) => {
    return effectiveEditService.getEditHistory({
      path: data?.path || '',
      limit: data?.limit || 20,
    });
  });

  routes.set('POST /api/doc/render', async (data) => {
    const targetPath = data?.path || '';
    const wsRoots = Array.isArray(data?.workspaceRoots) ? data.workspaceRoots : [];
    if (/\.(?:md|mdx|markdown)$/i.test(targetPath)) {
      if (wsRoots.length) backlinkIndex.updateConfig({ workspaceRoots: wsRoots });
      await backlinkIndex.ensureFreshAsync({ maxWaitMs: 120 });
    }
    return renderDocument(targetPath, {
      snippetOnly: Boolean(data?.snippetOnly),
      backlinkIndex,
      workspaceRoots: wsRoots,
    });
  });

  routes.set('POST /api/md/resolve-ref', (data) => {
    const wsRoots = Array.isArray(data?.workspaceRoots) ? data.workspaceRoots : [];
    if (wsRoots.length) backlinkIndex.updateConfig({ workspaceRoots: wsRoots });
    // Non-blocking refresh: live disk stat runs immediately in <3ms without stalling click response on brain scan
    backlinkIndex.scheduleBackgroundRescan({ force: false });
    const ref = backlinkIndex.resolveReference(data?.sourcePath || '', data?.rawTarget || '', {
      kind: data?.kind || 'inline_path',
      label: data?.label || '',
      workspaceRoots: wsRoots,
    });
    return { ok: true, ref };
  });

  routes.set('POST /api/doc/render-hires', async (data) => {
    return renderSlidesWithLocalEngine(data?.path || '', {
      dataDir: stateStore.dataDir,
      dryRun: Boolean(data?.dryRun),
    });
  });

  routes.set('POST /api/media/probe', async (data) => {
    const quality = data?.quality || stateStore.getSettings().mediaPreviewQuality || 'balanced';
    return effectiveVideoService.inspectMediaCompatibility(data?.path || '', { quality });
  });

  routes.set('POST /api/media/prepare', async (data) => {
    const targetPath = data?.path || '';
    const isAud = isAudioFilePath(targetPath);
    const quality = data?.quality || stateStore.getSettings().mediaPreviewQuality || 'balanced';
    const cachedPoster =
      !isAud && effectivePreviewService?.getCachedVideoPosterDataUrl
        ? effectivePreviewService.getCachedVideoPosterDataUrl(targetPath)
        : '';
    const res = await effectiveVideoService.prepareMedia(targetPath, {
      mediaBaseUrl: '',
      posterDataUrl: String(cachedPoster || ''),
      quality,
    });
    if (!isAud && res?.ok && !res.posterDataUrl && effectivePreviewService) {
      const hasAlpha = Boolean(res.hasAlpha || res.videoMeta?.hasAlpha);
      if (!res.ready) {
        let posterTimer = null;
        try {
          const posterDataUrl = await Promise.race([
            effectivePreviewService.getVideoPosterDataUrl(targetPath, { hasAlpha }),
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
        const warmTimer = setTimeout(() => {
          void effectivePreviewService?.getVideoPosterDataUrl?.(targetPath, { hasAlpha }).catch(() => {});
        }, 600);
        warmTimer.unref?.();
      }
    }
    return res;
  });

  routes.set('POST /api/media/waveform', async (data) => {
    const quality = data?.quality || stateStore.getSettings().mediaPreviewQuality || 'balanced';
    return effectiveVideoService.getWaveform(data?.path || '', {
      buckets: Number(data?.buckets) || 0,
      quality,
    });
  });

  routes.set('POST /api/media/sprite', async (data) => {
    const quality = data?.quality || stateStore.getSettings().mediaPreviewQuality || 'balanced';
    return effectiveVideoService.getVideoSprite(data?.path || '', {
      mediaBaseUrl: '',
      quality,
    });
  });

  routes.set('POST /api/media/capture-frame', async (data) => {
    return effectiveVideoService.captureVideoFrame(data?.path || '', {
      timeSec: Number(data?.timeSec || 0),
      saveToCache: data?.saveToCache !== false,
      pngBase64: typeof data?.pngBase64 === 'string' ? data.pngBase64 : '',
      imageBase64: typeof data?.imageBase64 === 'string' ? data.imageBase64 : '',
      tag: typeof data?.tag === 'string' ? data.tag : '',
    });
  });

  routes.set('POST /api/media/cuts/detect', async (data) => {
    return effectiveCutDetectorService.detectSceneCuts(data?.path || '', {
      sensitivity: data?.sensitivity || 'standard',
      threshold: data?.threshold ?? null,
      minIntervalSec: data?.minIntervalSec !== undefined ? Number(data.minIntervalSec) : 0.25,
      rangeStartSec: data?.rangeStartSec !== undefined && data?.rangeStartSec !== null && data?.rangeStartSec !== '' ? Number(data.rangeStartSec) : null,
      rangeEndSec: data?.rangeEndSec !== undefined && data?.rangeEndSec !== null && data?.rangeEndSec !== '' ? Number(data.rangeEndSec) : null,
      force: parseBoolFlag(data?.force, false),
    });
  });

  routes.set('POST /api/media/cuts/cancel', (data) => {
    return effectiveCutDetectorService.cancelCutDetection(data?.path || '');
  });

  routes.set('POST /api/media/cuts/strip', async (data) => {
    return effectiveCutDetectorService.extractCutFrameStrip(data?.path || '', {
      centerTimeSec: Number(data?.centerTimeSec ?? data?.timeSec ?? 0),
      radius: Number(data?.radius ?? 3),
      fpsHint: Number(data?.fpsHint ?? data?.fps ?? 0),
      thumbWidth: Number(data?.thumbWidth ?? 220),
      saveComposite: parseBoolFlag(data?.saveComposite, false),
    });
  });

  routes.set('POST /api/html/prepare', (data) =>
    htmlPreviewService.prepareHtmlPreview(data?.path || '', { workspaceRoots: backlinkIndex?.workspaceRoots || [] })
  );
  // A detached HTTP client cannot establish which native viewport it owns.
  routes.set('POST /api/html/capture', () => ({ ok: false, fallback: true }));
  routes.set('POST /api/board/card-preview', (data) =>
    effectiveImageBoardService.getCardPreview(data?.path || '', { isDirectory: data?.isDirectory === true, mediaBaseUrl: '' })
  );

  routes.set('POST /api/board/resolve', (data) => {
    const wsRoots = Array.isArray(data?.workspaceRoots) ? data.workspaceRoots : [];
    return effectiveImageBoardService.resolveBoard(data?.path || '', {
      sourceType: data?.sourceType || 'auto',
      workspaceRoots: wsRoots,
      maxImages: data?.maxImages !== undefined ? Number(data.maxImages) : 200,
      mediaBaseUrl: '',
      includeAllFiles: parseBoolFlag(data?.includeAllFiles, false),
      includeSiblings: parseBoolFlag(data?.includeSiblings, false),
    });
  });

  routes.set('POST /api/board/layout/save', (data) => {
    return effectiveImageBoardService.saveLayout(data?.sourcePath || data?.path || '', {
      sourceType: data?.sourceType || 'auto',
      viewport: data?.viewport && typeof data.viewport === 'object' ? data.viewport : null,
      items: data?.items !== undefined ? data.items : {},
      extraItems: Array.isArray(data?.extraItems) ? data.extraItems : undefined,
      removedKeys: Array.isArray(data?.removedKeys) ? data.removedKeys : undefined,
      prefs: data?.prefs && typeof data.prefs === 'object' ? data.prefs : undefined,
    });
  });

  routes.set('POST /api/board/layout/reset', (data) => {
    return effectiveImageBoardService.resetLayout(data?.sourcePath || data?.path || '', {
      sourceType: data?.sourceType || 'auto',
    });
  });

  routes.set('POST /api/board/resolve-item', (data) => {
    return effectiveImageBoardService.resolveItemOrFolder(data?.input || data?.path || '', {
      asFolderCard: data?.asFolderCard === true,
      maxImages: data?.maxImages !== undefined ? Number(data.maxImages) : 60,
      mediaBaseUrl: '',
    });
  });

  routes.set('POST /api/board/import-drop', async (data) => {
    return effectiveImageBoardService.importDroppedFile({
      dataBase64:
        typeof data?.dataBase64 === 'string'
          ? data.dataBase64
          : typeof data?.imageBase64 === 'string'
          ? data.imageBase64
          : '',
      fileName: typeof data?.fileName === 'string' ? data.fileName : '',
      mediaBaseUrl: '',
    });
  });

  routes.set('POST /api/board/thumb', async (data) => {
    return effectiveImageBoardService.getImageThumb(data?.path || '', {
      width: Number(data?.width ?? 320),
    });
  });

  routes.set('POST /api/board/save-capture', async (data) => {
    return effectiveImageBoardService.saveCompositeCapture(data?.sourcePath || data?.path || '', {
      imageBase64:
        typeof data?.imageBase64 === 'string'
          ? data.imageBase64
          : typeof data?.pngBase64 === 'string'
          ? data.pngBase64
          : '',
      tag: typeof data?.tag === 'string' ? data.tag : 'board',
    });
  });

  routes.set('POST /api/media/blob', async (data) => {
    const quality = data?.quality || stateStore.getSettings().mediaPreviewQuality || 'balanced';
    return effectiveVideoService.readMediaBlob(data?.path || '', {
      mode: data?.mode || '',
      quality,
    });
  });

  routes.set('POST /api/media/annotations/load', (data) => {
    return effectiveAnnotationStore.loadForFile(data?.path || '', {
      mediaKind: data?.mediaKind || '',
    });
  });

  routes.set('POST /api/media/annotations/save', (data) => {
    return effectiveAnnotationStore.saveForFile(data?.path || '', {
      mediaKind: data?.mediaKind || 'video',
      annotations: Array.isArray(data?.annotations) ? data.annotations : [],
      nextSeq: Number(data?.nextSeq || 1),
    });
  });

  routes.set('GET /api/media/annotations/list', (data) => {
    return effectiveAnnotationStore.listRecords({
      checkExists: parseBoolFlag(data?.checkExists, true),
      mediaKind: data?.mediaKind || '',
    });
  });

  routes.set('POST /api/media/annotations/list', (data) => {
    return effectiveAnnotationStore.listRecords({
      checkExists: parseBoolFlag(data?.checkExists, true),
      mediaKind: data?.mediaKind || '',
    });
  });

  routes.set('POST /api/media/annotations/relink', (data) => {
    return effectiveAnnotationStore.relinkRecord(data?.recordId || '', data?.targetPath || '', {
      mode: data?.mode === 'copy' ? 'copy' : 'move',
    });
  });

  routes.set('POST /api/media/annotations/delete', (data) => {
    return effectiveAnnotationStore.deleteRecord(data?.recordId || '');
  });

  routes.set('POST /api/media/annotations/prune-missing', () => {
    return effectiveAnnotationStore.pruneMissingRecords();
  });

  routes.set('POST /api/file/open-external', (data) => {
    return openExternalDocument(data?.path || '', { dryRun: Boolean(data?.dryRun) });
  });

  routes.set('POST /api/file/reveal', (data) => {
    return revealInSystemExplorer(data?.path || '', {
      preferDirectory: Boolean(data?.preferDirectory),
      dryRun: Boolean(data?.dryRun),
    });
  });

  routes.set('POST /api/composer/insert', async (data) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return makeResp(
        JSON.stringify({ ok: false, inserted: false, error: 'JSON object body required' }),
        'application/json; charset=utf-8',
        400
      );
    }
    const text = typeof data.text === 'string' ? data.text : '';
    if (!text || !text.trim()) {
      return makeResp(
        JSON.stringify({ ok: false, inserted: false, error: 'Empty text' }),
        'application/json; charset=utf-8',
        400
      );
    }
    if (text.length > 32768 || Buffer.byteLength(text, 'utf8') > 131072) {
      return makeResp(
        JSON.stringify({ ok: false, inserted: false, error: 'Text exceeds maximum length of 32768 characters' }),
        'application/json; charset=utf-8',
        413
      );
    }
    if (typeof insertIntoComposer !== 'function') {
      return { ok: false, inserted: false, reason: 'cdp_disconnected' };
    }
    return insertIntoComposer({
      text,
      conversationId: typeof data.conversationId === 'string' ? data.conversationId.trim() : '',
    });
  });

  routes.set('POST /api/launcher/generate', () => {
    const dataDir = stateStore.dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    if (process.platform === 'win32') {
      const localApp = process.env.LOCALAPPDATA || '';
      const candidates = [
        path.join(localApp, 'Programs', 'antigravity', 'Antigravity.exe'),
        path.join(localApp, 'Programs', 'Antigravity', 'Antigravity.exe'),
      ];
      const exePath = candidates.find((c) => c && fs.existsSync(c)) || candidates[0];
      const cmdPath = path.join(dataDir, 'launch_antigravity_cdp.cmd');
      const vbsPath = path.join(dataDir, 'launch_antigravity_cdp.vbs');
      // Pure 7-bit ASCII + CRLF using %LOCALAPPDATA% & %~dp0 so non-ASCII Windows usernames never break
      const vbs = [
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'Set sh = CreateObject("WScript.Shell")',
        'base = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%")',
        'exe1 = base & "\\Programs\\antigravity\\Antigravity.exe"',
        'exe2 = base & "\\Programs\\Antigravity\\Antigravity.exe"',
        'target = exe1',
        'If Not fso.FileExists(exe1) And fso.FileExists(exe2) Then target = exe2',
        'sh.Run """" & target & """ --remote-debugging-port=0 --remote-debugging-address=127.0.0.1", 1, False',
        '',
      ].join('\r\n');
      const cmd = [
        '@echo off',
        'wscript.exe //B "%~dp0launch_antigravity_cdp.vbs"',
        'exit /b 0',
        '',
      ].join('\r\n');
      fs.writeFileSync(vbsPath, vbs, 'ascii');
      fs.writeFileSync(cmdPath, cmd, 'ascii');
      return { ok: true, platform: 'win32', launcherPath: cmdPath, vbsPath, exePath };
    }
    const shPath = path.join(dataDir, 'launch_antigravity_cdp.sh');
    const sh = process.platform === 'darwin'
      ? '#!/usr/bin/env bash\nopen -a "/Applications/Antigravity.app" --args --remote-debugging-port=0 --remote-debugging-address=127.0.0.1\n'
      : '#!/usr/bin/env bash\nantigravity --remote-debugging-port=0 --remote-debugging-address=127.0.0.1 &\n';
    fs.writeFileSync(shPath, sh, { encoding: 'utf8', mode: 0o755 });
    return { ok: true, platform: process.platform, launcherPath: shPath };
  });

  routes.set('GET /api/file/raw', (data) => {
    if (!effectiveVideoService || !effectiveVideoService.verifyMediaToken(data?.token || '')) {
      return makeResp('Invalid media token', 'text/plain; charset=utf-8', 403);
    }
    const safe = resolveSafeReadPath(data?.path);
    if (!safe.ok) return makeResp(safe.error, 'text/plain; charset=utf-8', 404);
    const ext = path.extname(safe.filePath).toLowerCase();
    const contentType = getMediaMimeForExt(ext);
    let fd = null;
    try {
      fd = fs.openSync(safe.filePath, 'r');
      const fdStat = fs.fstatSync(fd);
      if (!fdStat.isFile()) {
        return makeResp('Target is not a regular file', 'text/plain; charset=utf-8', 404);
      }
      if (fdStat.size > MAX_RAW_SERVE_BYTES) {
        return makeResp('File too large for direct raw serve', 'text/plain; charset=utf-8', 413);
      }
      const targetLen = fdStat.size;
      const buf = Buffer.allocUnsafe(targetLen);
      let offset = 0;
      while (offset < targetLen) {
        const readBytes = fs.readSync(fd, buf, offset, targetLen - offset, offset);
        if (readBytes <= 0) break;
        offset += readBytes;
      }
      const finalBuf = offset === targetLen ? buf : buf.subarray(0, offset);
      const isCrossOriginMedia = /\.(?:png|jpe?g|webp|gif|avif|bmp|ico|mp4|m4v|webm|mov|mkv|avi|mp3|wav|ogg|opus|flac|m4a|aac)$/i.test(ext);
      const secHeaders = {
        'Cache-Control': 'private, max-age=60',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': isCrossOriginMedia ? 'cross-origin' : 'same-origin',
      };
      if (ext === '.svg') {
        secHeaders['Content-Disposition'] = 'attachment';
      }
      return makeResp(finalBuf, contentType, 200, secHeaders);
    } catch (err) {
      return makeResp(String(err?.message || err), 'text/plain; charset=utf-8', 500);
    } finally {
      if (fd !== null) {
        try { fs.closeSync(fd); } catch {}
      }
    }
  });

  return routes;
}
