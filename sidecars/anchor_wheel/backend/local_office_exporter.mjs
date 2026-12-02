import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { atomicMoveFileSync, atomicWriteFileSync } from './atomic_fs.mjs';
import { resolveSafeReadPath } from './security.mjs';

const HIRES_SLIDE_LIMIT = 80;
const HIRES_CACHE_MAX_DECKS = 14;
const HIRES_CACHE_MAX_BYTES = 256 * 1024 * 1024; // 256 MiB disk cache cap
const HIRES_MAX_RESPONSE_BYTES = 28 * 1024 * 1024; // 28 MiB per-deck response cap
const EXPORT_TIMEOUT_MS = 28000;
const COMPLETE_MARKER = '.complete.json';

const activeJobsByDeck = new Map();
let exportQueueChain = Promise.resolve();

function execFileAsync(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { windowsHide: true, maxBuffer: 2 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(String(stderr || stdout || err.message).trim().slice(-320) || 'Export failed'));
      } else {
        resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
      }
    });
  });
}

export function detectLocalPresentationEngine() {
  // 1. Cross-platform LibreOffice (`soffice`) — 100% headless across Windows, macOS, Linux
  const sofficeCandidates = [];
  if (process.platform === 'win32') {
    sofficeCandidates.push(
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe'
    );
  } else if (process.platform === 'darwin') {
    sofficeCandidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice');
  } else {
    sofficeCandidates.push(
      '/usr/bin/soffice',
      '/usr/local/bin/soffice',
      '/snap/bin/libreoffice',
      '/var/lib/flatpak/exports/bin/org.libreoffice.LibreOffice',
      path.join(os.homedir(), '.local', 'share', 'flatpak', 'exports', 'bin', 'org.libreoffice.LibreOffice')
    );
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(cmd, ['soffice'], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find((s) => s && fs.existsSync(s));
    if (found) sofficeCandidates.unshift(found);
  } catch {}
  for (const c of sofficeCandidates) {
    if (c && fs.existsSync(c)) {
      return { available: true, kind: 'libreoffice', label: 'LibreOffice', binary: c };
    }
  }

  // 2. Windows Microsoft PowerPoint (`WithWindow = msoFalse` windowless COM — zero window, zero focus steal)
  if (process.platform === 'win32') {
    const pptPaths = [
      'C:\\Program Files\\Microsoft Office\\root\\Office16\\POWERPNT.EXE',
      'C:\\Program Files (x86)\\Microsoft Office\\root\\Office16\\POWERPNT.EXE',
    ];
    for (const p of pptPaths) {
      if (fs.existsSync(p)) {
        return { available: true, kind: 'powerpoint_com', label: 'PowerPoint', binary: p };
      }
    }

    // 3. Windows WPS Presentation (`WPP`) fallback
    const localApp = process.env.LOCALAPPDATA || '';
    if (localApp) {
      const wpsRoot = path.join(localApp, 'Kingsoft', 'WPS Office');
      try {
        if (fs.existsSync(wpsRoot)) {
          for (const d of fs.readdirSync(wpsRoot, { withFileTypes: true })) {
            if (!d.isDirectory()) continue;
            const wpp = path.join(wpsRoot, d.name, 'office6', 'wpp.exe');
            if (fs.existsSync(wpp)) {
              return { available: true, kind: 'wps_com', label: 'WPS 演示', binary: wpp };
            }
          }
        }
      } catch {}
    }
  }

  return { available: false, kind: 'none', label: '' };
}

function measureDirBytes(dirPath) {
  let total = 0;
  try {
    for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, ent.name);
      if (ent.isFile()) {
        try { total += fs.statSync(full).size; } catch {}
      }
    }
  } catch {}
  return total;
}

