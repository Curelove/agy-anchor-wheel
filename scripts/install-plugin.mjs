import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicWriteFileSync } from '../sidecars/anchor_wheel/backend/atomic_fs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');
const PLUGIN_NAME = 'agy-anchor-wheel';
const DEFAULT_TARGET_ROOT = path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_NAME);

export const DEPLOY_ENTRIES = Object.freeze([
  'plugin.json',
  'agy-market.json',
  'package.json',
  'README.md',
  'LICENSE',
  'assets',
  'skills',
  'sidecars',
]);
export const REQUIRED_DEPLOY_ENTRIES = Object.freeze(['plugin.json', 'package.json', 'sidecars']);

function formatStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function assertNoSymlinksRecursive(rootPath, { skipNames = new Set(), label = 'path' } = {}) {
  if (!fs.existsSync(rootPath)) return;
  const rootLst = fs.lstatSync(rootPath);
  if (rootLst.isSymbolicLink()) {
    throw new Error(`Refusing to traverse symlink/junction at ${label}: ${rootPath}`);
  }
  if (!rootLst.isDirectory()) return;
  for (const ent of fs.readdirSync(rootPath, { withFileTypes: true })) {
    if (skipNames.has(ent.name)) continue;
    const full = path.join(rootPath, ent.name);
    const lst = fs.lstatSync(full);
    if (lst.isSymbolicLink()) {
      throw new Error(`Refusing to traverse symlink/junction inside ${label}: ${full}`);
    }
    if (lst.isDirectory()) {
      assertNoSymlinksRecursive(full, { skipNames, label });
    }
  }
}

