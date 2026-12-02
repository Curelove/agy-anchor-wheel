import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const SLEEP_ARR = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms) {
  const delay = Math.max(1, Math.floor(Number(ms) || 1));
  try {
    Atomics.wait(SLEEP_ARR, 0, 0, delay);
  } catch {
    const end = Date.now() + delay;
    while (Date.now() < end) {
      // Fallback busy wait only if Atomics.wait is unavailable
    }
  }
}

/**
 * Atomically moves `srcPath` onto `dstPath` with bounded retries for transient
 * Windows antivirus / indexer rename contention (`EPERM` / `EBUSY` / `EACCES`).
 * Never falls back to direct in-place truncation or overwriting of `dstPath`.
 */
export function atomicMoveFileSync(
  srcPath,
  dstPath,
  { retries = 6, retryDelayMs = 25, _renameFn = fs.renameSync } = {}
) {
  const maxAttempts = Math.max(1, Number(retries) || 1);
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      _renameFn(srcPath, dstPath);
      return;
    } catch (err) {
      lastErr = err;
      const code = String(err?.code || '');
      if (!TRANSIENT_RENAME_CODES.has(code) || attempt === maxAttempts - 1) {
        throw err;
      }
      sleepSyncMs(retryDelayMs * (attempt + 1));
    }
  }
  throw lastErr || new Error('Atomic file rename failed');
}

/**
 * Atomically writes `data` to `targetPath` via an exclusive same-directory temp file,
 * `fsyncSync`, and bounded-retry `renameSync`. If atomic commit fails, the temp file is
 * removed and `targetPath` is left completely untouched (never truncated in place).
 */
export function atomicWriteFileSync(
  targetPath,
  data,
  { encoding = 'utf8', mode = 0o600, retries = 6, retryDelayMs = 25, _renameFn = fs.renameSync } = {}
) {
  const absTarget = path.resolve(String(targetPath));
  const dir = path.dirname(absTarget);
  const base = path.basename(absTarget);
  fs.mkdirSync(dir, { recursive: true });

  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ''), encoding);
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);

  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    let offset = 0;
    while (offset < buf.length) {
      const n = fs.writeSync(fd, buf, offset, buf.length - offset);
      if (n <= 0) {
        throw new Error('Short write while committing temporary file');
      }
      offset += n;
    }
    try {
      fs.fsyncSync(fd);
    } catch (syncErr) {
      // Ignore fsync EINVAL/EROFS on special virtual filesystems, rethrow real I/O errors
      const code = String(syncErr?.code || '');
      if (code !== 'EINVAL' && code !== 'ENOTSUP' && code !== 'EPERM') {
        throw syncErr;
      }
    }
    fs.closeSync(fd);
    fd = null;

    atomicMoveFileSync(tmpPath, absTarget, { retries, retryDelayMs, _renameFn });
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}