function pruneOldDeckCaches(hiresRoot) {
  try {
    if (!fs.existsSync(hiresRoot)) return;
    const dirs = [];
    let totalBytes = 0;
    for (const d of fs.readdirSync(hiresRoot, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.includes('.stage.')) continue;
      const full = path.join(hiresRoot, d.name);
      try {
        const st = fs.statSync(full);
        const bytes = measureDirBytes(full);
        totalBytes += bytes;
        dirs.push({ full, mtimeMs: st.mtimeMs, bytes });
      } catch {}
    }
    if (dirs.length <= HIRES_CACHE_MAX_DECKS && totalBytes <= HIRES_CACHE_MAX_BYTES) return;
    dirs.sort((a, b) => a.mtimeMs - b.mtimeMs);
    while (dirs.length > 0 && (dirs.length > HIRES_CACHE_MAX_DECKS || totalBytes > HIRES_CACHE_MAX_BYTES)) {
      const oldest = dirs.shift();
      totalBytes -= oldest.bytes;
      try { fs.rmSync(oldest.full, { recursive: true, force: true }); } catch {}
    }
  } catch {}
}

export function readCompletedDeckCache(deckDir) {
  if (!fs.existsSync(deckDir)) return null;
  const markerPath = path.join(deckDir, COMPLETE_MARKER);
  if (!fs.existsSync(markerPath)) return null;
  let marker = null;
  try {
    marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  } catch {
    return null;
  }
  if (!marker || marker.version !== 1) return null;

  const maxRawPdfBytes = Math.floor(HIRES_MAX_RESPONSE_BYTES * 0.72);
  if (marker.mode === 'pdf') {
    const pdfPath = path.join(deckDir, 'deck.pdf');
    if (!fs.existsSync(pdfPath)) return null;
    const st = fs.statSync(pdfPath);
    if (!st.isFile() || st.size <= 0 || st.size > maxRawPdfBytes) return null;
    return {
      mode: 'pdf',
      pdfBase64: fs.readFileSync(pdfPath).toString('base64'),
    };
  }

  const collator = new Intl.Collator(undefined, { numeric: true });
  const files = fs
    .readdirSync(deckDir)
    .filter((f) => /^slide_\d+\.png$/i.test(f))
    .sort((a, b) => collator.compare(a, b));
  if (!files.length) return null;
  if (Number(marker.count || 0) > 0 && files.length !== Number(marker.count)) {
    return null;
  }
  let encodedBytes = 0;
  let truncated = false;
  const slides = [];
  for (let idx = 0; idx < files.length; idx++) {
    const full = path.join(deckDir, files[idx]);
    const st = fs.statSync(full);
    if (!st.isFile() || st.size <= 0) return null;
    const estB64 = Math.ceil((st.size * 4) / 3) + 64;
    if (encodedBytes + estB64 > HIRES_MAX_RESPONSE_BYTES && slides.length > 0) {
      truncated = true;
      break;
    }
    if (estB64 > HIRES_MAX_RESPONSE_BYTES) {
      truncated = true;
      break;
    }
    encodedBytes += estB64;
    const buf = fs.readFileSync(full);
    slides.push({
      index: idx + 1,
      dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
    });
  }
  return slides.length ? { mode: 'slides', slides, truncated } : null;
}

function finalizeStagingCacheDir(stageDir, deckDir) {
  const files = fs.readdirSync(stageDir).filter((f) => /^slide_\d+\.png$/i.test(f));
  const pdfPath = path.join(stageDir, 'deck.pdf');
  let marker = null;
  if (files.length > 0) {
    marker = { version: 1, mode: 'slides', count: files.length, completedAt: Date.now() };
  } else if (fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 0) {
    marker = { version: 1, mode: 'pdf', size: fs.statSync(pdfPath).size, completedAt: Date.now() };
  } else {
    throw new Error('本机引擎未生成任何有效幻灯片输出');
  }
  atomicWriteFileSync(path.join(stageDir, COMPLETE_MARKER), JSON.stringify(marker) + '\n', {
    encoding: 'utf8',
    mode: 0o600,
  });
  if (fs.existsSync(deckDir)) {
    // Replace stale/incomplete destination atomically if present
    try { fs.rmSync(deckDir, { recursive: true, force: true }); } catch {}
  }
  atomicMoveFileSync(stageDir, deckDir);
}