function copyDirRecursiveChecked(src, dst, { skipNames = new Set(), atomic = false } = {}) {
  if (fs.existsSync(dst)) {
    const dstLst = fs.lstatSync(dst);
    if (dstLst.isSymbolicLink()) {
      throw new Error(`Refusing symlink/junction in target tree: ${dst}`);
    }
    if (!dstLst.isDirectory()) {
      fs.unlinkSync(dst);
    }
  }
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(ent.name)) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    const sLst = fs.lstatSync(s);
    if (sLst.isSymbolicLink()) {
      throw new Error(`Refusing symlink in source tree: ${s}`);
    }
    if (fs.existsSync(d)) {
      const dLst = fs.lstatSync(d);
      if (dLst.isSymbolicLink()) {
        throw new Error(`Refusing symlink/junction in target tree: ${d}`);
      }
      // Handle file <-> directory type transitions cleanly so commit & rollback cannot collide
      if (sLst.isDirectory() && !dLst.isDirectory()) {
        fs.unlinkSync(d);
      } else if (sLst.isFile() && dLst.isDirectory()) {
        fs.rmSync(d, { recursive: true, force: true });
      }
    }
    if (sLst.isDirectory()) {
      copyDirRecursiveChecked(s, d, { skipNames, atomic });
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

function pruneStaleDeployedFiles(stageDir, targetDir, { preserveTopLevel = new Set(['data', 'node_modules', '.git', 'backups']) } = {}) {
  if (!fs.existsSync(targetDir)) return;
  for (const ent of fs.readdirSync(targetDir, { withFileTypes: true })) {
    if (preserveTopLevel.has(ent.name)) continue;
    const targetChild = path.join(targetDir, ent.name);
    const stageChild = path.join(stageDir, ent.name);
    if (fs.lstatSync(targetChild).isSymbolicLink()) {
      throw new Error(`Refusing symlink/junction during stale cleanup: ${targetChild}`);
    }
    if (!fs.existsSync(stageChild)) {
      fs.rmSync(targetChild, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    } else if (ent.isDirectory() && fs.statSync(stageChild).isDirectory()) {
      pruneStaleDeployedFiles(stageChild, targetChild, { preserveTopLevel: new Set(['data', 'node_modules', '.git']) });
    }
  }
}

function pruneOldAutoBackups(backupAutoDir, maxKeep = 15) {
  if (!backupAutoDir || !fs.existsSync(backupAutoDir)) return;
  const dirs = fs
    .readdirSync(backupAutoDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  while (dirs.length > maxKeep) {
    const oldest = dirs.shift();
    fs.rmSync(path.join(backupAutoDir, oldest), { recursive: true, force: true });
  }
}

/**
 * Transactional, symlink-safe plugin installer:
 * 1. Verifies all required source entries and rejects symlinks/junctions in BOTH source & target trees.
 * 2. Stages the full payload into a same-volume staging dir before mutating targetRoot.
 * 3. Backs up previous installed copy (excluding data/), commits files atomically, prunes removed stale files,
 *    and automatically rolls back from backup on mid-deploy failure while preserving user `data/`.
 */
export function installPlugin({
  repoRoot = DEFAULT_REPO_ROOT,
  targetRoot = DEFAULT_TARGET_ROOT,
  backupAutoDir = path.join(repoRoot, 'backups', 'auto'),
  backupLatestDir = path.join(repoRoot, 'backups', 'latest-current'),
  quiet = false,
  _afterStageHook = null,
} = {}) {
  const skipDataNames = new Set(['data', 'node_modules', '.git', 'backups']);

  // 1. Pre-flight: verify required source entries & zero symlinks in source and existing target
  for (const req of REQUIRED_DEPLOY_ENTRIES) {
    const srcPath = path.join(repoRoot, req);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Required release entry missing in source repo: ${req}`);
    }
  }
  for (const entry of DEPLOY_ENTRIES) {
    const srcPath = path.join(repoRoot, entry);
    if (fs.existsSync(srcPath)) {
      assertNoSymlinksRecursive(srcPath, { skipNames: skipDataNames, label: `source:${entry}` });
    }
  }
  if (fs.existsSync(targetRoot)) {
    assertNoSymlinksRecursive(targetRoot, { skipNames: skipDataNames, label: 'targetRoot' });
  }

  // 2. Stage full payload into same-volume temporary directory before touching targetRoot
  const targetParent = path.dirname(targetRoot);
  fs.mkdirSync(targetParent, { recursive: true });
  const stageDir = path.join(
    targetParent,
    `.${path.basename(targetRoot)}.stage.${process.pid}.${crypto.randomBytes(4).toString('hex')}`
  );

  let backupPath = null;
  try {
    fs.mkdirSync(stageDir, { recursive: true });
    for (const entry of DEPLOY_ENTRIES) {
      const src = path.join(repoRoot, entry);
      const dst = path.join(stageDir, entry);
      if (!fs.existsSync(src)) continue;
      const lst = fs.lstatSync(src);
      if (lst.isDirectory()) {
        copyDirRecursiveChecked(src, dst, { skipNames: skipDataNames, atomic: false });
      } else if (lst.isFile()) {
        fs.copyFileSync(src, dst);
      }
    }

    // Verify critical staged artifacts exist before touching target
    if (!fs.existsSync(path.join(stageDir, 'plugin.json'))) {
      throw new Error('Staging verification failed: plugin.json missing');
    }

    // 3. Backup existing installed copy (excluding data/)
    if (fs.existsSync(targetRoot) && backupAutoDir) {
      const stamp = formatStamp();
      backupPath = path.join(backupAutoDir, stamp);
      copyDirRecursiveChecked(targetRoot, backupPath, { skipNames: skipDataNames, atomic: false });
      pruneOldAutoBackups(backupAutoDir, 15);
      if (!quiet) console.log(`[install] Backed up previous installed version to ${backupPath}`);
    }

    // 4. Commit from verified staging tree into targetRoot with rollback on failure
    const existedBeforeCommit = fs.existsSync(targetRoot);
    fs.mkdirSync(targetRoot, { recursive: true });
    try {
      if (typeof _afterStageHook === 'function') {
        _afterStageHook({ stageDir, targetRoot, backupPath });
      }
      copyDirRecursiveChecked(stageDir, targetRoot, { skipNames: skipDataNames, atomic: true });
      pruneStaleDeployedFiles(stageDir, targetRoot);
    } catch (commitErr) {
      if (backupPath && fs.existsSync(backupPath)) {
        try {
          copyDirRecursiveChecked(backupPath, targetRoot, { skipNames: skipDataNames, atomic: true });
          pruneStaleDeployedFiles(backupPath, targetRoot);
        } catch (rollbackErr) {
          commitErr.rollbackError = rollbackErr;
        }
      } else if (!existedBeforeCommit && fs.existsSync(targetRoot)) {
        // Clean up partial first-time install without touching any data/ directory
        try {
          for (const ent of fs.readdirSync(targetRoot, { withFileTypes: true })) {
            if (skipDataNames.has(ent.name)) continue;
            fs.rmSync(path.join(targetRoot, ent.name), { recursive: true, force: true });
          }
        } catch (cleanupErr) {
          commitErr.rollbackError = cleanupErr;
        }
      }
      throw commitErr;
    }

    // 5. Refresh backups/latest-current snapshot
    if (backupLatestDir) {
      if (fs.existsSync(backupLatestDir)) {
        fs.rmSync(backupLatestDir, { recursive: true, force: true });
      }
      copyDirRecursiveChecked(targetRoot, backupLatestDir, { skipNames: skipDataNames, atomic: false });
    }

    if (!quiet) {
      console.log(`[install] Deployed ${PLUGIN_NAME} -> ${targetRoot}`);
      console.log('[install] Preserved existing data/ directory if present.');
    }
    return { ok: true, targetRoot, backupPath };
  } finally {
    try {
      if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {}
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  installPlugin();
}
