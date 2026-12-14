import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SKIP_DIRS = new Set([
  'node_modules',
  'backups',
  'backup',
  'tests',
  'test',
  'dist',
  'build',
  '.git',
  '.vscode',
  'assets',
  'fonts',
  'images',
  'icons',
  'reports',
]);

const MAX_FILES_PER_PLUGIN = 320;
const MAX_SCAN_DEPTH = 4;
const MAX_FILE_BYTES = 384 * 1024;
const DEFAULT_TTL_MS = 15000;

const HOST_INJECT_RE =
  /(?:Page\.addScriptToEvaluateOnNewDocument|Runtime\.evaluate[\s\S]{0,160}(?:document|window|\.agy-aux-tab|aux-pane-split)|\[data-testid=["']aux-pane-split["']\]|\.agy-aux-tab|\[data-side-panel-strip|\[data-testid=["']agent-input-box["']\])/;

const CTX_WINDOW_CAPTURE_RE =
  /(?:win|window|ctxTarget\s*\(\s*\))\s*(?:\?\.|\.)?\s*(?:addEventListener|\[[^\]]*addEventListener[^\]]*\])\s*(?:\?\.)?\s*\(\s*['"]contextmenu['"][^\n]{0,220}(?:capture\s*:\s*true|,\s*true\s*\))/i;

const CTX_DOC_CAPTURE_RE =
  /(?:doc|document|D)\s*(?:\?\.|\.)\s*addEventListener\s*\(\s*['"]contextmenu['"][^\n]{0,200}(?:capture\s*:\s*true|,\s*true\s*\))/i;

const CTX_ANY_RE =
  /(?:addEventListener\s*\(\s*['"]contextmenu['"]|\.oncontextmenu\s*=)/;

const STOP_IMMEDIATE_RE = /stopImmediatePropagation\s*(?:\?\.)?\s*\(/;
const AUX_TAB_SELECTOR_RE = /(?:\.agy-aux-tab|data-side-panel-strip|side-panel-tab-strip|kind\s*[:=]\s*['"]aux-tab['"]|aux-tab)/;
const AUX_BODY_SELECTOR_RE = /(?:aux-pane-split|aux-preview|aux-image|aux-code|aux-link|artifact-view|right-pane)/;
const PREVIEW_CLICK_RE = /(?:onDocClickCapture|openUrlInBrowserPane|omniViewer|omniModule|__agPrismOmni|previewOverlay|docOverlay)/;
const VERTICAL_TABS_RE = /(?:sidePanelVerticalTabs|data-ag-vtabs|side-panel-vtabs|verticalTabs)/;
const KEYDOWN_CAPTURE_RE =
  /(?:win|window|doc|document|D|W)\s*(?:\?\.|\.)\s*addEventListener\s*\(\s*['"]keydown['"][^;\n]{0,120}(?:capture\s*:\s*true|,\s*true\s*\))/i;
const MIDDLE_OR_WHEEL_RE =
  /(?:middle-autoscroll|addEventListener\s*\(\s*['"]auxclick['"]|addEventListener\s*\(\s*['"]wheel['"][^;\n]{0,120}passive\s*:\s*false|ev\.button\s*===\s*1|e\.button\s*===\s*1|button\s*===\s*3|button\s*===\s*4)/;
const DOM_LOCALIZATION_RE = /(?:hostLocalization|host-i18n|hostI18n|translateTextNodes|TreeWalker)/;
const GLOBAL_STYLE_OVERRIDE_RE =
  /(?::root\s*\{[^}]{0,240}--(?:vscode|agy|surface|bg|fg|text|border)|(?:html|body)\s*\{[^}]{0,180}(?:font-size|zoom)\s*:|\[role=["']menu["']\]\s*\{)/i;

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function isFlagDisabled(raw) {
  if (raw === false || raw === 0) return true;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    return s === 'off' || s === 'false' || s === '0' || s === 'disabled' || s === 'none';
  }
  return false;
}

function isFlagEnabled(raw) {
  if (raw === true || raw === 1) return true;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    return s === 'on' || s === 'true' || s === '1' || s === 'enabled' || s === 'auto';
  }
  return false;
}

function readEffectiveFlag(userCfg, defaultCfg, keys = []) {
  for (const k of keys) {
    if (isPlainObject(userCfg) && Object.prototype.hasOwnProperty.call(userCfg, k)) {
      return { found: true, key: k, value: userCfg[k], fromUser: true };
    }
  }
  for (const k of keys) {
    if (isPlainObject(defaultCfg) && Object.prototype.hasOwnProperty.call(defaultCfg, k)) {
      return { found: true, key: k, value: defaultCfg[k], fromUser: false };
    }
  }
  return { found: false, key: '', value: undefined, fromUser: false };
}

async function readJsonSafe(filePath) {
  try {
    const st = await fs.promises.stat(filePath);
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const raw = await fs.promises.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function readTextBounded(filePath) {
  try {
    const st = await fs.promises.stat(filePath);
    if (!st.isFile() || st.size === 0 || st.size > MAX_FILE_BYTES) return '';
    return await fs.promises.readFile(filePath, 'utf8');
  } catch {
    return '';
  }
}

async function collectPluginCodeFiles(pluginDir) {
  const files = [];
  const queue = [{ dir: pluginDir, depth: 0 }];
  while (queue.length && files.length < MAX_FILES_PER_PLUGIN) {
    const { dir, depth } = queue.shift();
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (files.length >= MAX_FILES_PER_PLUGIN) break;
      if (!e.name || e.name.startsWith('.')) continue;
      if (e.isDirectory()) {
        if (depth < MAX_SCAN_DEPTH && !SKIP_DIRS.has(e.name.toLowerCase())) {
          queue.push({ dir: path.join(dir, e.name), depth: depth + 1 });
        }
      } else if (
        e.isFile() &&
        /\.(?:m?js|cjs)$/i.test(e.name) &&
        !/(?:\.test|\.spec)\.(?:m?js|cjs)$/i.test(e.name)
      ) {
        files.push(path.join(dir, e.name));
      }
    }
  }
  return files;
}

function extractPackedDockI18nMap(texts) {
  for (const txt of texts) {
    if (!txt || !txt.includes('wsContextMenu') || !txt.includes("'zh-CN'")) continue;
    const keys = [];
    const kSection = /var\s+K\s*=\s*\[\]\.concat\(([\s\S]*?)\);/.exec(txt);
    if (!kSection) continue;
    const kRe = /'([^']+)'\.split\('\|'\)/g;
    let m;
    while ((m = kRe.exec(kSection[1])) !== null) {
      keys.push(...m[1].split('|'));
    }
    const zhSection = /'zh-CN'\s*:\s*\[([\s\S]*?)\]\.join\('\|'\)\.split\('\|'\)/.exec(txt);
    if (!zhSection) continue;
    const vals = [];
    const vRe = /'([^']+)'/g;
    while ((m = vRe.exec(zhSection[1])) !== null) {
      vals.push(...m[1].split('|'));
    }
    if (!keys.length || keys.length !== vals.length) continue;
    const map = Object.create(null);
    for (let i = 0; i < keys.length; i++) map[keys[i]] = vals[i];
    return map;
  }
  return null;
}

function extractSwitchLabelHint(texts, keyPattern) {
  for (const txt of texts) {
    if (!txt) continue;
    const m = keyPattern.exec(txt);
    if (m && m[1]) {
      const cleaned = m[1].trim();
      if (cleaned.length >= 2 && cleaned.length <= 42) return cleaned;
    }
  }
  return '';
}

export function sanitizeConflictIdList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawList) {
    const clean = String(item || '').trim().slice(0, 96);
    if (!clean || !/^[a-zA-Z0-9._:/-]{1,96}$/.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 64) break;
  }
  return out;
}

export function normalizeSeverityRank(sev) {
  if (sev === 'confirmed') return 3;
  if (sev === 'potential') return 2;
  return 1;
}

export function summarizeConflicts(items = [], ignoredIds = []) {
  const ignoredSet = new Set(sanitizeConflictIdList(ignoredIds));
  const active = [];
  const ignored = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.id) continue;
    if (ignoredSet.has(item.id)) ignored.push(item);
    else active.push(item);
  }
  active.sort((a, b) => normalizeSeverityRank(b.severity) - normalizeSeverityRank(a.severity));
  const confirmedCount = active.filter((x) => x.severity === 'confirmed').length;
  const potentialCount = active.filter((x) => x.severity === 'potential').length;
  const noticeCount = active.filter((x) => x.severity === 'notice').length;
  const actionableCount = confirmedCount + potentialCount;
  const areas = Array.from(
    new Set(
      active
        .filter((x) => x.severity === 'confirmed' || x.severity === 'potential')
        .flatMap((x) => (Array.isArray(x.areas) && x.areas.length ? x.areas : [x.area || 'interaction']))
    )
  );
  return {
    totalActive: active.length,
    actionableCount,
    confirmedCount,
    potentialCount,
    noticeCount,
    ignoredCount: ignored.length,
    shouldExpandTab: actionableCount > 0,
    highestSeverity: confirmedCount > 0 ? 'confirmed' : potentialCount > 0 ? 'potential' : noticeCount > 0 ? 'notice' : 'none',
    affectedAreas: areas,
    activeItems: active,
    ignoredItems: ignored,
  };
}

export class ConflictScanner {
  constructor(opts = {}) {
    this.pluginRoot = opts.pluginRoot ? path.resolve(String(opts.pluginRoot)) : '';
    this.ownPluginId = String(opts.ownPluginId || 'agy-anchor-wheel').trim() || 'agy-anchor-wheel';
    this.ttlMs = Number.isFinite(Number(opts.ttlMs)) ? Math.max(1000, Number(opts.ttlMs)) : DEFAULT_TTL_MS;

    if (opts.pluginsDir) {
      this.pluginsDir = path.resolve(String(opts.pluginsDir));
    } else if (this.pluginRoot && path.basename(path.dirname(this.pluginRoot)).toLowerCase() === 'plugins') {
      this.pluginsDir = path.dirname(this.pluginRoot);
    } else {
      this.pluginsDir = path.join(os.homedir(), '.gemini', 'config', 'plugins');
    }

    this.configPath = opts.configPath
      ? path.resolve(String(opts.configPath))
      : path.join(path.dirname(this.pluginsDir), 'config.json');

    this._cache = null;
    this._cacheKey = '';
    this._cacheTs = 0;
    this._inFlight = null;
  }

  getCachedResult() {
    return this._cache ? { ...this._cache } : null;
  }

  async _computeFingerprint() {
    const parts = [];
    try {
      const cst = await fs.promises.stat(this.configPath);
      parts.push(`cfg:${cst.mtimeMs}:${cst.size}`);
    } catch {
      parts.push('cfg:none');
    }
    try {
      const entries = await fs.promises.readdir(this.pluginsDir, { withFileTypes: true });
      const names = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== this.ownPluginId)
        .map((e) => e.name)
        .sort();
      for (const name of names) {
        const pDir = path.join(this.pluginsDir, name);
        const dirSt = await fs.promises.stat(pDir).catch(() => null);
        const cfgSt = await fs.promises.stat(path.join(pDir, 'config.json')).catch(() => null);
        const pjSt = await fs.promises.stat(path.join(pDir, 'plugin.json')).catch(() => null);
        parts.push(`${name}:${dirSt?.mtimeMs || 0}:${cfgSt?.mtimeMs || 0}:${pjSt?.mtimeMs || 0}`);
      }
    } catch {
      parts.push('dir:none');
    }
    return parts.join('|');
  }

  async _scanSinglePlugin(dirName, pluginDir, enabledState, currentSettings) {
    const manifest = (await readJsonSafe(path.join(pluginDir, 'plugin.json'))) || {};
    const userCfg = await readJsonSafe(path.join(pluginDir, 'config.json'));
    const defaultCfg = await readJsonSafe(path.join(pluginDir, 'config.example.json'));
    const displayName = String(manifest.displayName || manifest.name || dirName).trim() || dirName;
    const version = String(manifest.version || '').trim();
    const versionTag = version ? `v${version.replace(/^v/i, '')}` : '';
    const sourceLabel = versionTag ? `${displayName}（${versionTag}）` : displayName;

    const files = await collectPluginCodeFiles(pluginDir);
    const sig = {
      injectsHostUi: false,
      ctxWindowCapture: false,
      ctxDocCapture: false,
      ctxAny: false,
      ctxStopImmediate: false,
      ctxTouchesTabs: false,
      ctxTouchesBody: false,
      previewAndLinks: false,
      verticalTabsCode: false,
      keydownCapture: false,
      middleOrWheel: false,
      domLocalization: false,
      globalStyleOverride: false,
      localeTexts: [],
      matchedFiles: {
        contextmenu: [],
        preview: [],
        tabs: [],
        input: [],
        i18n: [],
        css: [],
      },
    };

    for (const file of files) {
      const rel = path.relative(pluginDir, file).replace(/\\/g, '/');
      const txt = await readTextBounded(file);
      if (!txt) continue;

      if (/dock-i18n-cjk/i.test(rel)) {
        sig.localeTexts.unshift(txt);
      } else if (/i18n|locale/i.test(rel) && sig.localeTexts.length < 10) {
        sig.localeTexts.push(txt);
      }

      if (!sig.injectsHostUi && HOST_INJECT_RE.test(txt)) {
        sig.injectsHostUi = true;
      }

      const hasCtxWin = CTX_WINDOW_CAPTURE_RE.test(txt);
      const hasCtxDoc = CTX_DOC_CAPTURE_RE.test(txt);
      const hasCtxAny = hasCtxWin || hasCtxDoc || CTX_ANY_RE.test(txt);
      if (hasCtxAny) {
        sig.ctxAny = true;
        if (hasCtxWin) sig.ctxWindowCapture = true;
        if (hasCtxDoc) sig.ctxDocCapture = true;
        if (STOP_IMMEDIATE_RE.test(txt)) sig.ctxStopImmediate = true;
        if (sig.matchedFiles.contextmenu.length < 4) sig.matchedFiles.contextmenu.push(rel);
      }

      if (/context[-_]?menu/i.test(rel) || hasCtxAny) {
        if (AUX_TAB_SELECTOR_RE.test(txt)) {
          sig.ctxTouchesTabs = true;
          if (sig.matchedFiles.contextmenu.length < 4 && !sig.matchedFiles.contextmenu.includes(rel)) {
            sig.matchedFiles.contextmenu.push(rel);
          }
        }
        if (AUX_BODY_SELECTOR_RE.test(txt)) {
          sig.ctxTouchesBody = true;
        }
      }

      if (PREVIEW_CLICK_RE.test(txt)) {
        sig.previewAndLinks = true;
        if (sig.matchedFiles.preview.length < 3) sig.matchedFiles.preview.push(rel);
      }

      if (VERTICAL_TABS_RE.test(txt)) {
        sig.verticalTabsCode = true;
        if (sig.matchedFiles.tabs.length < 3) sig.matchedFiles.tabs.push(rel);
      }

      if (KEYDOWN_CAPTURE_RE.test(txt)) {
        sig.keydownCapture = true;
        if (sig.matchedFiles.input.length < 3) sig.matchedFiles.input.push(rel);
      }

      if (MIDDLE_OR_WHEEL_RE.test(txt)) {
        sig.middleOrWheel = true;
        if (sig.matchedFiles.input.length < 3 && !sig.matchedFiles.input.includes(rel)) {
          sig.matchedFiles.input.push(rel);
        }
      }

      if (DOM_LOCALIZATION_RE.test(txt)) {
        sig.domLocalization = true;
        if (sig.matchedFiles.i18n.length < 2) sig.matchedFiles.i18n.push(rel);
      }

      if (
        !file.endsWith('.css') &&
        /(?:createElement\s*\(\s*['"]style['"]\s*\)|\.textContent\s*=|insertRule\s*\()/.test(txt) &&
        GLOBAL_STYLE_OVERRIDE_RE.test(txt)
      ) {
        sig.globalStyleOverride = true;
        if (sig.matchedFiles.css.length < 2) sig.matchedFiles.css.push(rel);
      }
    }

    const pluginMeta = {
      id: dirName,
      displayName,
      version,
      enabled: enabledState,
      injectsHostUi: sig.injectsHostUi,
    };

    // Only plugins that actually inject into Antigravity's desktop window can collide with UI interactions
    if (!sig.injectsHostUi) {
      return { pluginMeta, items: [] };
    }

    const items = [];
    const dockI18n = extractPackedDockI18nMap(sig.localeTexts);
    const dockCtxLabel = dockI18n?.wsContextMenu
      ? `${dockI18n.tabWorkspace || '工作区'} → ${dockI18n.wsGrpModelInput || '模型与输入'} → ${dockI18n.wsContextMenu}`
      : '';
    const dockOmniLabel = dockI18n?.wsOmniModule
      ? `${dockI18n.tabWorkspace || '工作区'} → ${dockI18n.wsGrpSidebar || '侧栏与阅读'} → ${dockI18n.wsOmniModule}`
      : '';
    const ctxSwitchHint =
      dockCtxLabel ||
      extractSwitchLabelHint(sig.localeTexts, /rowContextMenuTitle\s*:\s*\[\s*['"]([^'"]+)['"]/) ||
      extractSwitchLabelHint(sig.localeTexts, /contextMenuTitle\s*:\s*\[\s*['"]([^'"]+)['"]/);
    const omniSwitchHint =
      dockOmniLabel ||
      extractSwitchLabelHint(sig.localeTexts, /setOmniTitle\s*:\s*\[\s*['"]([^'"]+)['"]/) ||
      extractSwitchLabelHint(sig.localeTexts, /omni(?:Module)?Title\s*:\s*\[\s*['"]([^'"]+)['"]/);
    const i18nSwitchHint =
      dockI18n?.sysHostLoc ||
      extractSwitchLabelHint(sig.localeTexts, /(?:setHostLoc|hostLocalization|rowHostLoc)[A-Za-z]*Title\s*:\s*\[\s*['"]([^'"]+)['"]/);

    // 1. Right-click context menu interception (Tabs and/or Right-pane content)
    const ownTabCtxOn = currentSettings?.tabContextMenuEnabled !== false;
    const ownSelCtxOn = currentSettings?.rightPaneSelectionMenuEnabled !== false;
    const ctxFlag = readEffectiveFlag(userCfg, defaultCfg, ['contextMenu', 'customContextMenu', 'rightClickMenu']);
    const ctxEnabled = ctxFlag.found ? !isFlagDisabled(ctxFlag.value) : true;
    const hitsOurTabs = ownTabCtxOn && sig.ctxTouchesTabs;
    const hitsOurBody = ownSelCtxOn && sig.ctxTouchesBody && (sig.ctxWindowCapture || sig.ctxTouchesTabs);
    if (ctxEnabled && (hitsOurTabs || hitsOurBody)) {
      const touchesBoth = hitsOurTabs && hitsOurBody;
      const isStrongHijack = sig.ctxWindowCapture && sig.ctxStopImmediate;
      const rightWheelAlsoAffected = currentSettings?.wheelTriggerButton === 'right';
      const areas = touchesBoth ? ['tabs', 'preview', 'interaction'] : hitsOurTabs ? ['tabs', 'interaction'] : ['preview', 'interaction'];
      const title = touchesBoth
        ? '右侧标签与正文右键菜单冲突'
        : hitsOurTabs
        ? '右侧标签右键菜单冲突'
        : '右侧正文右键菜单冲突';
      const summary = touchesBoth
        ? `${displayName} 也在接管右侧标签和正文右键，点击时会先弹出它的菜单。`
        : hitsOurTabs
        ? `${displayName} 也在接管右侧标签右键，点击时会先弹出它的菜单。`
        : `${displayName} 也在接管右侧正文右键，点击时会先弹出它的菜单。`;

      const details = [
        isStrongHijack
          ? `${sourceLabel} 将右键监听挂在更外层窗口并阻止了事件继续传递，本插件在底层无法强行盖过，只能由其中一方关闭右键菜单接管。`
          : `${sourceLabel} 同样监听了右侧栏鼠标右键，两个插件的菜单会互相争夺。`,
      ];
      if (rightWheelAlsoAffected) {
        details.push('另外你当前将轮盘触发键设为了鼠标右键，长按呼出轮盘时也可能受到干扰。');
      }

      const suggestions = [
        `保留 ${displayName} 的右键菜单（推荐退让）：点下方「停用本插件右键菜单」，由锚点轮盘让出右侧右键接管即可彻底消除冲突。`,
        ctxSwitchHint
          ? `保留锚点轮盘的右键菜单：底层无法绕过对方拦截，需到 ${displayName} 设置中关闭「${ctxSwitchHint}」，或停用对方插件。`
          : `保留锚点轮盘的右键菜单：底层无法绕过对方拦截，需到 ${displayName} 设置中关闭其自定义右键菜单，或停用对方插件。`,
      ];

      items.push({
        id: `${dirName}:right_click_menu`,
        kind: 'right_click_menu',
        severity: isStrongHijack ? 'confirmed' : 'potential',
        area: hitsOurTabs ? 'tabs' : 'preview',
        areas,
        sourceId: dirName,
        sourceName: displayName,
        sourceVersion: version,
        title,
        summary,
        why: details.join(' '),
        switchName: ctxSwitchHint || (ctxFlag.key ? `配置项 ${ctxFlag.key}` : ''),
        evidence: [
          `来源插件：${sourceLabel}（已启用）`,
          ctxFlag.found
            ? `对方状态：${ctxSwitchHint || ctxFlag.key} 已开启${ctxFlag.fromUser ? '' : '（默认开启）'}`
            : '检测依据：代码内存在窗口级右键拦截逻辑',
        ],
        suggestions,
        quickAction: { kind: 'disable_own_ctx_menu', label: '停用本插件右键菜单' },
        detectedBy: 'static',
      });
    }

    // 2. Right-pane document preview & conversation link click overlap
    const previewFlag = readEffectiveFlag(userCfg, defaultCfg, ['omniModule', 'docPreview', 'filePreview', 'previewViewer']);
    const previewEnabled = previewFlag.found ? !isFlagDisabled(previewFlag.value) : sig.previewAndLinks;
    if (sig.previewAndLinks && previewEnabled) {
      items.push({
        id: `${dirName}:preview_and_links`,
        kind: 'preview_and_links',
        severity: 'potential',
        area: 'preview',
        areas: ['preview'],
        sourceId: dirName,
        sourceName: displayName,
        sourceVersion: version,
        title: '文件预览与链接点击可能重叠',
        summary: `${displayName} 也开启了右侧文件预览与链接接管，打开文档时两套预览可能互相覆盖。`,
        why: `${sourceLabel} 会监听链接点击并接管右侧预览区域；当锚点轮盘同时开启自动预览时，两边可能同时响应同一个文件。`,
        switchName: omniSwitchHint || '右侧预览增强开关',
        evidence: [
          `来源插件：${sourceLabel}（已启用）`,
          previewFlag.found
            ? `对方状态：「${omniSwitchHint || '右侧预览增强'}」已开启`
            : '检测依据：同时包含链接点击接管与右侧预览层逻辑',
        ],
        suggestions: [
          '由本插件退让：点下方「调整本插件预览」进入「内容预览」，按需关闭同类文件的自动接管即可。',
          `或保留本插件预览：到 ${displayName} 设置中关闭「${omniSwitchHint || '右侧预览增强'}」。`,
        ],
        quickAction: { label: '调整本插件预览', targetTab: 'preview' },
        detectedBy: 'static',
      });
    }

    // 3. Right-side tab bar vertical layout override (only when actually turned ON in sibling config)
    const vtabsFlag = readEffectiveFlag(userCfg, defaultCfg, ['sidePanelVerticalTabs', 'verticalTabs']);
    if (sig.verticalTabsCode && vtabsFlag.found && isFlagEnabled(vtabsFlag.value)) {
      items.push({
        id: `${dirName}:vertical_tabs_layout`,
        kind: 'vertical_tabs_layout',
        severity: 'confirmed',
        area: 'tabs',
        areas: ['tabs'],
        sourceId: dirName,
        sourceName: displayName,
        sourceVersion: version,
        title: '右侧标签栏排布方式冲突',
        summary: `${displayName} 已开启竖排标签栏，可能与本插件的顶部伴生条、标签折叠及层级导览互相遮挡。`,
        why: `${sourceLabel} 正在改写右侧原生标签栏的排布结构，锚点轮盘依赖原生标签栏来挂载顶部伴生条并定位当前标签。`,
        switchName: vtabsFlag.key || '竖排标签栏',
        evidence: [
          `来源插件：${sourceLabel}（已启用）`,
          `对方配置状态：${vtabsFlag.key} = ${String(vtabsFlag.value)}`,
        ],
        suggestions: [
          `如顶部按钮错位或被挤出画面，建议在 ${displayName} 中关闭竖排标签栏，改用锚点轮盘的「竖向层级树」查看多层标签。`,
        ],
        quickAction: { label: '查看层级树设置', targetTab: 'modes' },
        detectedBy: 'static',
      });
    }

    // 4. Middle-click / mouse side-button / non-passive wheel overlap (only when relevant to user's settings)
    const usesMiddleOrSide =
      !currentSettings ||
      currentSettings.middleMode !== 'off' &&
        (currentSettings.wheelTriggerButton === 'middle' ||
          currentSettings.wheelTriggerButton === 'back' ||
          currentSettings.wheelTriggerButton === 'forward');
    if (sig.middleOrWheel && usesMiddleOrSide) {
      items.push({
        id: `${dirName}:pointer_wheel_overlap`,
        kind: 'pointer_wheel_overlap',
        severity: 'notice',
        area: 'interaction',
        areas: ['interaction'],
        sourceId: dirName,
        sourceName: displayName,
        sourceVersion: version,
        title: '鼠标中键或滚轮存在共同监听',
        summary: `${displayName} 也监听了鼠标中键或滚轮事件，平时一般互不影响，如遇滚轮卡顿或按中键呼不出轮盘可留意此处。`,
        why: `${sourceLabel} 在窗口中绑定了鼠标中键/侧键或滚轮交互逻辑；若你同时使用鼠标中键呼出锚点轮盘，在少数页面下可能出现按键争抢。`,
        switchName: '',
        evidence: [
          `来源插件：${sourceLabel}（已启用）`,
          '检测依据：发现鼠标中键、侧键或非被动滚轮监听',
        ],
        suggestions: [
          '如遇到按中键时滚轮乱跳或轮盘出不来，可在「交互模式与图解」里给轮盘加上 Alt/Ctrl 组合键，或改用快捷键触发。',
        ],
        quickAction: { label: '调整轮盘触发方式', targetTab: 'modes' },
        detectedBy: 'static',
      });
    }

    // 5. Host UI auto-localization / DOM text mutation (notice only — does not auto-expand alarm tab by itself)
    const i18nFlag = readEffectiveFlag(userCfg, defaultCfg, ['hostLocalization', 'uiLocalization', 'autoTranslateUi']);
    if (sig.domLocalization && (!i18nFlag.found || !isFlagDisabled(i18nFlag.value))) {
      items.push({
        id: `${dirName}:dom_text_mutation`,
        kind: 'dom_text_mutation',
        severity: 'notice',
        area: 'appearance',
        areas: ['appearance'],
        sourceId: dirName,
        sourceName: displayName,
        sourceVersion: version,
        title: '界面文字实时翻译正在运行',
        summary: `${displayName} 开启了界面汉化，通常不会影响使用，但偶尔可能改写官方按钮文字或略微增加页面刷新开销。`,
        why: `${sourceLabel} 会持续监听并替换软件界面上的英文文字；锚点轮盘自身界面已加防翻译标记，但若软件更新后个别原生按钮失灵，可先排查此项。`,
        switchName: i18nSwitchHint || '界面汉化开关',
        evidence: [
          `来源插件：${sourceLabel}（已启用）`,
          i18nFlag.found
            ? `对方设置状态：「${i18nSwitchHint || '界面汉化'}」当前已开启`
            : '检测依据：检测到界面文字替换模块',
        ],
        suggestions: [
          '日常可放心保持开启；仅当发现页面卡顿或原生菜单识别异常时，再尝试临时关闭对比。',
        ],
        quickAction: null,
        detectedBy: 'static',
      });
    }

    // 6. Broad global CSS / theme overrides (notice only)
    if (sig.globalStyleOverride) {
      items.push({
        id: `${dirName}:global_css_override`,
        kind: 'global_css_override',
        severity: 'notice',
        area: 'appearance',
        areas: ['appearance'],
        sourceId: dirName,
        sourceName: displayName,
        sourceVersion: version,
        title: '全局配色或样式规则叠加',
        summary: `${displayName} 修改了全局外观变量或公共样式；如发现锚点轮盘配色发灰或字号偏大，可在「外观与高级」切为固定主题。`,
        why: `${sourceLabel} 注入了面向全局窗口的配色与样式规则；当锚点轮盘主题设为「跟随系统」时会继承这些全局样式。`,
        switchName: '',
        evidence: [
          `来源插件：${sourceLabel}（已启用）`,
          '检测依据：样式表包含全局 :root 变量或通用菜单样式规则',
        ],
        suggestions: [
          '如果按钮边框、字号或底色看起来不协调，在「外观与高级」里将锚点轮盘切为任意一套内置固定主题即可彻底隔离。',
        ],
        quickAction: { label: '切换固定主题', targetTab: 'storage' },
        detectedBy: 'static',
      });
    }

    return { pluginMeta, items };
  }

  async scan({ force = false, currentSettings = null } = {}) {
    const now = Date.now();
    const fp = await this._computeFingerprint();
    const settingsSig = currentSettings
      ? `${currentSettings.wheelTriggerButton || ''}|${currentSettings.middleMode || ''}|${currentSettings.tabCustomHotkey || ''}|${currentSettings.closeAllTabsHotkey || ''}|${currentSettings.tabContextMenuEnabled !== false ? 1 : 0}|${currentSettings.rightPaneSelectionMenuEnabled !== false ? 1 : 0}`
      : '';
    const fullKey = `${fp}::${settingsSig}`;

    if (!force && this._cache && this._cacheKey === fullKey && now - this._cacheTs < this.ttlMs) {
      return { ...this._cache, fromCache: true };
    }
    if (this._inFlight) return this._inFlight;

    this._inFlight = (async () => {
      const startedAt = Date.now();
      const cfg = (await readJsonSafe(this.configPath)) || {};
      const pluginCfgMap = isPlainObject(cfg.plugins) ? cfg.plugins : {};

      let entries = [];
      let pluginsDirReadable = true;
      try {
        entries = await fs.promises.readdir(this.pluginsDir, { withFileTypes: true });
      } catch {
        pluginsDirReadable = false;
      }

      const scannedPlugins = [];
      const disabledPlugins = [];
      const items = [];

      const dirNames = entries
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== this.ownPluginId)
        .map((e) => e.name)
        .sort();

      for (const dirName of dirNames) {
        const entryCfg = isPlainObject(pluginCfgMap[dirName]) ? pluginCfgMap[dirName] : null;
        if (entryCfg && entryCfg.enabled === false) {
          disabledPlugins.push(dirName);
          continue;
        }
        const pluginDir = path.join(this.pluginsDir, dirName);
        const { pluginMeta, items: foundItems } = await this._scanSinglePlugin(
          dirName,
          pluginDir,
          true,
          currentSettings
        );
        scannedPlugins.push(pluginMeta);
        items.push(...foundItems);
      }

      const result = {
        ok: true,
        scannedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        pluginsDirReadable,
        scannedCount: scannedPlugins.length,
        disabledCount: disabledPlugins.length,
        uiInjectingCount: scannedPlugins.filter((p) => p.injectsHostUi).length,
        scannedPlugins,
        items,
      };
      this._cache = result;
      this._cacheKey = fullKey;
      this._cacheTs = Date.now();
      return { ...result, fromCache: false };
    })();

    try {
      return await this._inFlight;
    } finally {
      this._inFlight = null;
    }
  }
}