async function exportViaPowerPointOrWpsCom(filePath, outDir, useWps = false) {
  // Strictly windowless (`WithWindow = 0`), zero focus steal, and preserves any pre-existing user session
  const progIds = useWps ? "@('KWPP.Application','WPP.Application','PowerPoint.Application')" : "@('PowerPoint.Application','KWPP.Application')";
  const psScript = `
$ErrorActionPreference = 'Stop'
$srcPath = $env:AW_PPT_SRC
$outDir = $env:AW_PPT_OUT
$maxSlides = [int]$env:AW_PPT_MAX
$wasPptRunning = @(Get-Process -Name 'POWERPNT','wpp' -ErrorAction SilentlyContinue).Count -gt 0
$app = $null
$pres = $null
try {
  foreach ($pidName in ${progIds}) {
    try { $app = New-Object -ComObject $pidName; if ($app) { break } } catch {}
  }
  if (-not $app) { throw '未找到可用的本机演示组件接口' }
  try { $app.DisplayAlerts = 1 } catch {}
  # Force-disable all Office/WPS macros (msoAutomationSecurityForceDisable = 3) before opening!
  $macroDisabled = $false
  try {
    $app.AutomationSecurity = 3
    $macroDisabled = ([int]$app.AutomationSecurity -eq 3)
  } catch { $macroDisabled = $false }
  $extLower = [System.IO.Path]::GetExtension($srcPath).ToLowerInvariant()
  if (-not $macroDisabled -and ($extLower -eq '.ppt' -or $extLower -eq '.pptm' -or $extLower -eq '.ppsm')) {
    throw '无法在当前 Office 组件中强制禁用宏，已拒绝打开可能含宏的旧版演示文件'
  }
  # Open(FileName, ReadOnly=-1, Untitled=0, WithWindow=0) -> 100% hidden windowless open!
  $pres = $app.Presentations.Open($srcPath, -1, 0, 0)
  $count = [Math]::Min([int]$pres.Slides.Count, $maxSlides)
  $w = 1440
  $h = [Math]::Min(2160, [Math]::Max(540, [int][Math]::Round(1440 * ($pres.PageSetup.SlideHeight / [Math]::Max(1, $pres.PageSetup.SlideWidth)))))
  for ($i = 1; $i -le $count; $i++) {
    $dest = Join-Path $outDir ('slide_{0:D3}.png' -f $i)
    $pres.Slides.Item($i).Export($dest, 'PNG', $w, $h)
  }
} finally {
  if ($pres) {
    try { $pres.Saved = -1 } catch {}
    try { $pres.Close() } catch {}
  }
  if ($app -and -not $wasPptRunning) {
    try { $app.Quit() } catch {}
  }
  [System.GC]::Collect()
  [System.GC]::WaitForPendingFinalizers()
}
`;
  await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    {
      timeout: EXPORT_TIMEOUT_MS,
      env: {
        ...process.env,
        AW_PPT_SRC: filePath,
        AW_PPT_OUT: outDir,
        AW_PPT_MAX: String(HIRES_SLIDE_LIMIT),
      },
    }
  );
}

async function exportViaLibreOffice(sofficeBin, filePath, outDir, ffmpegBin = '') {
  // Isolated temporary LibreOffice profile per Rule 0.5 sandbox isolation
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-soffice-'));
  const profileUri = pathToFileURL(path.join(tmpWork, 'profile')).href;
  try {
    // Convert to PDF headlessly first, or single-slide PNG if pdftoppm/ffmpeg unavailable
    await execFileAsync(
      sofficeBin,
      [
        `-env:UserInstallation=${profileUri}`,
        '--headless',
        '--invisible',
        '--nologo',
        '--nofirststartwizard',
        '--convert-to',
        'pdf',
        '--outdir',
        tmpWork,
        filePath,
      ],
      { timeout: EXPORT_TIMEOUT_MS }
    );
    const pdfFile = fs.readdirSync(tmpWork).find((f) => f.toLowerCase().endsWith('.pdf'));
    if (!pdfFile) throw new Error('LibreOffice 未产出 PDF 文件');
    const pdfFull = path.join(tmpWork, pdfFile);
    const pdfStat = fs.statSync(pdfFull);
    const maxRawPdfBytes = Math.floor(HIRES_MAX_RESPONSE_BYTES * 0.72);
    if (!pdfStat.isFile() || pdfStat.size <= 0 || pdfStat.size > maxRawPdfBytes) {
      throw new Error(`LibreOffice 导出的 PDF 体积超出安全上限（${Math.round(maxRawPdfBytes / (1024 * 1024))} MB）`);
    }
    fs.copyFileSync(pdfFull, path.join(outDir, 'deck.pdf'));
  } finally {
    try { fs.rmSync(tmpWork, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); } catch {}
  }
}

/**
 * Exports 1:1 high-resolution slide images or PDF using a local windowless engine
 * (`PowerPoint COM` / `WPS` / `LibreOffice`), strictly cached by file content metadata.
 */
export async function renderSlidesWithLocalEngine(rawPath, { dataDir, dryRun = false, _exportOverride = null, _engineOverride = null } = {}) {
  const safe = resolveSafeReadPath(rawPath);
  if (!safe.ok) return { ok: false, error: safe.error };
  const ext = path.extname(safe.filePath).toLowerCase();
  if (!['.pptx', '.ppsx', '.potx', '.ppt', '.odp'].includes(ext)) {
    return { ok: false, error: `本机演示引擎不支持该扩展名：${ext}` };
  }

  const engine = _engineOverride || detectLocalPresentationEngine();
  if (!engine.available) {
    return {
      ok: false,
      unavailable: true,
      error: '未检测到本机安装的 PowerPoint、WPS 演示或 LibreOffice，已保持零依赖矢量画布模式。',
    };
  }
  if (dryRun) {
    return { ok: true, dryRun: true, engine: engine.label, kind: engine.kind, path: safe.filePath };
  }

  const hiresRoot = path.join(String(dataDir || os.tmpdir()), 'preview_cache', 'slides_hires');
  const hash = crypto
    .createHash('sha1')
    .update(`${safe.key}|${safe.stat.mtimeMs}|${safe.stat.size}|v2`)
    .digest('hex')
    .slice(0, 20);
  const deckDir = path.join(hiresRoot, hash);

  const cached = readCompletedDeckCache(deckDir);
  if (cached) {
    return { ok: true, cached: true, engine: engine.label, ...cached };
  }

  // Coalesce concurrent requests for the exact same deck key cleanly
  if (activeJobsByDeck.has(deckDir)) {
    try {
      await activeJobsByDeck.get(deckDir);
    } catch (err) {
      return { ok: false, engine: engine.label, error: `本机引擎精绘失败：${err?.message || err}` };
    }
    const afterCoalesce = readCompletedDeckCache(deckDir);
    if (afterCoalesce) {
      return { ok: true, cached: true, engine: engine.label, ...afterCoalesce };
    }
    return { ok: false, engine: engine.label, error: '本机引擎未生成任何幻灯片画面' };
  }

  // Enqueue onto serialized global queue so distinct decks never fight over Office COM / LibreOffice
  const jobPromise = (exportQueueChain = exportQueueChain
    .catch(() => {})
    .then(async () => {
      if (readCompletedDeckCache(deckDir)) return;
      fs.mkdirSync(hiresRoot, { recursive: true });
      const stageDir = path.join(hiresRoot, `${hash}.stage.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
      fs.mkdirSync(stageDir, { recursive: true });
      try {
        if (typeof _exportOverride === 'function') {
          await _exportOverride(safe.filePath, stageDir, engine);
        } else if (engine.kind === 'libreoffice') {
          await exportViaLibreOffice(engine.binary, safe.filePath, stageDir);
        } else {
          await exportViaPowerPointOrWpsCom(safe.filePath, stageDir, engine.kind === 'wps_com');
        }
        finalizeStagingCacheDir(stageDir, deckDir);
        pruneOldDeckCaches(hiresRoot);
      } catch (err) {
        try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}
        throw err;
      }
    }));

  activeJobsByDeck.set(deckDir, jobPromise);
  try {
    await jobPromise;
  } catch (err) {
    return { ok: false, engine: engine.label, error: `本机引擎精绘失败：${err?.message || err}` };
  } finally {
    if (activeJobsByDeck.get(deckDir) === jobPromise) {
      activeJobsByDeck.delete(deckDir);
    }
  }

  const fresh = readCompletedDeckCache(deckDir);
  if (fresh) {
    return { ok: true, cached: false, engine: engine.label, ...fresh };
  }
  return { ok: false, engine: engine.label, error: '本机引擎未生成任何幻灯片画面' };
}
