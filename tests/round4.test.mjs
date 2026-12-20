import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { AnnotationStore, computeMediaFingerprint, sanitizeAnnotationsList } from '../sidecars/anchor_wheel/backend/annotation_store.mjs';
import { StateStore, DEFAULT_SETTINGS, sanitizeSettings } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import '../sidecars/anchor_wheel/shared/nav_shared.js';
import '../sidecars/anchor_wheel/shared/media_studio.js';

const NavShared = globalThis.AnchorWheelNavShared;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PLUGIN_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8')).version;

function findBrowserExe() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.env.AW_CI_BROWSER === '1'
      ? ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium']
      : [];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

async function waitForPortFile(userDataDir, timeoutMs = 10000) {
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  const start = Date.now();
  while (Date.now() < start + timeoutMs) {
    if (fs.existsSync(portFile)) {
      const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
      const port = Number(lines[0]);
      if (lines.length >= 2 && Number.isInteger(port) && port > 0 && port <= 65535) {
        try {
          const probe = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(800) });
          if (probe.ok) return port;
        } catch {}
      }
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error('Timed out waiting for headless Chromium DevToolsActivePort');
}

class MiniCdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.pending = new Map();
    this.errors = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push(
          msg.params?.exceptionDetails?.exception?.description ||
            msg.params?.exceptionDetails?.text ||
            'Runtime exception'
        );
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalAsync(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res?.result?.value;
  }
}

function makeSampleBuffer(seedByte, size = 250 * 1024) {
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i += 4096) {
    buf[i] = (seedByte + (i / 4096)) & 0xff;
    buf[Math.min(size - 1, i + 77)] = (seedByte * 7 + i) & 0xff;
  }
  buf[0] = seedByte;
  buf[Math.floor(size / 2)] = (seedByte + 33) & 0xff;
  buf[size - 1] = (seedByte + 99) & 0xff;
  return buf;
}

test('Round 4 Unit 1: AnnotationStore full edge-case battery (exact, rename, move, duplicate copy, missing, zero-byte, corrupt self-heal)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-annstore-'));
  const dataDir = path.join(tmpDir, 'data');
  const mediaDir = path.join(tmpDir, 'media');
  const movedDir = path.join(tmpDir, 'moved_media');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(movedDir, { recursive: true });

  try {
    const clipA = path.join(mediaDir, 'shot_alpha.mp4');
    const clipARenamed = path.join(mediaDir, 'shot_alpha_final.mp4');
    const clipAMoved = path.join(movedDir, 'shot_alpha_v2.mp4');
    const clipACopy = path.join(movedDir, 'shot_alpha_copy.mp4');
    const clipSameSizeDiffContent = path.join(mediaDir, 'shot_same_size_other.mp4');
    const zeroA = path.join(mediaDir, 'empty_a.mp4');
    const zeroB = path.join(mediaDir, 'empty_b.mp4');
    const missingFile = path.join(mediaDir, 'never_existed.mp4');

    const bufA = makeSampleBuffer(0x21, 260 * 1024);
    const bufB = makeSampleBuffer(0x55, 260 * 1024);
    fs.writeFileSync(clipA, bufA);
    fs.writeFileSync(clipSameSizeDiffContent, bufB);
    fs.writeFileSync(zeroA, Buffer.alloc(0));
    fs.writeFileSync(zeroB, Buffer.alloc(0));

    // Fingerprint distinctness & zero-byte protection
    const fpA = computeMediaFingerprint(clipA);
    const fpB = computeMediaFingerprint(clipSameSizeDiffContent);
    const fpZeroA = computeMediaFingerprint(zeroA);
    assert.equal(fpA.exists, true);
    assert.ok(fpA.fingerprint.length === 64);
    assert.notEqual(fpA.fingerprint, fpB.fingerprint, 'Same-size files with different bytes must not collide');
    assert.equal(fpZeroA.fingerprint, '', 'Zero-byte files must not produce a content fingerprint');

    // Sanitizer strips base64 bloat like snapshotDataUrl
    const sanitized = sanitizeAnnotationsList([
      {
        id: 'ann_1',
        seq: 1,
        color: '#ff4d6d',
        note: '底部字幕被遮挡',
        status: 'pending',
        anchors: [
          {
            id: 'anc_1',
            timeSec: 2.3456,
            frameNo: 70,
            snapshotDataUrl: 'data:image/png;base64,HUGE_BLOAT_STRING',
            shapes: [{ id: 's1', type: 'rect', color: '#ff4d6d', x1: 0.1, y1: 0.85, x2: 0.4, y2: 0.96 }],
          },
        ],
      },
    ]);
    assert.equal(sanitized[0].anchors[0].snapshotDataUrl, undefined, 'snapshotDataUrl must be stripped');
    assert.equal(sanitized[0].anchors[0].timeSec, 2.346);

    const store = new AnnotationStore(dataDir);

    // 1. Save & exact load across new store instance
    const saveRes = store.saveForFile(clipA, {
      mediaKind: 'video',
      nextSeq: 2,
      annotations: sanitized,
    });
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.pendingCount, 1);

    const storeReload = new AnnotationStore(dataDir);
    const rawDiskText = fs.readFileSync(path.join(dataDir, 'media_annotations.json'), 'utf8');
    assert.equal(rawDiskText.includes('HUGE_BLOAT_STRING'), false);

    const exactLoad = storeReload.loadForFile(clipA, { mediaKind: 'video' });
    assert.equal(exactLoad.ok, true);
    assert.equal(exactLoad.matchType, 'exact');
    assert.equal(exactLoad.fileExists, true);
    assert.equal(exactLoad.record.annotations.length, 1);
    assert.equal(exactLoad.record.annotations[0].note, '底部字幕被遮挡');

    // Same-size different-content file must NOT match
    const noHitOther = storeReload.loadForFile(clipSameSizeDiffContent, { mediaKind: 'video' });
    assert.equal(noHitOther.matchType, 'none');
    assert.equal(noHitOther.record, null);

    // 2. Unambiguous rename in same folder -> auto-migrated!
    fs.renameSync(clipA, clipARenamed);
    const renameLoad = storeReload.loadForFile(clipARenamed, { mediaKind: 'video' });
    assert.equal(renameLoad.ok, true);
    assert.equal(renameLoad.matchType, 'renamed_auto');
    assert.equal(renameLoad.migratedFrom.fileName, 'shot_alpha.mp4');
    assert.equal(renameLoad.record.fileName, 'shot_alpha_final.mp4');
    assert.equal(renameLoad.record.annotations[0].note, '底部字幕被遮挡');

    // 3. Unambiguous move across folders -> auto-migrated!
    fs.renameSync(clipARenamed, clipAMoved);
    const moveLoad = storeReload.loadForFile(clipAMoved, { mediaKind: 'video' });
    assert.equal(moveLoad.ok, true);
    assert.equal(moveLoad.matchType, 'renamed_auto');
    assert.equal(moveLoad.migratedFrom.fileName, 'shot_alpha_final.mp4');
    assert.equal(moveLoad.record.fileName, 'shot_alpha_v2.mp4');

    // 4. Duplicate copy (original STILL exists) -> duplicate_prompt, non-destructive copy relink!
    fs.copyFileSync(clipAMoved, clipACopy);
    const dupLoad = storeReload.loadForFile(clipACopy, { mediaKind: 'video' });
    assert.equal(dupLoad.ok, true);
    assert.equal(dupLoad.matchType, 'duplicate_prompt');
    assert.equal(dupLoad.record, null);
    assert.equal(dupLoad.duplicateCandidates.length, 1);
    assert.equal(dupLoad.duplicateCandidates[0].fileExists, true);

    const copyRelink = storeReload.relinkRecord(dupLoad.duplicateCandidates[0].recordId, clipACopy, { mode: 'copy' });
    assert.equal(copyRelink.ok, true);
    assert.equal(copyRelink.mode, 'copy');
    assert.equal(copyRelink.record.annotations.length, 1);
    // Original record remains untouched
    const stillOrig = storeReload.loadForFile(clipAMoved, { mediaKind: 'video' });
    assert.equal(stillOrig.matchType, 'exact');
    assert.equal(stillOrig.record.annotations.length, 1);

    // 5. Missing/deleted file never throws, listed with fileExists: false, can relink or prune
    const missingLoad = storeReload.loadForFile(missingFile, { mediaKind: 'video' });
    assert.equal(missingLoad.ok, true);
    assert.equal(missingLoad.fileExists, false);
    assert.equal(missingLoad.matchType, 'none');

    fs.unlinkSync(clipACopy);
    const listedBeforePrune = storeReload.listRecords({ checkExists: true });
    const copyEntry = listedBeforePrune.records.find((r) => r.fileName === 'shot_alpha_copy.mp4');
    assert.ok(copyEntry, 'Deleted file annotation archive must still be preserved');
    assert.equal(copyEntry.fileExists, false);

    // Relink moved record onto clipSameSizeDiffContent via move mode
    const moveRelink = storeReload.relinkRecord(copyEntry.recordId, clipSameSizeDiffContent, { mode: 'move' });
    assert.equal(moveRelink.ok, true);
    assert.equal(moveRelink.record.fileName, 'shot_same_size_other.mp4');

    // Create another missing record to verify pruneMissingRecords
    fs.unlinkSync(clipAMoved);
    const pruneRes = storeReload.pruneMissingRecords();
    assert.equal(pruneRes.ok, true);
    assert.equal(pruneRes.removedCount, 1);

    // 6. Zero-byte files must NEVER auto-migrate to each other
    storeReload.saveForFile(zeroA, {
      mediaKind: 'video',
      annotations: [{ id: 'z1', seq: 1, color: '#ff4d6d', note: '空文件测试', status: 'pending', anchors: [] }],
    });
    fs.unlinkSync(zeroA);
    const zeroBLoad = storeReload.loadForFile(zeroB, { mediaKind: 'video' });
    assert.equal(zeroBLoad.matchType, 'none', 'Zero-byte file must never steal another zero-byte file record');

    // 7. Saving empty annotations removes the record cleanly
    const clearRes = storeReload.saveForFile(clipSameSizeDiffContent, { mediaKind: 'video', annotations: [] });
    assert.equal(clearRes.ok, true);
    assert.equal(clearRes.deleted, true);

    // 8. Corrupt JSON self-healing creates backup and recovers cleanly
    fs.writeFileSync(path.join(dataDir, 'media_annotations.json'), '{not valid json!!!', 'utf8');
    const healedStore = new AnnotationStore(dataDir);
    assert.equal(healedStore.listRecords().records.length, 0);
    const backups = fs.readdirSync(dataDir).filter((n) => n.startsWith('media_annotations.corrupt.'));
    assert.ok(backups.length >= 1, 'Corrupt store file must be backed up automatically');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Round 4 Unit 2: StateStore 4-edge defaults, backward-compatible migration & nav_shared configurable seek/modifier hotkey matching', () => {
  // New defaults: bottom expanded compact toolbar, 0.5 center offset, 0.92 opacity
  assert.equal(DEFAULT_SETTINGS.videoFullscreenControlMode, 'bottom_bar');
  assert.equal(DEFAULT_SETTINGS.videoFullscreenStripSide, 'bottom');
  assert.equal(DEFAULT_SETTINGS.videoFullscreenStripOffset, 0.5);
  assert.equal(DEFAULT_SETTINGS.videoFullscreenToolbarCollapsed, false);
  assert.equal(DEFAULT_SETTINGS.videoFullscreenStripPinned, false);
  assert.equal(DEFAULT_SETTINGS.videoFullscreenStripOpacity, 0.92);
  assert.equal(DEFAULT_SETTINGS.mediaSeekBackHotkey, 'ArrowLeft');
  assert.equal(DEFAULT_SETTINGS.mediaSeekFwdHotkey, 'ArrowRight');
  assert.equal(DEFAULT_SETTINGS.mediaSeekUnit, 'frames');
  assert.equal(DEFAULT_SETTINGS.mediaSeekStepBase, 5);
  assert.equal(DEFAULT_SETTINGS.mediaSeekStepShift, 1);
  assert.equal(DEFAULT_SETTINGS.mediaSeekStepCtrl, 30);
  assert.equal(DEFAULT_SETTINGS.mediaSeekStepAlt, 150);

  // Backward-compatible migration:
  // 1) Legacy bottom_bar without explicit side -> bottom
  const migBottom = sanitizeSettings({ videoFullscreenControlMode: 'bottom_bar' });
  assert.equal(migBottom.videoFullscreenStripSide, 'bottom');
  assert.equal(migBottom.videoFullscreenControlMode, 'bottom_bar');

  // 2) Legacy side_strip + left/right -> preserved as narrow vertical strip
  const migLeft = sanitizeSettings({ videoFullscreenControlMode: 'side_strip', videoFullscreenStripSide: 'left', videoFullscreenStripOpacity: 48 });
  assert.equal(migLeft.videoFullscreenStripSide, 'left');
  assert.equal(migLeft.videoFullscreenControlMode, 'side_strip');
  assert.equal(migLeft.videoFullscreenStripOpacity, 0.48);

  const migRight = sanitizeSettings({ videoFullscreenControlMode: 'side_strip', videoFullscreenStripSide: 'right' });
  assert.equal(migRight.videoFullscreenStripSide, 'right');
  assert.equal(migRight.videoFullscreenControlMode, 'side_strip');

  // 3) Legacy side_strip without side -> right
  const migSideDefault = sanitizeSettings({ videoFullscreenControlMode: 'side_strip' });
  assert.equal(migSideDefault.videoFullscreenStripSide, 'right');

  // 4) New 4-edge values, offset clamping, opacity clamping, and hotkey sanitization
  const s = sanitizeSettings({
    videoFullscreenStripSide: 'top',
    videoFullscreenStripOffset: 1.4,
    videoFullscreenToolbarCollapsed: true,
    videoFullscreenStripPinned: true,
    videoFullscreenStripOpacity: 150,
    mediaSeekBackHotkey: 'KeyJ',
    mediaSeekFwdHotkey: '',
    mediaSeekUnit: 'seconds',
    mediaSeekStepBase: 5,
    mediaSeekStepShift: 0,
    mediaSeekStepCtrl: -12,
    mediaSeekStepAlt: 60,
    mediaFrameBackHotkey: 'KeyD',
    mediaFrameFwdHotkey: 'KeyF',
    mediaFullscreenHotkey: 'Enter',
  });
  assert.equal(s.videoFullscreenStripSide, 'top');
  assert.equal(s.videoFullscreenControlMode, 'bottom_bar');
  assert.equal(s.videoFullscreenStripOffset, 0.92);
  assert.equal(s.videoFullscreenToolbarCollapsed, true);
  assert.equal(s.videoFullscreenStripPinned, true);
  assert.equal(s.videoFullscreenStripOpacity, 1);
  assert.equal(s.mediaSeekBackHotkey, 'J');
  assert.equal(s.mediaSeekFwdHotkey, '');
  assert.equal(s.mediaSeekUnit, 'seconds');
  assert.equal(s.mediaSeekStepBase, 5);
  assert.equal(s.mediaSeekStepShift, 0);
  assert.equal(s.mediaSeekStepCtrl, 30);
  assert.equal(s.mediaSeekStepAlt, 60);
  assert.equal(s.mediaFrameBackHotkey, 'D');
  assert.equal(s.mediaFrameFwdHotkey, 'F');
  assert.equal(s.mediaFullscreenHotkey, 'Enter');

  // Persistence round-trip
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-state-'));
  try {
    const st1 = new StateStore(tmpDir);
    st1.updateSettings({
      videoFullscreenStripSide: 'left',
      videoFullscreenStripOffset: 0.25,
      videoFullscreenToolbarCollapsed: true,
      videoFullscreenStripPinned: true,
      videoFullscreenStripOpacity: 0.72,
      mediaSeekUnit: 'seconds',
      mediaSeekStepBase: 5,
      mediaSeekStepShift: 1,
      mediaSeekStepCtrl: 30,
      mediaSeekStepAlt: 60,
      mediaFrameBackHotkey: 'D',
      mediaFrameFwdHotkey: 'F',
    });
    st1.flush();

    const st2 = new StateStore(tmpDir);
    const loaded = st2.getSettings();
    assert.equal(loaded.videoFullscreenStripSide, 'left');
    assert.equal(loaded.videoFullscreenControlMode, 'side_strip');
    assert.equal(loaded.videoFullscreenStripOffset, 0.25);
    assert.equal(loaded.videoFullscreenToolbarCollapsed, true);
    assert.equal(loaded.videoFullscreenStripPinned, true);
    assert.equal(loaded.videoFullscreenStripOpacity, 0.72);
    assert.equal(loaded.mediaSeekUnit, 'seconds');
    assert.equal(loaded.mediaSeekStepAlt, 60);
    assert.equal(loaded.mediaFrameBackHotkey, 'D');
    assert.equal(loaded.mediaFrameFwdHotkey, 'F');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Client seek key matcher (base / shift / ctrl / alt / multi-mod rejection)
  assert.equal(
    NavShared.matchesMediaSeekKeyEvent({ code: 'ArrowRight', key: 'ArrowRight', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }, 'ArrowRight'),
    'base'
  );
  assert.equal(
    NavShared.matchesMediaSeekKeyEvent({ code: 'ArrowRight', key: 'ArrowRight', altKey: false, ctrlKey: false, shiftKey: true, metaKey: false }, 'ArrowRight'),
    'shift'
  );
  assert.equal(
    NavShared.matchesMediaSeekKeyEvent({ code: 'ArrowRight', key: 'ArrowRight', altKey: false, ctrlKey: true, shiftKey: false, metaKey: false }, 'ArrowRight'),
    'ctrl'
  );
  assert.equal(
    NavShared.matchesMediaSeekKeyEvent({ code: 'ArrowRight', key: 'ArrowRight', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false }, 'ArrowRight'),
    'alt'
  );
  assert.equal(
    NavShared.matchesMediaSeekKeyEvent({ code: 'ArrowRight', key: 'ArrowRight', altKey: true, ctrlKey: true, shiftKey: false, metaKey: false }, 'ArrowRight'),
    null,
    'Multi-modifier combo must be ignored cleanly'
  );
  assert.equal(
    NavShared.matchesMediaSeekKeyEvent({ code: 'KeyL', key: 'l', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }, 'L'),
    'base'
  );
  assert.equal(
    NavShared.formatMediaHotkeyLabel('ArrowLeft', { allowBareArrows: true }),
    '←'
  );
  assert.equal(
    NavShared.formatMediaHotkeyLabel('ArrowRight', { allowBareArrows: true }),
    '→'
  );
});

test('Round 4 Integration 3: Standalone HTTP routes /api/media/annotations/* handle save, rename recovery, list, relink & prune', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-http-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });

  const vid1 = path.join(wsDir, 'take_01.mp4');
  const vidRenamed = path.join(wsDir, 'take_01_cut.mp4');
  const vidOther = path.join(wsDir, 'take_02.mp4');
  fs.writeFileSync(vid1, makeSampleBuffer(0x7a, 180 * 1024));
  fs.writeFileSync(vidOther, makeSampleBuffer(0x3b, 180 * 1024));

  const inst = await startServer({ standalone: true, noCdp: true, noUpdateCheck: true, dataDir, workspaceRoots: [wsDir] });
  const baseUrl = `http://127.0.0.1:${inst.port}`;

  try {
    const authHeaders = { 'X-Sidecar-Token': inst.authToken };
    const postJson = async (p, body) => {
      const r = await fetch(`${baseUrl}${p}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken },
        body: JSON.stringify(body),
      });
      return r.json();
    };

    const saved = await postJson('/api/media/annotations/save', {
      path: vid1,
      mediaKind: 'video',
      nextSeq: 2,
      annotations: [
        {
          id: 'ann_http_1',
          seq: 1,
          color: '#38bdf8',
          note: 'HTTP 持久化未发批注',
          status: 'pending',
          anchors: [{ id: 'anc_h1', timeSec: 1.5, frameNo: 45, shapes: [{ id: 'sh_h1', type: 'rect', color: '#38bdf8', x1: 0.2, y1: 0.7, x2: 0.5, y2: 0.9 }] }],
        },
      ],
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.pendingCount, 1);

    // Rename real file on disk -> load on new path auto-migrates
    fs.renameSync(vid1, vidRenamed);
    const loaded = await postJson('/api/media/annotations/load', { path: vidRenamed, mediaKind: 'video' });
    assert.equal(loaded.ok, true);
    assert.equal(loaded.matchType, 'renamed_auto');
    assert.equal(loaded.migratedFrom.fileName, 'take_01.mp4');
    assert.equal(loaded.record.annotations[0].note, 'HTTP 持久化未发批注');

    const listed = await (await fetch(`${baseUrl}/api/media/annotations/list?mediaKind=video`, { headers: authHeaders })).json();
    assert.equal(listed.ok, true);
    assert.equal(listed.records.length, 1);
    assert.equal(listed.records[0].fileName, 'take_01_cut.mp4');

    // Copy relink onto vidOther
    const relinked = await postJson('/api/media/annotations/relink', {
      recordId: listed.records[0].recordId,
      targetPath: vidOther,
      mode: 'copy',
    });
    assert.equal(relinked.ok, true);
    assert.equal(relinked.record.fileName, 'take_02.mp4');

    // Delete vidRenamed from disk and prune missing
    fs.unlinkSync(vidRenamed);
    const pruned = await postJson('/api/media/annotations/prune-missing', {});
    assert.equal(pruned.ok, true);
    assert.equal(pruned.removedCount, 1);

    const listedAfter = await (await fetch(`${baseUrl}/api/media/annotations/list`, { headers: authHeaders })).json();
    assert.equal(listedAfter.records.length, 1);
    assert.equal(listedAfter.records[0].fileName, 'take_02.mp4');

    const deleted = await postJson('/api/media/annotations/delete', { recordId: listedAfter.records[0].recordId });
    assert.equal(deleted.ok, true);
    assert.equal(deleted.deleted, true);
  } finally {
    await inst.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('Round 4 E2E 4 (Headless Chromium): 4-edge dockable fullscreen toolbar, zero-shift hover handle, decoupled panel, per-stroke inline note, Mode 1 wheel/Tab guard, container-type unlock, rename recovery & 4-tab settings', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge binary available for Round 4 E2E test');
    return;
  }

  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-e2e-'));
  let browserProc = null;
  let ws = null;

  try {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-component-extensions-with-background-pages',
      '--disable-sync',
      '--disable-default-apps',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--window-size=1440,940',
      'about:blank',
    ];
    browserProc = spawn(browserExe, args, { stdio: 'ignore', windowsHide: true });
    const debugPort = await waitForPortFile(profileDir);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page') || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl);

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 940,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const loadShared = (rel) => fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', rel), 'utf8');
    const wheelCss = loadShared('shared/wheel_styles.css');
    const navSharedJs = loadShared('shared/nav_shared.js');
    const soundwaveJs = loadShared('shared/soundwave_orb.js');
    const wheelJs = loadShared('shared/radial_wheel.js');
    const bilateralJs = loadShared('shared/bilateral_wheel.js');
    const aeTreeJs = loadShared('shared/ae_tree.js');
    const settingsModalJs = loadShared('shared/settings_modal.js');
    const fileFinderJs = loadShared('shared/file_finder_modal.js');
    const mdJs = loadShared('shared/markdown_render.js');
    const mediaStudioJs = loadShared('shared/media_studio.js');
    const docViewerJs = loadShared('shared/doc_viewer.js');
    const nativeJs = loadShared('native/native_enhancer.js');

    const res = await cdp.evalAsync(`(async () => {
      document.body.style.margin = '0';
      document.body.style.width = '1440px';
      document.body.style.height = '940px';
      document.body.style.background = '#111319';

      const root = document.createElement('div');
      root.id = 'root';
      document.body.appendChild(root);

      const cid = '11111111-2222-3333-4444-555555555555';
      root.setAttribute('data-cascade-id', cid);
      const vidUriA = 'file:///c%3A/Users/demo/shot_r4.mp4';
      const vidPathA = 'C:\\\\Users\\\\demo\\\\shot_r4.mp4';
      const vidUriB = 'file:///c%3A/Users/demo/shot_r4_renamed.mp4';
      const vidPathB = 'C:\\\\Users\\\\demo\\\\shot_r4_renamed.mp4';

      const storeState = {
        sidePanelV2: {
          conversationPanes: {
            [cid]: {
              activeTabId: 'file__' + vidUriA,
              tabs: [
                { id: 'file__' + vidUriA, isPreview: false, content: { type: 'fileView', fileView: { fileUri: vidUriA, cascadeId: cid } } },
              ],
            },
          },
          overviewPanelOpen: {},
        },
      };
      const reduxListeners = [];
      const reduxStore = {
        getState: () => storeState,
        subscribe: (fn) => { reduxListeners.push(fn); return () => {}; },
        dispatch: () => {},
      };
      const browserCtx = {
        openUrlInBrowserPane: () => {},
        getTargetTreeId: () => ({ kind: 'cascadeId', cascadeId: cid }),
      };

      const split = document.createElement('div');
      split.setAttribute('data-testid', 'aux-pane-split');
      split.style.cssText = 'position:fixed;left:480px;top:0;width:960px;height:940px;display:flex;';
      const right = document.createElement('div');
      right.style.cssText = 'flex:1;display:flex;height:100%;';
      const col = document.createElement('div');
      col.className = 'flex flex-col browser-hole-ancestor';
      col.style.cssText = 'flex:1;display:flex;flex-direction:column;height:100%;';
      const tabBar = document.createElement('div');
      tabBar.className = 'agy-layout-vars shrink-0 flex items-center';
      const tabBtn = document.createElement('div');
      tabBtn.className = 'agy-aux-tab';
      tabBtn.textContent = 'shot_r4.mp4';
      tabBar.appendChild(tabBtn);
      const contentWrap = document.createElement('div');
      contentWrap.className = 'flex-grow basis-0 overflow-hidden';
      contentWrap.style.cssText = 'flex:1;position:relative;display:flex;flex-direction:column;min-height:0;';
      const unsupported = document.createElement('div');
      unsupported.setAttribute('data-testid', 'binary-file-no-preview');
      unsupported.textContent = 'Preview is not available';
      contentWrap.appendChild(unsupported);
      col.append(tabBar, contentWrap);
      right.appendChild(col);
      split.appendChild(right);
      root.appendChild(split);

      root.__reactContainer$test = {
        memoizedProps: { store: reduxStore, value: browserCtx },
        child: null,
        sibling: null,
      };

      let savedSettings = {
        theme: 'obsidian',
        explicitThemePanelScope: 'controls_only',
        uiClickMotionEnabled: true,
        videoWheelZoomEnabled: true,
        mediaPreviewEnabled: true,
        mediaPreviewStrategy: 'always_plugin',
        richDocAutoPreview: true,
        autoCheckUpdates: false,
        mediaShortcutsEnabled: true,
        mediaPlayPauseHotkey: 'Space',
        mediaAuxShortcutsEnabled: true,
        mediaSeekBackHotkey: 'ArrowLeft',
        mediaSeekFwdHotkey: 'ArrowRight',
        mediaSeekUnit: 'frames',
        mediaSeekStepBase: 5,
        mediaSeekStepShift: 1,
        mediaSeekStepCtrl: 30,
        mediaSeekStepAlt: 150,
        videoFullscreenControlMode: 'bottom_bar',
        videoFullscreenStripPinned: false,
        videoFullscreenStripSide: 'bottom',
        videoFullscreenStripOffset: 0.5,
        videoFullscreenToolbarCollapsed: false,
        videoFullscreenStripOpacity: 0.92,
        tabCustomHotkey: 'Tab',
      };

      // In-memory mock annotation store simulating exact + renamed_auto recovery
      const memAnnotRecords = new Map();
      let simulatedRenamedFromA = false;
      let saveRpcCalls = 0;

      window.__agAnchorWheelCall = (raw) => {
        const req = JSON.parse(raw);
        let reply = { ok: true };
        if (req.action === 'getBoot') {
          reply = {
            ok: true,
            version: ${JSON.stringify(PLUGIN_VERSION)},
            settings: { ...savedSettings },
            session: { groups: [], history: { entries: [], index: -1 }, recentlyEvicted: [] },
            ffmpegStatus: { ok: true, available: true, source: 'system', downloading: false },
          };
        } else if (req.action === 'updateSettings') {
          savedSettings = { ...savedSettings, ...(req.settings || {}) };
          reply = { ok: true, settings: { ...savedSettings } };
        } else if (req.action === 'prepareVideo') {
          reply = {
            ok: true,
            format: 'video',
            path: req.path,
            title: String(req.path || '').split(/[\\\\/]/).pop() || 'shot_r4.mp4',
            badge: 'MP4',
            status: 'ready',
            direct: true,
            width: 1280,
            height: 720,
            fps: 30,
            durationSec: 20.0,
            videoCodec: 'h264',
            audioCodec: 'aac',
            hasAlpha: false,
            hasFfmpeg: true,
            sizeBytes: 204800,
            streamUrl: '',
            videoMeta: { width: 1280, height: 720, duration: 20.0, fps: 30, codec: 'h264', audioCodec: 'aac', hasAudio: true },
          };
        } else if (req.action === 'loadMediaAnnotations') {
          const key = String(req.path || '').toLowerCase();
          if (memAnnotRecords.has(key)) {
            reply = { ok: true, matchType: 'exact', fileExists: true, record: JSON.parse(JSON.stringify(memAnnotRecords.get(key))), duplicateCandidates: [] };
          } else if (simulatedRenamedFromA && key === vidPathB.toLowerCase() && memAnnotRecords.has(vidPathA.toLowerCase())) {
            const migrated = JSON.parse(JSON.stringify(memAnnotRecords.get(vidPathA.toLowerCase())));
            migrated.filePath = vidPathB;
            migrated.fileName = 'shot_r4_renamed.mp4';
            memAnnotRecords.delete(vidPathA.toLowerCase());
            memAnnotRecords.set(key, migrated);
            reply = {
              ok: true,
              matchType: 'renamed_auto',
              fileExists: true,
              migratedFrom: { filePath: vidPathA, fileName: 'shot_r4.mp4' },
              record: JSON.parse(JSON.stringify(migrated)),
              duplicateCandidates: [],
            };
          } else {
            reply = { ok: true, matchType: 'none', fileExists: true, record: null, duplicateCandidates: [] };
          }
        } else if (req.action === 'saveMediaAnnotations') {
          saveRpcCalls += 1;
          const key = String(req.path || '').toLowerCase();
          if (Array.isArray(req.annotations) && req.annotations.length > 0) {
            memAnnotRecords.set(key, {
              recordId: 'rec_1',
              filePath: req.path,
              fileName: String(req.path || '').split(/[\\\\/]/).pop(),
              mediaKind: req.mediaKind || 'video',
              nextSeq: req.nextSeq || 2,
              annotations: req.annotations,
              updatedAt: Date.now(),
            });
          } else {
            memAnnotRecords.delete(key);
          }
          reply = { ok: true, pendingCount: (req.annotations || []).length, totalCount: (req.annotations || []).length };
        } else if (req.action === 'listMediaAnnotations') {
          const recs = Array.from(memAnnotRecords.values()).map((r) => ({
            recordId: r.recordId,
            filePath: r.filePath,
            fileName: r.fileName,
            mediaKind: r.mediaKind,
            pendingCount: r.annotations.filter((a) => a.status !== 'sent').length,
            sentCount: r.annotations.filter((a) => a.status === 'sent').length,
            totalCount: r.annotations.length,
            previewNote: r.annotations[0]?.note || '',
            updatedAt: r.updatedAt,
            fileExists: true,
          }));
          reply = { ok: true, records: recs };
        } else if (req.action === 'getMediaWaveform') {
          reply = { ok: true, hasAudio: true, duration: 20.0, buckets: 120, peaks: Array(120).fill(0.42), peakDb: -7.1 };
        } else if (req.action === 'getVideoSprite' || req.action === 'readMediaBlob') {
          reply = { ok: false };
        } else if (req.action === 'getBacklinks') {
          reply = { ok: true, backlinks: [], outlinks: [] };
        } else if (req.action === 'getNavContext') {
          reply = { ok: true, categories: [], ancestors: [] };
        }
        setTimeout(() => window.__agAnchorWheelResolve?.(req.id, reply), 5);
      };

      window.__agAnchorWheelBoot = {
        settings: { ...savedSettings },
        wheelCss: ${JSON.stringify(wheelCss)},
        version: ${JSON.stringify(PLUGIN_VERSION)},
        ffmpegStatus: { ok: true, available: true, source: 'system', downloading: false },
      };

      const evalScript = (code) => (0, eval)(code);
      evalScript(${JSON.stringify(navSharedJs)});
      evalScript(${JSON.stringify(soundwaveJs)});
      evalScript(${JSON.stringify(wheelJs)});
      evalScript(${JSON.stringify(bilateralJs)});
      evalScript(${JSON.stringify(aeTreeJs)});
      evalScript(${JSON.stringify(settingsModalJs)});
      evalScript(${JSON.stringify(fileFinderJs)});
      evalScript(${JSON.stringify(mdJs)});
      evalScript(${JSON.stringify(mediaStudioJs)});
      evalScript(${JSON.stringify(docViewerJs)});
      evalScript(${JSON.stringify(nativeJs)});

      const waitUntil = async (fn, ms = 5000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (fn()) return true;
          await new Promise((r) => setTimeout(r, 35));
        }
        return false;
      };

      await waitUntil(() => Boolean(document.querySelector('.aw-video-frame')));

      const stubVideo = () => {
        const vEl = document.querySelector('video.aw-video-el');
        const state = { time: 2.0, paused: true, rate: 1, plays: 0, pauses: 0 };
        Object.defineProperty(vEl, 'videoWidth', { configurable: true, get: () => 1280 });
        Object.defineProperty(vEl, 'videoHeight', { configurable: true, get: () => 720 });
        Object.defineProperty(vEl, 'duration', { configurable: true, get: () => 20.0 });
        Object.defineProperty(vEl, 'currentTime', {
          configurable: true,
          get: () => state.time,
          set: (val) => { state.time = Math.max(0, Math.min(20.0, Number(val) || 0)); },
        });
        Object.defineProperty(vEl, 'paused', { configurable: true, get: () => state.paused });
        Object.defineProperty(vEl, 'playbackRate', {
          configurable: true,
          get: () => state.rate,
          set: (val) => { state.rate = Number(val) || 1; },
        });
        vEl.play = () => { state.plays += 1; state.paused = false; vEl.dispatchEvent(new Event('play')); return Promise.resolve(); };
        vEl.pause = () => { state.pauses += 1; state.paused = true; vEl.dispatchEvent(new Event('pause')); };
        vEl.style.width = '880px';
        vEl.style.height = '495px';
        return { vEl, state };
      };

      const { state: vState } = stubVideo();
      const stageEl = document.querySelector('.aw-video-stage');
      const frameEl = document.querySelector('.aw-video-frame');

      // ── 1. FULLSCREEN DUAL-LAYER SYSTEM (4-EDGE TOOLBAR + ZERO-SHIFT HOVER + DECOUPLED PANEL + INLINE NOTE + CONTAINER UNLOCK + WHEEL/TAB GUARD) ──
      stageEl.requestFullscreen = () => Promise.reject(new Error('audit window fallback'));
      document.querySelector('[data-aw-vid-act="fullscreen"]').click();
      await new Promise((r) => setTimeout(r, 100));

      const viewerEl = document.querySelector('.aw-doc-viewer');
      const fsStageRect = stageEl.getBoundingClientRect();
      const viewerContainerTypeInFs = viewerEl ? getComputedStyle(viewerEl).containerType : '';
      const toolbarEl = document.querySelector('.aw-fs-toolbar');
      const fsEdgeInitial = toolbarEl?.getAttribute('data-edge');
      const fsOrientationInitial = toolbarEl?.getAttribute('data-orientation');
      const fsCollapsedInitial = toolbarEl?.getAttribute('data-collapsed');
      const fsPanelInitial = stageEl.getAttribute('data-aw-fs-panel');

      // 1a. Collapse to edge handle and verify hover causes strictly 0px geometry shift!
      document.querySelector('[data-aw-fs-act="collapse"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const edgeTab = document.querySelector('.aw-fs-edge-tab');
      const rectBeforeHover = toolbarEl.getBoundingClientRect();
      edgeTab.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true }));
      edgeTab.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      toolbarEl.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 80));
      const rectAfterHover = toolbarEl.getBoundingClientRect();
      const hoverShiftMax = Math.max(
        Math.abs(rectAfterHover.left - rectBeforeHover.left),
        Math.abs(rectAfterHover.top - rectBeforeHover.top),
        Math.abs(rectAfterHover.width - rectBeforeHover.width),
        Math.abs(rectAfterHover.height - rectBeforeHover.height)
      );
      edgeTab.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));

      // Click collapsed edge handle to expand
      edgeTab.click();
      await new Promise((r) => setTimeout(r, 60));
      const fsCollapsedAfterExpand = toolbarEl.getAttribute('data-collapsed');

      // 1b. 4-edge smooth drag & magnetic snap (bottom -> right -> top -> left -> bottom)
      const dragToolbarTo = async (targetX, targetY) => {
        const grip = document.querySelector('.aw-fs-grip');
        const gr = grip.getBoundingClientRect();
        const sx = gr.left + gr.width / 2;
        const sy = gr.top + gr.height / 2;
        grip.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 51, button: 0, clientX: sx, clientY: sy, bubbles: true }));
        grip.dispatchEvent(new PointerEvent('pointermove', { pointerId: 51, button: 0, clientX: targetX, clientY: targetY, bubbles: true }));
        const midState = {
          dragging: toolbarEl.getAttribute('data-dragging'),
          guideVisible: !document.querySelector('.aw-fs-dock-guide')?.hidden,
        };
        grip.dispatchEvent(new PointerEvent('pointerup', { pointerId: 51, button: 0, clientX: targetX, clientY: targetY, bubbles: true }));
        await new Promise((r) => setTimeout(r, 60));
        return {
          ...midState,
          edge: toolbarEl.getAttribute('data-edge'),
          orientation: toolbarEl.getAttribute('data-orientation'),
          width: Math.round(toolbarEl.getBoundingClientRect().width),
        };
      };
      const snapRight = await dragToolbarTo(1418, 460);
      const snapTop = await dragToolbarTo(720, 18);
      const snapLeft = await dragToolbarTo(20, 480);
      const snapBottom = await dragToolbarTo(720, 918);

      // 1c. Mode 1 Fullscreen Guard: middle-button hold wheel & Tab must NOT open wheel/tree in fullscreen
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const tabTreeOpenedInFs = Boolean(document.querySelector('.aw-wheel-backdrop[data-open="1"]'));
      frameEl.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 59, button: 1, clientX: 600, clientY: 420, bubbles: true }));
      await new Promise((r) => setTimeout(r, 220));
      const holdWheelOpenedInFs = Boolean(document.querySelector('.aw-wheel-backdrop[data-open="1"]'));
      frameEl.dispatchEvent(new PointerEvent('pointerup', { pointerId: 59, button: 1, clientX: 600, clientY: 420, bubbles: true }));

      // 1d. Decoupled annotMode vs fsAnnotPanelOpen + per-stroke inline note + drawing avoid + live sync + drag + non-blocking stroke #2
      document.querySelector('[data-aw-fs-act="annot"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const panelAfterAnnotEnable = stageEl.getAttribute('data-aw-fs-panel');

      const canvasFs = document.querySelector('.aw-video-annot-canvas');
      const vrFs = document.querySelector('video.aw-video-el').getBoundingClientRect();
      canvasFs.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 31, button: 0, clientX: vrFs.left + vrFs.width * 0.28, clientY: vrFs.top + vrFs.height * 0.30, bubbles: true }));
      const drawingAvoidDuringStroke = toolbarEl.getAttribute('data-drawing-avoid');
      canvasFs.dispatchEvent(new PointerEvent('pointermove', { pointerId: 31, button: 0, clientX: vrFs.left + vrFs.width * 0.48, clientY: vrFs.top + vrFs.height * 0.56, bubbles: true }));
      canvasFs.dispatchEvent(new PointerEvent('pointerup', { pointerId: 31, button: 0, clientX: vrFs.left + vrFs.width * 0.48, clientY: vrFs.top + vrFs.height * 0.56, bubbles: true }));
      await new Promise((r) => setTimeout(r, 90));

      const drawingAvoidAfterStroke = toolbarEl.getAttribute('data-drawing-avoid');
      const panelAfterStroke1 = stageEl.getAttribute('data-aw-fs-panel');
      const inlineNoteEl = document.querySelector('.aw-fs-inline-note');
      const inlineOpenAfterStroke1 = Boolean(inlineNoteEl && !inlineNoteEl.hidden);
      const srFs = stageEl.getBoundingClientRect();
      const ir1 = inlineNoteEl.getBoundingClientRect();
      const inlineInsideStage1 = ir1.left >= srFs.left - 1 && ir1.right <= srFs.right + 1 && ir1.top >= srFs.top - 1 && ir1.bottom <= srFs.bottom + 1;

      // Type live into inline input & drag inline card header
      const inlineInput = document.querySelector('.aw-fs-inline-input');
      inlineInput.value = '底部全屏无遮挡批注持久化测试';
      inlineInput.dispatchEvent(new Event('input', { bubbles: true }));

      const inlineHead = document.querySelector('[data-aw-fs-inline-drag="1"]');
      const hr = inlineHead.getBoundingClientRect();
      inlineHead.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 32, button: 0, clientX: hr.left + 20, clientY: hr.top + 8, bubbles: true }));
      inlineHead.dispatchEvent(new PointerEvent('pointermove', { pointerId: 32, button: 0, clientX: hr.left + 95, clientY: hr.top + 35, bubbles: true }));
      inlineHead.dispatchEvent(new PointerEvent('pointerup', { pointerId: 32, button: 0, clientX: hr.left + 95, clientY: hr.top + 35, bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      const irDragged = inlineNoteEl.getBoundingClientRect();
      const inlineDraggedMoved = Math.hypot(irDragged.left - ir1.left, irDragged.top - ir1.top) > 30;
      const inlineDraggedInsideStage = irDragged.left >= srFs.left - 1 && irDragged.right <= srFs.right + 1 && irDragged.top >= srFs.top - 1 && irDragged.bottom <= srFs.bottom + 1;

      // Directly draw stroke #2 on canvas WITHOUT clicking save -> non-blocking & draft preserved!
      canvasFs.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 33, button: 0, clientX: vrFs.left + vrFs.width * 0.62, clientY: vrFs.top + vrFs.height * 0.25, bubbles: true }));
      canvasFs.dispatchEvent(new PointerEvent('pointermove', { pointerId: 33, button: 0, clientX: vrFs.left + vrFs.width * 0.80, clientY: vrFs.top + vrFs.height * 0.45, bubbles: true }));
      canvasFs.dispatchEvent(new PointerEvent('pointerup', { pointerId: 33, button: 0, clientX: vrFs.left + vrFs.width * 0.80, clientY: vrFs.top + vrFs.height * 0.45, bubbles: true }));
      await new Promise((r) => setTimeout(r, 90));
      const inlineOpenAfterStroke2 = Boolean(inlineNoteEl && !inlineNoteEl.hidden);
      const draftPreservedAfterStroke2 = document.querySelector('.aw-annot-card-note')?.value || '';

      // 1e. Independent annotation panel open & close MUST NOT interrupt annotMode
      document.querySelector('[data-aw-fs-act="panel"]').click();
      await new Promise((r) => setTimeout(r, 80));
      const fsPanelAfterToggleOpen = stageEl.getAttribute('data-aw-fs-panel');
      const notebookInsideFsPanel = Boolean(document.querySelector('.aw-fs-annot-panel-body .aw-annot-notebook'));

      // Layered Esc: 1st Esc closes inline note; 2nd Esc closes annotation panel (annotMode stays ON!); 3rd Esc exits fullscreen
      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 200));
      const fsAfterEsc1 = {
        fullscreen: stageEl.getAttribute('data-aw-fullscreen'),
        inlineHidden: inlineNoteEl.hidden,
        panel: stageEl.getAttribute('data-aw-fs-panel'),
      };

      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 220));
      const fsAfterEsc2 = {
        fullscreen: stageEl.getAttribute('data-aw-fullscreen'),
        panel: stageEl.getAttribute('data-aw-fs-panel'),
        annotModeStillOn: frameEl.getAttribute('data-annot') === '1',
      };

      stageEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 80));
      const fsAfterEsc3 = stageEl.getAttribute('data-aw-fullscreen');
      const notebookRestoredToDock = Boolean(document.querySelector('.aw-video-controls-dock .aw-annot-notebook'));

      // Wait for debounced annotation persistence save
      await new Promise((r) => setTimeout(r, 450));
      const savedCallsAfterEdit = saveRpcCalls;

      // ── 2. DIFFERENTIATED & BIDIRECTIONAL MICRO-ANIMATIONS ────────────────
      const playBtn = document.querySelector('[data-aw-media-act="play"]');
      playBtn.click();
      const playFxAttr = playBtn.getAttribute('data-aw-play-fx');
      playBtn.click();

      const loopBtn = document.querySelector('[data-aw-doc-act="vloop"]');
      loopBtn.click();
      const loopFxOn = loopBtn.getAttribute('data-aw-loop-fx');
      const loopHasPlayHalo = loopBtn.hasAttribute('data-aw-play-fx');
      loopBtn.click();
      const loopFxOff = loopBtn.getAttribute('data-aw-loop-fx');

      const speedBtn = document.querySelector('[data-aw-doc-act="vspeed"]');
      speedBtn.click();
      const speedReelDir = speedBtn.querySelector('.aw-vspeed-reel')?.getAttribute('data-dir') || '';

      // Waveform drawer open -> bidirectional collapse (sets data-aw-fold="1") -> rapid re-open race guard!
      const toggleWaveViaTools = async () => {
        document.querySelector('[data-aw-vid-act="tools-menu"]').click();
        await new Promise((r) => setTimeout(r, 20));
        document.querySelector('.aw-video-tools-pop [data-aw-vid-act="wave-toggle"]').click();
      };
      const waveDrawer = document.querySelector('.aw-video-wave-drawer');
      if (waveDrawer.hidden) {
        await toggleWaveViaTools();
        await new Promise((r) => setTimeout(r, 80));
      }
      const waveOpenBeforeClose = !waveDrawer.hidden;
      await toggleWaveViaTools();
      const waveFoldAttrDuringClose = waveDrawer.getAttribute('data-aw-fold');
      // Immediately toggle again before fold finishes -> rapid click race guard must keep it OPEN!
      await toggleWaveViaTools();
      await new Promise((r) => setTimeout(r, 340));
      const waveStillOpenAfterRapidReopen = !waveDrawer.hidden && !waveDrawer.hasAttribute('data-aw-fold');
      // Now close completely and wait for animation to hide
      await toggleWaveViaTools();
      await new Promise((r) => setTimeout(r, 340));
      const waveHiddenAfterFullClose = waveDrawer.hidden;

      // ── 3. CONFIGURABLE POTPLAYER / FRAME-STEP SHORTCUTS ──────────────────
      stageEl.focus();
      vState.time = 5.0;
      const dispatchKey = (code, key, mods = {}) => {
        const ev = new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true, ...mods });
        stageEl.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      // Default: frames mode -> base 5f, Shift 1f, Ctrl 30f, Alt 150f at 30fps
      dispatchKey('ArrowRight', 'ArrowRight');
      const tAfterBase = Number((vState.time - 5.0).toFixed(4)); // 5/30 = 0.1667
      const seekHudText = document.querySelector('.aw-media-seek-hud')?.textContent || '';

      vState.time = 5.0;
      dispatchKey('ArrowRight', 'ArrowRight', { shiftKey: true });
      const tAfterShift = Number((vState.time - 5.0).toFixed(4)); // 1/30 = 0.0333

      vState.time = 5.0;
      dispatchKey('ArrowRight', 'ArrowRight', { ctrlKey: true });
      const tAfterCtrl = Number((vState.time - 5.0).toFixed(4)); // 30/30 = 1.0000

      vState.time = 5.0;
      const altPrevented = dispatchKey('ArrowRight', 'ArrowRight', { altKey: true });
      const tAfterAlt = Number((vState.time - 5.0).toFixed(4)); // 150/30 = 5.0000

      // Input safety: typing ArrowRight inside an input must NOT seek video
      const dummyInput = document.createElement('input');
      document.body.appendChild(dummyInput);
      dummyInput.focus();
      vState.time = 5.0;
      dummyInput.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', bubbles: true, cancelable: true }));
      const tDeltaInInput = Number((vState.time - 5.0).toFixed(4));
      dummyInput.remove();

      // ── 4. 4-TAB SETTINGS MODAL & CONDITIONAL FOLDING + POTPLAYER PRESET ──
      document.querySelector('#aw-companion-strip [data-aw-role="settings-btn"]').click();
      await new Promise((r) => setTimeout(r, 80));
      const tabKeys = Array.from(document.querySelectorAll('[data-aw-sm-tab]')).map((b) => b.getAttribute('data-aw-sm-tab'));
      document.querySelector('[data-aw-sm-tab="preview"]').click();
      await new Promise((r) => setTimeout(r, 60));

      const subShortcutsCb = document.getElementById('aw-sm-media-shortcuts');
      const subShortcutsPanel = document.getElementById('aw-sm-sub-media-shortcuts');
      subShortcutsCb.checked = false;
      subShortcutsCb.dispatchEvent(new Event('change', { bubbles: true }));
      const subShortcutsHiddenWhenOff = subShortcutsPanel.hidden;
      subShortcutsCb.checked = true;
      subShortcutsCb.dispatchEvent(new Event('change', { bubbles: true }));
      const subShortcutsVisibleWhenOn = !subShortcutsPanel.hidden;

      const mediaEnCb = document.getElementById('aw-sm-media-en');
      const subMediaPanel = document.getElementById('aw-sm-sub-media');
      mediaEnCb.checked = false;
      mediaEnCb.dispatchEvent(new Event('change', { bubbles: true }));
      const subMediaHiddenWhenOff = subMediaPanel.hidden;
      mediaEnCb.checked = true;
      mediaEnCb.dispatchEvent(new Event('change', { bubbles: true }));

      // Apply PotPlayer preset -> seconds (5 / 1 / 30 / 60) + D/F frame keys -> Save
      document.getElementById('aw-sm-seek-preset-pot').click();
      await new Promise((r) => setTimeout(r, 40));
      const potUnitAfterClick = document.querySelector('[data-aw-seek-unit][data-active="1"]')?.getAttribute('data-aw-seek-unit');
      const potAltValAfterClick = Number(document.getElementById('aw-sm-seek-alt')?.value);
      document.getElementById('aw-sm-save').click();
      await new Promise((r) => setTimeout(r, 100));

      // Verify live player now uses PotPlayer seconds (base ArrowRight = +5.0s, KeyF = +1 frame)
      stageEl.focus();
      vState.time = 2.0;
      dispatchKey('ArrowRight', 'ArrowRight');
      const tAfterPotBase = Number((vState.time - 2.0).toFixed(4));
      vState.time = 2.0;
      dispatchKey('KeyF', 'f');
      const tAfterPotFrameF = Number((vState.time - 2.0).toFixed(4));

      // ── 5. RENAME RECOVERY PERSISTENCE ACROSS TAB REMOUNT ─────────────────
      simulatedRenamedFromA = true;
      storeState.sidePanelV2.conversationPanes[cid].tabs = [
        { id: 'file__' + vidUriB, isPreview: false, content: { type: 'fileView', fileView: { fileUri: vidUriB, cascadeId: cid } } },
      ];
      storeState.sidePanelV2.conversationPanes[cid].activeTabId = 'file__' + vidUriB;
      tabBtn.textContent = 'shot_r4_renamed.mp4';
      for (const fn of reduxListeners) {
        try { fn(); } catch {}
      }
      await new Promise((r) => setTimeout(r, 450));
      await waitUntil(() => Boolean(document.querySelector('.aw-annot-card-note')));
      const restoredNoteAfterRename = document.querySelector('.aw-annot-card-note')?.value || '';
      const recoveryBannerText = document.querySelector('.aw-annot-recovery-banner')?.textContent || '';

      return {
        fsStageRect: { width: Math.round(fsStageRect.width), height: Math.round(fsStageRect.height) },
        viewerContainerTypeInFs,
        fsEdgeInitial,
        fsOrientationInitial,
        fsCollapsedInitial,
        fsPanelInitial,
        hoverShiftMax,
        fsCollapsedAfterExpand,
        snapRight,
        snapTop,
        snapLeft,
        snapBottom,
        tabTreeOpenedInFs,
        holdWheelOpenedInFs,
        panelAfterAnnotEnable,
        drawingAvoidDuringStroke,
        drawingAvoidAfterStroke,
        panelAfterStroke1,
        inlineOpenAfterStroke1,
        inlineInsideStage1,
        inlineDraggedMoved,
        inlineDraggedInsideStage,
        inlineOpenAfterStroke2,
        draftPreservedAfterStroke2,
        fsPanelAfterToggleOpen,
        notebookInsideFsPanel,
        fsAfterEsc1,
        fsAfterEsc2,
        fsAfterEsc3,
        notebookRestoredToDock,
        savedCallsAfterEdit,
        playFxAttr,
        loopFxOn,
        loopHasPlayHalo,
        loopFxOff,
        speedReelDir,
        waveOpenBeforeClose,
        waveFoldAttrDuringClose,
        waveStillOpenAfterRapidReopen,
        waveHiddenAfterFullClose,
        tAfterBase,
        seekHudText,
        tAfterShift,
        tAfterCtrl,
        altPrevented,
        tAfterAlt,
        tDeltaInInput,
        tabKeys,
        subShortcutsHiddenWhenOff,
        subShortcutsVisibleWhenOn,
        subMediaHiddenWhenOff,
        potUnitAfterClick,
        potAltValAfterClick,
        tAfterPotBase,
        tAfterPotFrameF,
        restoredNoteAfterRename,
        recoveryBannerText,
      };
    })()`);

    assert.equal(cdp.errors.length, 0, `Unexpected runtime errors: ${cdp.errors.join('; ')}`);

    // 1. Fullscreen dual-layer system, zero-shift hover, 4-edge snap, decoupled panel, inline note, container unlock & wheel/Tab guard
    assert.equal(res.viewerContainerTypeInFs, 'normal', 'Window-fallback fullscreen must unlock ancestor container-type');
    assert.ok(res.fsStageRect.width >= 1430 && res.fsStageRect.height >= 930, `Fullscreen stage must span full 1440x940 viewport, got ${JSON.stringify(res.fsStageRect)}`);
    assert.equal(res.fsEdgeInitial, 'bottom');
    assert.equal(res.fsOrientationInitial, 'horizontal');
    assert.equal(res.fsCollapsedInitial, '0');
    assert.equal(res.fsPanelInitial, 'closed');
    assert.equal(res.hoverShiftMax, 0, `Collapsed edge handle hover must have 0px geometry delta, got ${res.hoverShiftMax}`);
    assert.equal(res.fsCollapsedAfterExpand, '0');

    assert.equal(res.snapRight.dragging, '1');
    assert.equal(res.snapRight.guideVisible, true);
    assert.equal(res.snapRight.edge, 'right');
    assert.equal(res.snapRight.orientation, 'vertical');
    assert.ok(res.snapRight.width <= 56, `Right vertical bar must be compact ~48px (never legacy 412px), got ${res.snapRight.width}`);
    assert.equal(res.snapTop.edge, 'top');
    assert.equal(res.snapTop.orientation, 'horizontal');
    assert.equal(res.snapLeft.edge, 'left');
    assert.equal(res.snapLeft.orientation, 'vertical');
    assert.equal(res.snapBottom.edge, 'bottom');
    assert.equal(res.snapBottom.orientation, 'horizontal');

    assert.equal(res.tabTreeOpenedInFs, false, 'Mode 1 Tab must be suppressed in fullscreen');
    assert.equal(res.holdWheelOpenedInFs, false, 'Mode 1 hold-wheel must be suppressed in fullscreen');

    assert.equal(res.panelAfterAnnotEnable, 'closed', 'Enabling annotMode in fullscreen must NOT auto-open annotation panel');
    assert.equal(res.drawingAvoidDuringStroke, '1', 'Toolbar must fade & passthrough while drawing');
    assert.equal(res.drawingAvoidAfterStroke, '0');
    assert.equal(res.panelAfterStroke1, 'closed', 'First drawn stroke in fullscreen must NOT force open annotation panel');
    assert.equal(res.inlineOpenAfterStroke1, true, 'First drawn stroke must auto-pop inline note input');
    assert.equal(res.inlineInsideStage1, true, 'Inline note input must stay strictly inside fullscreen stage bounds');
    assert.equal(res.inlineDraggedMoved, true, 'Inline note input must support dragging by its header');
    assert.equal(res.inlineDraggedInsideStage, true, 'Dragged inline note must remain clamped inside stage bounds');
    assert.equal(res.inlineOpenAfterStroke2, true, 'Drawing next stroke directly must not be blocked and must pop inline note for stroke #2');
    assert.equal(res.draftPreservedAfterStroke2, '底部全屏无遮挡批注持久化测试', 'Live-synced draft note must never be lost when starting next stroke');

    assert.equal(res.fsPanelAfterToggleOpen, 'open');
    assert.equal(res.notebookInsideFsPanel, true, 'Existing notebook DOM must mount inside fullscreen panel');
    assert.equal(res.fsAfterEsc1.fullscreen, 'window');
    assert.equal(res.fsAfterEsc1.inlineHidden, true, '1st Esc must close inline note without closing panel or fullscreen');
    assert.equal(res.fsAfterEsc1.panel, 'open');
    assert.equal(res.fsAfterEsc2.fullscreen, 'window');
    assert.equal(res.fsAfterEsc2.panel, 'closed', '2nd Esc must close annotation panel without exiting fullscreen');
    assert.equal(res.fsAfterEsc2.annotModeStillOn, true, 'Closing fullscreen annotation panel must NOT turn off annotMode');
    assert.equal(res.fsAfterEsc3, null, '3rd Esc must exit fullscreen cleanly');
    assert.equal(res.notebookRestoredToDock, true, 'Exiting fullscreen must restore notebook back to normal dock');
    assert.ok(res.savedCallsAfterEdit >= 1, 'Unsent annotation must persist automatically');

    // 2. Differentiated bidirectional motions
    assert.equal(res.playFxAttr, 'play', 'Play button must receive exclusive radiant focus halo');
    assert.equal(res.loopFxOn, 'on');
    assert.equal(res.loopHasPlayHalo, false, 'Secondary loop button must NOT share Play halo');
    assert.equal(res.loopFxOff, 'off');
    assert.equal(res.speedReelDir, 'up');
    assert.equal(res.waveOpenBeforeClose, true);
    assert.equal(res.waveFoldAttrDuringClose, '1', 'Waveform drawer must play fold animation on close');
    assert.equal(res.waveStillOpenAfterRapidReopen, true, 'Rapid re-open must cancel pending close without getting stuck hidden');
    assert.equal(res.waveHiddenAfterFullClose, true);

    // 3. Configurable shortcuts (frames default)
    assert.ok(Math.abs(res.tAfterBase - 5 / 30) < 0.002, `Expected +5 frames (+0.1667s), got ${res.tAfterBase}`);
    assert.ok(res.seekHudText.includes('+5 帧'), `Seek HUD should display +5 帧, got "${res.seekHudText}"`);
    assert.ok(Math.abs(res.tAfterShift - 1 / 30) < 0.002);
    assert.ok(Math.abs(res.tAfterCtrl - 1.0) < 0.002);
    assert.equal(res.altPrevented, true, 'Alt+ArrowRight must be intercepted cleanly in capture phase');
    assert.ok(Math.abs(res.tAfterAlt - 5.0) < 0.002);
    assert.equal(res.tDeltaInInput, 0, 'ArrowRight inside text input must never seek video');

    // 4. 4-Tab settings & conditional folding + PotPlayer preset
    assert.deepEqual(res.tabKeys, ['modes', 'categories', 'preview', 'storage']);
    assert.equal(res.subShortcutsHiddenWhenOff, true);
    assert.equal(res.subShortcutsVisibleWhenOn, true);
    assert.equal(res.subMediaHiddenWhenOff, true);
    assert.equal(res.potUnitAfterClick, 'seconds');
    assert.equal(res.potAltValAfterClick, 60);
    assert.ok(Math.abs(res.tAfterPotBase - 5.0) < 0.002, `PotPlayer preset ArrowRight should seek +5s, got ${res.tAfterPotBase}`);
    assert.ok(Math.abs(res.tAfterPotFrameF - 1 / 30) < 0.002, `PotPlayer preset F key should step +1 frame, got ${res.tAfterPotFrameF}`);

    // 5. Rename recovery across tab switch
    assert.equal(res.restoredNoteAfterRename, '底部全屏无遮挡批注持久化测试');
    assert.ok(res.recoveryBannerText.includes('shot_r4.mp4'), `Recovery notice should mention old filename, got "${res.recoveryBannerText}"`);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await new Promise((r) => setTimeout(r, 150));
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
  }
});

test('Round 4 E2E 5 (Headless Chromium): Full-module bidirectional click motion ON/OFF (DocViewer 3D 320ms reset, TextEditor SVG arrows & bars, FileFinderModal 160ms close, enhanceSelect) & Mode 2 fullscreen wheel/Tab guard', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge binary available for Round 4 E2E 5');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-e2e5-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const sampleMd = path.join(wsDir, 'notes.md');
  fs.writeFileSync(sampleMd, '# Title\n\nHello AnchorWheel motion check.\n', 'utf8');
  const inst = await startServer({ standalone: true, noCdp: true, noUpdateCheck: true, dataDir, workspaceRoots: [wsDir] });

  let browserProc = null;
  let ws = null;
  try {
    browserProc = spawn(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages',
        '--disable-sync',
        '--disable-default-apps',
        `--explicitly-allowed-ports=${inst.port}`,
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        '--window-size=1280,860',
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    const debugPort = await waitForPortFile(profileDir);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page') || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl);

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${inst.port}/` });
    await new Promise((r) => setTimeout(r, 650));

    const res = await cdp.evalAsync(`(async () => {
      document.documentElement.setAttribute('data-aw-theme', 'obsidian');

      // A. Mode 2 Fullscreen Guard (Tab & hold-wheel blocked when .aw-video-stage[data-aw-fullscreen] exists)
      const fakeFsStage = document.createElement('div');
      fakeFsStage.className = 'aw-video-stage';
      fakeFsStage.setAttribute('data-aw-fullscreen', 'window');
      document.body.appendChild(fakeFsStage);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));
      const mode2TabBlockedInFs = !document.querySelector('.aw-wheel-backdrop[data-open="1"]');

      document.dispatchEvent(new MouseEvent('mousedown', { button: 1, clientX: 500, clientY: 400, bubbles: true }));
      await new Promise((r) => setTimeout(r, 220));
      const mode2WheelBlockedInFs = !document.querySelector('.aw-wheel-backdrop[data-open="1"]');
      document.dispatchEvent(new MouseEvent('mouseup', { button: 1, clientX: 500, clientY: 400, bubbles: true }));
      fakeFsStage.remove();

      // B. DocViewer Bidirectional Outline/Findbar + 3D 320ms rAF Reset (ON vs OFF)
      const sandbox = document.createElement('div');
      sandbox.style.cssText = 'position:fixed;left:0;top:0;width:720px;height:520px;z-index:10;';
      document.body.appendChild(sandbox);

      document.documentElement.setAttribute('data-aw-click-motion', '1');
      const docCtrl = window.AnchorWheelDocViewer.mountDocumentViewer(sandbox, {
        format: 'docx',
        path: 'C:\\\\demo\\\\sample.docx',
        title: 'sample.docx',
        html: '<h1 id="h1">第一章</h1><p>AnchorWheel 动效测试文本 AnchorWheel</p>',
        plainText: '第一章 AnchorWheel 动效测试文本',
        supportsPaperMode: true,
        outline: [{ id: 'h1', level: 1, title: '第一章' }],
      }, { paperMode: false });

      const outlineEl = sandbox.querySelector('.aw-doc-outline');
      const findBarEl = sandbox.querySelector('.aw-doc-findbar');
      // Open & close with motion ON -> sets slide-out / bar-out and rapid re-open never sticks hidden
      sandbox.querySelector('[data-aw-doc-act="outline"]').click();
      const outlineInAttr = outlineEl.getAttribute('data-aw-slide-in');
      sandbox.querySelector('[data-aw-doc-act="outline"]').click();
      const outlineOutAttrOn = outlineEl.getAttribute('data-aw-slide-out');
      // Rapid click re-open before 190ms completes!
      sandbox.querySelector('[data-aw-doc-act="outline"]').click();
      await new Promise((r) => setTimeout(r, 230));
      const outlineStillOpenAfterRapidReopen = !outlineEl.hidden;

      // Now turn click motion OFF -> instant hidden, zero animation attributes
      document.documentElement.removeAttribute('data-aw-click-motion');
      sandbox.querySelector('[data-aw-doc-act="outline"]').click();
      const outlineInstantHiddenOff = outlineEl.hidden && !outlineEl.hasAttribute('data-aw-slide-out');
      sandbox.querySelector('[data-aw-doc-act="find"]').click();
      sandbox.querySelector('[data-aw-doc-act="find"]').click();
      const findInstantHiddenOff = findBarEl.hidden && !findBarEl.hasAttribute('data-aw-bar-out');
      docCtrl.destroy();

      // 3D Viewer 320ms rAF reset ON vs instant snap OFF
      const meshData = {
        positions: [0,1,0, 1,0,0, 0,0,1, -1,0,0, 0,0,-1, 0,-1,0],
        indices: [0,2,1, 0,1,4, 0,4,3, 0,3,2, 5,1,2, 5,4,1, 5,3,4, 5,2,3],
        bbox: [2, 2, 2],
      };
      const viewer3d = window.AnchorWheelDocViewer.mountDocumentViewer(sandbox, {
        format: 'model3d',
        path: 'C:\\\\demo\\\\cube.obj',
        title: 'cube.obj',
        meshData,
      }, {});
      const canvas3d = sandbox.querySelector('.aw-3d-canvas');
      const dragRotate3d = () => {
        canvas3d.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 71, button: 0, clientX: 200, clientY: 200, bubbles: true }));
        canvas3d.dispatchEvent(new PointerEvent('pointermove', { pointerId: 71, button: 0, clientX: 340, clientY: 270, bubbles: true }));
        canvas3d.dispatchEvent(new PointerEvent('pointerup', { pointerId: 71, button: 0, clientX: 340, clientY: 270, bubbles: true }));
      };
      document.documentElement.setAttribute('data-aw-click-motion', '1');
      dragRotate3d();
      const camBeforeResetOn = viewer3d.getMeshController().getCameraState();
      sandbox.querySelector('[data-aw-doc-act="reset3d"]').click();
      const camImmediateResetOn = viewer3d.getMeshController().getCameraState();
      await new Promise((r) => setTimeout(r, 390));
      const camDoneResetOn = viewer3d.getMeshController().getCameraState();

      document.documentElement.removeAttribute('data-aw-click-motion');
      dragRotate3d();
      sandbox.querySelector('[data-aw-doc-act="reset3d"]').click();
      const camImmediateResetOff = viewer3d.getMeshController().getCameraState();
      viewer3d.destroy();

      // C. TextEditor SVG find arrows + bidirectional collapsible bars (ON vs OFF)
      document.documentElement.setAttribute('data-aw-click-motion', '1');
      const edCtrl = window.AnchorWheelEditor.mountTextEditor(sandbox, {
        sessionId: 'sess_1',
        path: 'C:\\\\demo\\\\config.json',
        syntaxKind: 'json',
        text: '{"a":1,"b":2}',
        history: [],
      }, {});
      const prevBtnSvg = Boolean(sandbox.querySelector('#aw-ed-find-prev svg'));
      const nextBtnSvg = Boolean(sandbox.querySelector('#aw-ed-find-next svg'));
      const edFindBtn = sandbox.querySelector('#aw-ed-find-btn');
      const edFindBar = sandbox.querySelector('#aw-ed-findbar');
      edFindBtn.click();
      const edFindInOn = edFindBar.getAttribute('data-aw-bar-in');
      edFindBtn.click();
      const edFindOutOn = edFindBar.getAttribute('data-aw-bar-out');
      await new Promise((r) => setTimeout(r, 220));
      const edFindHiddenAfterAnim = edFindBar.hidden;

      document.documentElement.removeAttribute('data-aw-click-motion');
      edFindBtn.click();
      edFindBtn.click();
      const edFindInstantHiddenOff = edFindBar.hidden && !edFindBar.hasAttribute('data-aw-bar-out');
      edCtrl.destroy();
      sandbox.remove();

      // D. FileFinderModal: 3 enhanceSelect upgrades + 160ms close animation ON vs instant OFF
      document.documentElement.setAttribute('data-aw-click-motion', '1');
      const finderBackdrop = document.querySelector('.aw-finder-backdrop');
      if (finderBackdrop) finderBackdrop.setAttribute('data-aw-click-motion', '1');
      window.__awWorkbench.openFileFinderModal();
      await new Promise((r) => setTimeout(r, 120));
      const finderEnhancedCount = document.querySelectorAll('.aw-finder-modal .aw-cselect-trigger').length;
      document.querySelector('.aw-finder-modal .aw-cselect-trigger')?.click();
      await new Promise((r) => setTimeout(r, 60));
      const cselectPopMotionOn = document.querySelector('.aw-cselect-pop')?.getAttribute('data-aw-click-motion');
      document.querySelector('[data-aw-ff-act="close"]')?.click();
      const finderClosingAttrOn = document.querySelector('.aw-finder-backdrop')?.getAttribute('data-aw-closing');
      await new Promise((r) => setTimeout(r, 220));
      const finderClosedAfterAnim = !document.querySelector('.aw-finder-backdrop')?.hasAttribute('data-open');

      document.documentElement.removeAttribute('data-aw-click-motion');
      document.querySelector('.aw-finder-backdrop')?.removeAttribute('data-aw-click-motion');
      window.__awWorkbench.openFileFinderModal();
      await new Promise((r) => setTimeout(r, 80));
      document.querySelector('[data-aw-ff-act="close"]')?.click();
      const finderInstantClosedOff =
        !document.querySelector('.aw-finder-backdrop')?.hasAttribute('data-open') &&
        !document.querySelector('.aw-finder-backdrop')?.hasAttribute('data-aw-closing');

      return {
        mode2TabBlockedInFs,
        mode2WheelBlockedInFs,
        outlineInAttr,
        outlineOutAttrOn,
        outlineStillOpenAfterRapidReopen,
        outlineInstantHiddenOff,
        findInstantHiddenOff,
        camBeforeResetOn,
        camImmediateResetOn,
        camDoneResetOn,
        camImmediateResetOff,
        prevBtnSvg,
        nextBtnSvg,
        edFindInOn,
        edFindOutOn,
        edFindHiddenAfterAnim,
        edFindInstantHiddenOff,
        finderEnhancedCount,
        cselectPopMotionOn,
        finderClosingAttrOn,
        finderClosedAfterAnim,
        finderInstantClosedOff,
      };
    })()`);

    assert.equal(cdp.errors.length, 0, `Unexpected runtime errors: ${cdp.errors.join('; ')}`);
    assert.equal(res.mode2TabBlockedInFs, true, 'Mode 2 Tab must be blocked during fullscreen');
    assert.equal(res.mode2WheelBlockedInFs, true, 'Mode 2 hold-wheel must be blocked during fullscreen');
    assert.equal(res.outlineInAttr, '1');
    assert.equal(res.outlineOutAttrOn, '1');
    assert.equal(res.outlineStillOpenAfterRapidReopen, true, 'DocViewer outline rapid re-open must cancel pending close');
    assert.equal(res.outlineInstantHiddenOff, true, 'DocViewer outline must hide instantly when click motion is OFF');
    assert.equal(res.findInstantHiddenOff, true, 'DocViewer findbar must hide instantly when click motion is OFF');
    assert.ok(Math.abs(res.camBeforeResetOn.yaw - 0.62) > 0.3, '3D camera should rotate after drag');
    assert.equal(res.camImmediateResetOn.resetting, true, '3D resetView must animate smoothly via rAF when click motion is ON');
    assert.ok(Math.abs(res.camDoneResetOn.yaw - 0.62) < 0.01 && Math.abs(res.camDoneResetOn.pitch - 0.38) < 0.01, '3D camera must converge to default after 320ms');
    assert.equal(res.camImmediateResetOff.resetting, false, '3D resetView must snap in a single frame when click motion is OFF');
    assert.ok(Math.abs(res.camImmediateResetOff.yaw - 0.62) < 0.001, '3D camera must be immediately at default yaw when motion is OFF');
    assert.equal(res.prevBtnSvg, true, 'TextEditor find-prev must use SVG arrow');
    assert.equal(res.nextBtnSvg, true, 'TextEditor find-next must use SVG arrow');
    assert.equal(res.edFindInOn, '1');
    assert.equal(res.edFindOutOn, '1');
    assert.equal(res.edFindHiddenAfterAnim, true);
    assert.equal(res.edFindInstantHiddenOff, true);
    assert.equal(res.finderEnhancedCount, 3, 'Global File Finder must upgrade all 3 selects with enhanceSelect');
    assert.equal(res.cselectPopMotionOn, '1', 'enhanceSelect popover must sync data-aw-click-motion="1"');
    assert.equal(res.finderClosingAttrOn, '1', 'FileFinderModal must play 160ms closing animation when click motion is ON');
    assert.equal(res.finderClosedAfterAnim, true);
    assert.equal(res.finderInstantClosedOff, true, 'FileFinderModal must close instantly when click motion is OFF');
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await inst.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('Round 4 Unit 6: Static hygiene gate (0 banned words, 0 non-wheel <12px fonts, 0 legacy side-strip remnants, 0 sandbox brain paths)', () => {
  const BANNED = [
    '微控岛', '快注条', '控制舱', '原生视图', '检视', '台账', '入库', '落库', '中枢', '赋能',
    '闭环', '抓手', '席位', '心智', '感知', '沉浸式', '颗粒度', '组合拳', '打通', '沉淀',
    '压印', '铭刻', '凝结', '唤醒', '灵动', '丝滑', '阻尼', '呼吸感', '微交互', '涟漪',
  ];
  const LEGACY_TOKENS = ['aw-fs-strip-zone', 'aw-fs-strip-pill', 'aw-fs-dock-header', 'awFsEdgeKiss'];
  const BRAIN_NEEDLE_POSIX = ['.gemini', 'antigravity', 'brain'].join('/');
  const BRAIN_NEEDLE_WIN = ['.gemini', 'antigravity', 'brain'].join('\\');

  const walkCode = (dir, out = []) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'backups' || ent.name === '.git') continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walkCode(full, out);
      else if (/\.(?:js|mjs|css|html)$/i.test(ent.name)) out.push(full);
    }
    return out;
  };

  const sidecarFiles = walkCode(path.join(ROOT, 'sidecars'));
  const bannedHits = [];
  const legacyHits = [];
  const smallFontHits = [];
  const brainPathHits = [];

  for (const file of sidecarFiles) {
    const rel = path.relative(ROOT, file);
    const txt = fs.readFileSync(file, 'utf8');
    const lines = txt.split(/\r?\n/);
    for (const w of BANNED) {
      if (txt.includes(w)) bannedHits.push(`${rel}:${w}`);
    }
    for (const tok of LEGACY_TOKENS) {
      if (txt.includes(tok)) legacyHits.push(`${rel}:${tok}`);
    }
    if (txt.includes(BRAIN_NEEDLE_POSIX) || txt.includes(BRAIN_NEEDLE_WIN)) {
      brainPathHits.push(rel);
    }
    if (file.endsWith('.css')) {
      for (let i = 0; i < lines.length; i++) {
        const m = /font-size:\s*([0-9.]+)px/i.exec(lines[i]);
        if (!m || parseFloat(m[1]) >= 12) continue;
        let sel = '';
        for (let j = i; j >= Math.max(0, i - 18); j--) {
          if (lines[j].includes('{')) { sel = lines[j].trim(); break; }
        }
        if (!/\.aw-wheel-node\b/.test(sel)) {
          smallFontHits.push(`${rel}:${i + 1}(${m[1]}px ${sel})`);
        }
      }
    }
  }

  for (const dir of ['tests', 'scripts']) {
    const dirPath = path.join(ROOT, dir);
    if (!fs.existsSync(dirPath)) continue;
    for (const file of walkCode(dirPath)) {
      const txt = fs.readFileSync(file, 'utf8');
      if (txt.includes(BRAIN_NEEDLE_POSIX) || txt.includes(BRAIN_NEEDLE_WIN)) {
        brainPathHits.push(path.relative(ROOT, file));
      }
    }
  }

  assert.deepEqual(bannedHits, [], `Banned words found in sidecars: ${bannedHits.join(', ')}`);
  assert.deepEqual(legacyHits, [], `Legacy fullscreen side-strip remnants found: ${legacyHits.join(', ')}`);
  assert.deepEqual(smallFontHits, [], `Non-wheel UI font-size < 12px found: ${smallFontHits.join(', ')}`);
  assert.deepEqual(brainPathHits, [], `Hardcoded sandbox brain path found: ${brainPathHits.join(', ')}`);
});

test('Round 4 E2E 7 (Headless Chromium): Media Studio scrub drag coalescing, delayed seek pill, and automatic stall/token-rotation recovery', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge executable available');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-seek-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  const profDir = path.join(tmpDir, 'prof');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(profDir, { recursive: true });

  // Pure-Node 6-second 8kHz mono PCM WAV (zero ffmpeg dependency)
  const sr = 8000;
  const totalSamples = sr * 6;
  const pcmBytes = totalSamples * 2;
  const wavBuf = Buffer.alloc(44 + pcmBytes);
  wavBuf.write('RIFF', 0);
  wavBuf.writeUInt32LE(36 + pcmBytes, 4);
  wavBuf.write('WAVEfmt ', 8);
  wavBuf.writeUInt32LE(16, 16);
  wavBuf.writeUInt16LE(1, 20);
  wavBuf.writeUInt16LE(1, 22);
  wavBuf.writeUInt32LE(sr, 24);
  wavBuf.writeUInt32LE(sr * 2, 28);
  wavBuf.writeUInt16LE(2, 32);
  wavBuf.writeUInt16LE(16, 34);
  wavBuf.write('data', 36);
  wavBuf.writeUInt32LE(pcmBytes, 40);
  for (let i = 0; i < totalSamples; i++) {
    const val = Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 9000);
    wavBuf.writeInt16LE(val, 44 + i * 2);
  }
  const wavPath = path.join(wsDir, 'seek_recovery_test.wav');
  fs.writeFileSync(wavPath, wavBuf);

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    dataDir,
    workspaceRoots: [wsDir],
  });
  const baseUrl = `http://127.0.0.1:${inst.port}`;

  let browserProc = null;
  let ws = null;
  try {
    browserProc = spawn(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--autoplay-policy=no-user-gesture-required',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages',
        '--disable-sync',
        '--disable-default-apps',
        '--remote-debugging-port=0',
        `--user-data-dir=${profDir}`,
        'about:blank',
      ],
      { stdio: 'ignore' }
    );
    const dbgPort = await waitForPortFile(profDir, 12000);
    const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page') || targets[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: `${baseUrl}/?conversationId=seek-reg` });
    await new Promise((r) => setTimeout(r, 700));

    const prepWav = await (
      await fetch(`${baseUrl}/api/media/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken },
        body: JSON.stringify({ path: wavPath }),
      })
    ).json();
    assert.equal(prepWav.ok, true);

    // Part A: Scrub drag coalescing & micro-jitter guard + stuck-seek watchdog auto-recovery on video stage
    const scrubAndRecovery = await cdp.evalAsync(`(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#111;padding:16px;';
      document.body.appendChild(host);
      let pollCount = 0;
      const ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(
        host,
        {
          ok: true,
          format: 'video',
          title: 'coalesce_test.mp4',
          path: ${JSON.stringify(wavPath)},
          ready: true,
          strategy: 'direct',
          streamUrl: ${JSON.stringify(prepWav.relStreamUrl)},
          relStreamUrl: ${JSON.stringify(prepWav.relStreamUrl)},
          videoMeta: { duration: 100, width: 1280, height: 720, fps: 24, hasAudio: false },
        },
        document,
        {
          stallWatchdogMs: 420,
          bufferPillDelayMs: 60,
          onPollVideoReady: async () => {
            pollCount += 1;
            return {
              ok: true,
              ready: true,
              streamUrl: ${JSON.stringify(prepWav.relStreamUrl)} + '&freshtok=' + pollCount,
              relStreamUrl: ${JSON.stringify(prepWav.relStreamUrl)} + '&freshtok=' + pollCount,
            };
          },
        }
      );

      const v = host.querySelector('video.aw-video-el');
      const preloadAttr = v.getAttribute('preload');
      let curT = 0;
      let isSeeking = false;
      let readySt = 4;
      let assignedTimes = [];
      let reloadedSrcs = [];
      Object.defineProperty(v, 'videoWidth', { configurable: true, get: () => 1280 });
      Object.defineProperty(v, 'videoHeight', { configurable: true, get: () => 720 });
      Object.defineProperty(v, 'duration', { configurable: true, get: () => 100 });
      Object.defineProperty(v, 'readyState', { configurable: true, get: () => readySt });
      Object.defineProperty(v, 'seeking', { configurable: true, get: () => isSeeking });
      Object.defineProperty(v, 'currentTime', {
        configurable: true,
        get: () => curT,
        set: (val) => {
          curT = Number(val) || 0;
          assignedTimes.push(Math.round(curT * 10) / 10);
        },
      });
      v.fastSeek = (val) => {
        curT = Number(val) || 0;
        assignedTimes.push(Math.round(curT * 10) / 10);
      };
      v.load = () => {
        reloadedSrcs.push(v.getAttribute('src') || '');
        readySt = 4;
        setTimeout(() => v.dispatchEvent(new Event('loadedmetadata')), 10);
      };

      const scrub = host.querySelector('.aw-video-controls-dock .aw-media-scrub');
      const r = scrub.getBoundingClientRect();

      // 1) Simple click with 1.5px jitter must fire strictly ONE seek (not 2)
      assignedTimes = [];
      scrub.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, button: 0, clientX: r.left + r.width * 0.2, clientY: r.top + 4, bubbles: true }));
      scrub.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, button: 0, clientX: r.left + r.width * 0.2 + 1.5, clientY: r.top + 4, bubbles: true }));
      scrub.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, button: 0, clientX: r.left + r.width * 0.2 + 1.5, clientY: r.top + 4, bubbles: true }));
      const clickSeekCount = assignedTimes.length;

      // 2) Rapid 20-move scrub drag across track must coalesce seeks (<= 5) and land accurately on pointerup
      assignedTimes = [];
      scrub.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2, button: 0, clientX: r.left + r.width * 0.1, clientY: r.top + 4, bubbles: true }));
      for (let i = 1; i <= 20; i++) {
        scrub.dispatchEvent(new PointerEvent('pointermove', { pointerId: 2, button: 0, clientX: r.left + r.width * (0.1 + i * 0.035), clientY: r.top + 4, bubbles: true }));
      }
      scrub.dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, button: 0, clientX: r.left + r.width * 0.8, clientY: r.top + 4, bubbles: true }));
      const dragSeekCount = assignedTimes.length;
      const dragFinalT = curT;

      // 3) Simulate Chromium silent seeking deadlock (seeking=true, readyState=1, zero error event) -> pill shows & watchdog auto-recovers with fresh token + _r buster!
      v.dispatchEvent(new Event('seeked'));
      isSeeking = true;
      readySt = 1;
      scrub.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 3, button: 0, clientX: r.left + r.width * 0.55, clientY: r.top + 4, bubbles: true }));
      scrub.dispatchEvent(new PointerEvent('pointerup', { pointerId: 3, button: 0, clientX: r.left + r.width * 0.55, clientY: r.top + 4, bubbles: true }));
      await new Promise((res) => setTimeout(res, 140));
      const pillEl = host.querySelector('.aw-media-buffer-pill');
      const pillShownWhileSeeking = Boolean(pillEl && !pillEl.hidden && pillEl.textContent.includes('正在定位画面'));
      await new Promise((res) => setTimeout(res, 450));
      // Simulate seeked completing after reload
      isSeeking = false;
      readySt = 4;
      v.dispatchEvent(new Event('seeked'));
      const pillHiddenAfterRecover = Boolean(pillEl && pillEl.hidden);
      const dbg = ctrl.getDebugState();

      ctrl.destroy();
      host.remove();
      return {
        preloadAttr,
        clickSeekCount,
        dragSeekCount,
        dragFinalT: Math.round(dragFinalT),
        pillShownWhileSeeking,
        pillHiddenAfterRecover,
        pollCount,
        reloadedSrcs,
        totalRecoveryCount: dbg.totalRecoveryCount,
      };
    })()`);

    assert.equal(scrubAndRecovery.preloadAttr, 'auto', 'Non-live video must use preload="auto" to avoid Chromium METADATA tiny-window churn');
    assert.equal(scrubAndRecovery.clickSeekCount, 1, 'Simple scrub click with <3px jitter must issue exactly 1 seek');
    assert.ok(scrubAndRecovery.dragSeekCount <= 5, `20 rapid pointermoves must coalesce to <=5 seeks, got ${scrubAndRecovery.dragSeekCount}`);
    assert.ok(Math.abs(scrubAndRecovery.dragFinalT - 80) <= 2, `Final drag release must land on ~80s, got ${scrubAndRecovery.dragFinalT}`);
    assert.equal(scrubAndRecovery.pillShownWhileSeeking, true, 'Delayed seek pill must show while seek is pending');
    assert.equal(scrubAndRecovery.pillHiddenAfterRecover, true, 'Seek pill must hide once seeked completes');
    assert.ok(scrubAndRecovery.pollCount >= 1, 'Watchdog must call onPollVideoReady to refresh token/URL');
    assert.ok(
      scrubAndRecovery.reloadedSrcs.some((u) => u.includes('freshtok=1') && u.includes('_r=1')),
      `Watchdog must reload with fresh token and cache-buster, got ${JSON.stringify(scrubAndRecovery.reloadedSrcs)}`
    );
    assert.ok(scrubAndRecovery.totalRecoveryCount >= 1);

    // Part B: Real WAV audio streaming + mid-session token rotation (403) auto-recovery without error card
    const audioMounted = await cdp.evalAsync(`(async () => {
      const host = document.createElement('div');
      host.id = 'aw-r4-aud-host';
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#111;padding:16px;';
      document.body.appendChild(host);
      window.__audCtrl = window.AnchorWheelDocViewer.mountDocumentViewer(host, ${JSON.stringify(prepWav)}, {
        stallWatchdogMs: 600,
        bufferPillDelayMs: 80,
        onPollVideoReady: (p) => (window.sidecar?.fetch || fetch)('/api/media/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) }).then((r) => r.json()),
        onFetchWaveform: (p) => (window.sidecar?.fetch || fetch)('/api/media/waveform', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: p }) }).then((r) => r.json()),
      });
      const a = host.querySelector('audio.aw-audio-el');
      await new Promise((resolve) => {
        if (a.readyState >= 2) return resolve();
        a.addEventListener('canplay', resolve, { once: true });
        setTimeout(resolve, 2000);
      });
      return { rs: a.readyState, dur: +a.duration.toFixed(1) };
    })()`);
    assert.ok(audioMounted.rs >= 2 && audioMounted.dur >= 5.5, `Real WAV should load cleanly, got ${JSON.stringify(audioMounted)}`);

    // Rotate sidecar mediaToken -> trigger reload/seek -> verify automatic recovery & playback!
    inst.videoService.mediaToken = 'rotated_r4_test_token_abcdef123456';
    const audioRecovered = await cdp.evalAsync(`(async () => {
      const host = document.getElementById('aw-r4-aud-host');
      const mCtrl = window.__audCtrl.getMediaController();
      await mCtrl.reloadStream({ forcePlay: true });
      const a = host.querySelector('audio.aw-audio-el');
      const metaEnd = Date.now() + 3000;
      while (Date.now() < metaEnd && a.readyState < 1) {
        await new Promise((r) => setTimeout(r, 40));
      }
      a.currentTime = 3.0;
      const waitEnd = Date.now() + 5000;
      while (Date.now() < waitEnd && (a.readyState < 3 || a.seeking)) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const out = {
        ct: +a.currentTime.toFixed(2),
        rs: a.readyState,
        paused: a.paused,
        srcHasNewToken: String(a.currentSrc || a.src || '').includes('rotated_r4_test_token_abcdef123456'),
        hasFallbackError: Boolean(host.querySelector('.aw-video-fallback')),
      };
      window.__audCtrl.destroy();
      host.remove();
      return out;
    })()`);
    assert.equal(audioRecovered.srcHasNewToken, true, 'Audio stream recovery must pick up rotated mediaToken');
    assert.equal(audioRecovered.hasFallbackError, false, 'Audio recovery must NOT fall back to error card');
    assert.ok(audioRecovered.rs >= 3 && audioRecovered.ct >= 3.0, `Audio must resume cleanly after token rotation, got ${JSON.stringify(audioRecovered)}`);
    assert.deepEqual(cdp.errors, [], `Zero uncaught JS errors expected, got ${cdp.errors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await inst.stop();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Round 4 E2E 8 (Headless Chromium): Persistent & detachable fullscreen progress bar, drag-selection past textarea boundary, 2-row multiline note & 8-dir panel resize', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge executable available');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-scrub-annot-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  const profDir = path.join(tmpDir, 'prof');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(profDir, { recursive: true });

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    host: '127.0.0.1',
    dataDir,
    defaultWorkspace: wsDir,
    enableCdp: false,
  });
  const baseUrl = `http://127.0.0.1:${inst.port}`;

  let browserProc = null;
  let ws = null;
  try {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-extensions',
      '--disable-component-extensions-with-background-pages',
      '--disable-sync',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-default-apps',
      '--remote-debugging-port=0',
      '--window-size=1440,940',
      `--user-data-dir=${profDir}`,
      'about:blank',
    ];
    browserProc = spawn(browserExe, args, { stdio: 'ignore' });
    const debugPort = await waitForPortFile(profDir, 10000);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
    assert.ok(pageTarget, 'Expected page target');

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 940, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${baseUrl}/?conversationId=r4-e2e8` });

    let readyCheck = false;
    for (let i = 0; i < 60; i++) {
      try {
        const ok = await cdp.evalAsync(`Boolean(window.AnchorWheelMediaStudio && window.AnchorWheelMediaStudio.mountMediaStudio)`);
        if (ok) { readyCheck = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(readyCheck, true, 'AnchorWheelMediaStudio must load in headless Chromium');

    // Mount video fullscreen with vertical left toolbar + click motion ON
    const setupRes = await cdp.evalAsync(`(async () => {
      try {
        localStorage.removeItem('aw_video_fs_panel_size_v1');
        localStorage.removeItem('aw_video_fs_panel_pos_v1');
        localStorage.removeItem('aw_video_fs_scrub_width_v1');
        localStorage.removeItem('aw_video_fs_scrub_state_v1');
      } catch {}
      document.documentElement.setAttribute('data-aw-theme', 'obsidian');
      document.documentElement.setAttribute('data-aw-click-motion', '1');
      const host = document.createElement('div');
      host.id = 'aw-r4-e2e8-host';
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0d0e14;';
      document.body.appendChild(host);
      window.__e2e8Ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(
        host,
        {
          ok: true,
          ready: true,
          format: 'video',
          path: 'C:/mock/demo_review.mp4',
          title: 'demo_review.mp4',
          streamUrl: '',
          durationSec: 122.7,
          videoMeta: { width: 1920, height: 1080, fps: 30, duration: 122.7, videoCodec: 'h264', audioCodec: 'aac' },
        },
        document,
        {
          videoFullscreenStripSide: 'left',
          videoFullscreenControlMode: 'side_strip',
          videoFullscreenStripPinned: false,
        }
      );
      const v = host.querySelector('video.aw-video-el');
      let pausedVal = true;
      Object.defineProperty(v, 'paused', { configurable: true, get: () => pausedVal });
      v.play = () => { pausedVal = false; v.dispatchEvent(new Event('play')); return Promise.resolve(); };
      v.pause = () => { pausedVal = true; v.dispatchEvent(new Event('pause')); };
      window.__e2e8Ctrl.enterFullscreen();
      await new Promise((r) => setTimeout(r, 80));

      // 1) Open vertical progress bar -> click video canvas & play button -> MUST NOT close!
      const toggleBtn = host.querySelector('[data-aw-fs-act="vert-scrub"]');
      toggleBtn.click();
      await new Promise((r) => setTimeout(r, 40));
      const openInitial = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));
      host.querySelector('.aw-video-frame').click();
      await new Promise((r) => setTimeout(r, 40));
      const stillOpenAfterFramePlay = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));
      host.querySelector('[data-aw-fs-act="play"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const stillOpenAfterBtnPause = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));

      // Toggle button again closes it, third click reopens it
      toggleBtn.click();
      await new Promise((r) => setTimeout(r, 200));
      const closedByToggle = !host.querySelector('.aw-fs-vert-scrub-pop');
      toggleBtn.click();
      await new Promise((r) => setTimeout(r, 50));
      const reopenedByToggle = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));

      // 2) Click top-right detach icon -> becomes independent detached bar
      const detachBtn = host.querySelector('[data-aw-fs-act="scrub-detach"]');
      detachBtn.click();
      await new Promise((r) => setTimeout(r, 260));
      const pop = host.querySelector('.aw-fs-vert-scrub-pop');
      const detachedAttr = pop?.getAttribute('data-detached');
      const beforeDragRect = pop.getBoundingClientRect();

      // Drag detached progress bar header by (+240, +150)
      const head = pop.querySelector('[data-aw-scrub-drag="1"]');
      const hr = head.getBoundingClientRect();
      head.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, button: 0, clientX: hr.left + 12, clientY: hr.top + 10, bubbles: true }));
      head.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, button: 0, clientX: hr.left + 252, clientY: hr.top + 160, bubbles: true }));
      head.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, button: 0, clientX: hr.left + 252, clientY: hr.top + 160, bubbles: true }));
      const afterDragRect = pop.getBoundingClientRect();

      // Resize detached progress bar wider via right edge (+120px)
      const eResizer = pop.querySelector('[data-aw-scrub-resize="e"]');
      const er = eResizer.getBoundingClientRect();
      eResizer.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 12, button: 0, clientX: er.left + 3, clientY: er.top + 12, bubbles: true }));
      eResizer.dispatchEvent(new PointerEvent('pointermove', { pointerId: 12, button: 0, clientX: er.left + 123, clientY: er.top + 12, bubbles: true }));
      eResizer.dispatchEvent(new PointerEvent('pointerup', { pointerId: 12, button: 0, clientX: er.left + 123, clientY: er.top + 12, bubbles: true }));
      const afterResizeWidth = Math.round(pop.getBoundingClientRect().width);

      // 3) Immunity checks: collapse toolbar, open tools menu, move toolbar to bottom horizontal -> detached bar MUST stay visible!
      host.querySelector('[data-aw-fs-act="collapse"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const aliveAfterCollapse = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));
      window.__e2e8Ctrl.setFsToolbarCollapsed(false);
      host.querySelector('[data-aw-fs-act="tools"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const aliveAfterTools = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));
      host.querySelector('[data-aw-fs-act="tools"]').click();

      // Switch toolbar to bottom horizontal: detached bar stays alive, horizontal toolbar hides duplicate scrub rail and shows toggle!
      window.__e2e8Ctrl.setFsToolbarEdge('bottom', 0.5, { persist: false });
      await new Promise((r) => setTimeout(r, 40));
      const aliveOnBottomEdge = Boolean(host.querySelector('.aw-fs-vert-scrub-pop'));
      const toolbarEl = host.querySelector('.aw-fs-toolbar');
      const inlineScrubDisplay = getComputedStyle(toolbarEl.querySelector('.aw-fs-scrub-wrap')).display;
      const horizToggleDisplay = getComputedStyle(toolbarEl.querySelector('[data-aw-fs-act="vert-scrub"]')).display;

      // Toggle switch still hides and re-shows detached bar at remembered position/width
      toolbarEl.querySelector('[data-aw-fs-act="vert-scrub"]').click();
      await new Promise((r) => setTimeout(r, 200));
      const hiddenByToggleOnBottom = !host.querySelector('.aw-fs-vert-scrub-pop');
      toolbarEl.querySelector('[data-aw-fs-act="vert-scrub"]').click();
      await new Promise((r) => setTimeout(r, 230));
      const restoredPop = host.querySelector('.aw-fs-vert-scrub-pop');
      const restoredWidth = restoredPop ? Math.round(restoredPop.getBoundingClientRect().width) : 0;

      // Clicking top-right dock-back icon on bottom horizontal merges cleanly back into horizontal toolbar!
      restoredPop.querySelector('[data-aw-fs-act="scrub-detach"]').click();
      await new Promise((r) => setTimeout(r, 200));
      const mergedBackIntoHoriz = !host.querySelector('.aw-fs-vert-scrub-pop');
      const inlineScrubRestored = getComputedStyle(toolbarEl.querySelector('.aw-fs-scrub-wrap')).display;

      // Move toolbar back to left, open annotation panel & add an annotation for native mouse drag-selection + 8-dir resize tests
      window.__e2e8Ctrl.setFsToolbarEdge('left', 0.5, { persist: false });
      window.__e2e8Ctrl.createNewAnnotation({ note: '这里的画面细节与功能展现有点少了，需要补充更多说明文字', attachCurrentTime: true, focusInput: false });
      window.__e2e8Ctrl.setFsAnnotPanelOpen(true, { immediate: true });
      await new Promise((r) => setTimeout(r, 80));

      const cardEl = host.querySelector('.aw-annot-card');
      const ta = host.querySelector('.aw-annot-card-note');
      const cardRect = cardEl.getBoundingClientRect();
      const taRect = ta.getBoundingClientRect();
      const panelEl = host.querySelector('.aw-fs-annot-panel');
      const panelRect = panelEl.getBoundingClientRect();

      return {
        openInitial,
        stillOpenAfterFramePlay,
        stillOpenAfterBtnPause,
        closedByToggle,
        reopenedByToggle,
        detachedAttr,
        dragDeltaX: Math.round(afterDragRect.left - beforeDragRect.left),
        dragDeltaY: Math.round(afterDragRect.top - beforeDragRect.top),
        afterResizeWidth,
        aliveAfterCollapse,
        aliveAfterTools,
        aliveOnBottomEdge,
        inlineScrubDisplay,
        horizToggleDisplay,
        hiddenByToggleOnBottom,
        restoredWidth,
        mergedBackIntoHoriz,
        inlineScrubRestored,
        noteTagName: ta?.tagName || '',
        noteWidthRatio: cardRect.width > 0 ? +(taRect.width / cardRect.width).toFixed(2) : 0,
        freeCornerInitial: panelEl.getAttribute('data-free-corner'),
        taBox: { left: taRect.left, top: taRect.top, right: taRect.right, bottom: taRect.bottom, width: taRect.width, height: taRect.height },
        panelBox: { left: panelRect.left, top: panelRect.top, right: panelRect.right, bottom: panelRect.bottom, width: panelRect.width, height: panelRect.height },
      };
    })()`);

    assert.equal(setupRes.openInitial, true, 'Vertical progress bar must open on toggle click');
    assert.equal(setupRes.stillOpenAfterFramePlay, true, 'Progress bar must NOT close when clicking video frame to play');
    assert.equal(setupRes.stillOpenAfterBtnPause, true, 'Progress bar must NOT close when clicking play/pause button');
    assert.equal(setupRes.closedByToggle, true, 'Progress bar must close when clicking toggle button again');
    assert.equal(setupRes.reopenedByToggle, true, 'Progress bar must reopen on third toggle click');
    assert.equal(setupRes.detachedAttr, '1', 'Clicking top-right icon must detach progress bar');
    assert.ok(setupRes.dragDeltaX >= 180 && setupRes.dragDeltaY >= 100, `Detached bar must move freely via drag, got dx=${setupRes.dragDeltaX}, dy=${setupRes.dragDeltaY}`);
    assert.ok(setupRes.afterResizeWidth >= 420, `Detached bar right-edge resize must widen bar, got ${setupRes.afterResizeWidth}`);
    assert.equal(setupRes.aliveAfterCollapse, true, 'Detached bar must stay visible when toolbar collapses');
    assert.equal(setupRes.aliveAfterTools, true, 'Detached bar must stay visible when opening toolbar tools menu');
    assert.equal(setupRes.aliveOnBottomEdge, true, 'Detached bar must stay visible when toolbar moves to bottom horizontal edge');
    assert.equal(setupRes.inlineScrubDisplay, 'none', 'Horizontal toolbar must hide duplicate inline scrub bar while detached bar is active');
    assert.notEqual(setupRes.horizToggleDisplay, 'none', 'Horizontal toolbar must show progress bar toggle while detached');
    assert.equal(setupRes.hiddenByToggleOnBottom, true, 'Progress bar toggle must still hide detached bar');
    assert.equal(setupRes.restoredWidth, setupRes.afterResizeWidth, 'Reopening detached bar must preserve custom width');
    assert.equal(setupRes.mergedBackIntoHoriz, true, 'Clicking dock-back icon in horizontal mode must merge back cleanly');
    assert.notEqual(setupRes.inlineScrubRestored, 'none', 'Horizontal inline scrub bar must reappear after dock-back');
    assert.equal(setupRes.noteTagName, 'TEXTAREA', 'Annotation note control must be a multiline <textarea>');
    assert.ok(setupRes.noteWidthRatio >= 0.85, `Two-row full-width textarea must span >=85% of card width, got ${setupRes.noteWidthRatio}`);
    assert.equal(setupRes.freeCornerInitial, 'sw', 'Right-side annotation panel must expose SW free-corner affordance');

    // 4) Real native Chromium mouse drag-selection inside textarea extending OUTSIDE past both right & left edges of textarea & panel!
    const dragStartX = Math.round(setupRes.taBox.left + 26);
    const dragStartY = Math.round(setupRes.taBox.top + 14);
    const dragEndX = Math.round(Math.min(1436, setupRes.panelBox.right + 12));
    const dragEndY = Math.round(setupRes.taBox.top + 14);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragStartX, y: dragStartY });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragStartX, y: dragStartY, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((dragStartX + dragEndX) / 2), y: dragEndY, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragEndX, y: dragEndY, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragEndX, y: dragEndY, button: 'left', buttons: 0, clickCount: 1 });
    await new Promise((r) => setTimeout(r, 80));

    const selectionRes = await cdp.evalAsync(`(() => {
      const ta = document.querySelector('.aw-annot-card-note');
      const isFocused = document.activeElement === ta;
      const selStart = ta ? ta.selectionStart : -1;
      const selEnd = ta ? ta.selectionEnd : -1;
      const selLen = selEnd - selStart;
      return { isFocused, selStart, selEnd, selLen };
    })()`);
    assert.equal(selectionRes.isFocused, true, 'Dragging mouse outside textarea right boundary must keep focus on textarea');
    assert.ok(selectionRes.selLen >= 4, `Dragging past textarea right edge must preserve selected text, got len=${selectionRes.selLen} (${selectionRes.selStart}..${selectionRes.selEnd})`);

    // Also test dragging right-to-left past left edge of textarea & panel onto video frame
    const dragRtlStartX = Math.round(setupRes.taBox.right - 20);
    const dragRtlEndX = Math.round(Math.max(4, setupRes.panelBox.left - 80));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragRtlStartX, y: dragStartY });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragRtlStartX, y: dragStartY, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round((dragRtlStartX + dragRtlEndX) / 2), y: dragStartY, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragRtlEndX, y: dragStartY, button: 'left', buttons: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragRtlEndX, y: dragStartY, button: 'left', buttons: 0, clickCount: 1 });
    await new Promise((r) => setTimeout(r, 80));
    const rtlSelectionRes = await cdp.evalAsync(`(() => {
      const ta = document.querySelector('.aw-annot-card-note');
      const isFocused = document.activeElement === ta;
      const selLen = ta ? (ta.selectionEnd - ta.selectionStart) : -1;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      return { isFocused, selLen };
    })()`);
    assert.equal(rtlSelectionRes.isFocused, true, 'Dragging mouse outside textarea left boundary must keep focus');
    assert.ok(rtlSelectionRes.selLen >= 4, `Dragging past textarea left edge must preserve selected text, got len=${rtlSelectionRes.selLen}`);

    // 5) Real Enter key newline + 8-direction panel resize (west edge leftward + SW corner leftward/downward + dblclick reset)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'char', text: '\r' });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await cdp.send('Input.insertText', { text: '第二行补充：拉宽面板后能完整看到全部内容' });
    await new Promise((r) => setTimeout(r, 80));

    const resizeRes = await cdp.evalAsync(`(async () => {
      const host = document.getElementById('aw-r4-e2e8-host');
      const ta = host.querySelector('.aw-annot-card-note');
      const hasNewline = ta.value.includes('\\n');
      const multilineHeight = Math.round(ta.getBoundingClientRect().height);

      const panelEl = host.querySelector('.aw-fs-annot-panel');
      const before = panelEl.getBoundingClientRect();

      // Pull west edge leftward by 180px -> right edge stays anchored!
      const wHandle = panelEl.querySelector('[data-aw-fs-panel-resize="w"]');
      const wr = wHandle.getBoundingClientRect();
      wHandle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 21, button: 0, clientX: wr.left + 4, clientY: wr.top + 40, bubbles: true }));
      wHandle.dispatchEvent(new PointerEvent('pointermove', { pointerId: 21, button: 0, clientX: wr.left - 176, clientY: wr.top + 40, bubbles: true }));
      wHandle.dispatchEvent(new PointerEvent('pointerup', { pointerId: 21, button: 0, clientX: wr.left - 176, clientY: wr.top + 40, bubbles: true }));
      const afterW = panelEl.getBoundingClientRect();

      // Pull SW corner leftward 60px & downward 150px
      const swHandle = panelEl.querySelector('[data-aw-fs-panel-resize="sw"]');
      const swr = swHandle.getBoundingClientRect();
      swHandle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 22, button: 0, clientX: swr.left + 6, clientY: swr.top + 6, bubbles: true }));
      swHandle.dispatchEvent(new PointerEvent('pointermove', { pointerId: 22, button: 0, clientX: swr.left - 54, clientY: swr.top + 156, bubbles: true }));
      swHandle.dispatchEvent(new PointerEvent('pointerup', { pointerId: 22, button: 0, clientX: swr.left - 54, clientY: swr.top + 156, bubbles: true }));
      const afterSW = panelEl.getBoundingClientRect();

      // Double-click panel header restores default compact size
      const head = panelEl.querySelector('[data-aw-fs-panel-drag="1"]');
      head.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      const afterReset = panelEl.getBoundingClientRect();
      const dbg = window.__e2e8Ctrl.getDebugState();

      window.__e2e8Ctrl.destroy();
      host.remove();
      return {
        hasNewline,
        multilineHeight,
        beforeW: Math.round(before.width),
        beforeRight: Math.round(before.right),
        afterWW: Math.round(afterW.width),
        afterWRight: Math.round(afterW.right),
        afterSWW: Math.round(afterSW.width),
        afterSWH: Math.round(afterSW.height),
        beforeH: Math.round(before.height),
        afterResetW: Math.round(afterReset.width),
        panelSizeAfterReset: dbg.fsAnnotPanelSize,
      };
    })()`);

    assert.equal(resizeRes.hasNewline, true, 'Pressing Enter inside annotation textarea must insert a newline');
    assert.ok(resizeRes.multilineHeight >= 46, `Multiline textarea must auto-grow vertically, got ${resizeRes.multilineHeight}px`);
    assert.ok(resizeRes.afterWW >= resizeRes.beforeW + 150, `Pulling west edge leftward must widen panel, got ${resizeRes.beforeW} -> ${resizeRes.afterWW}`);
    assert.ok(Math.abs(resizeRes.afterWRight - resizeRes.beforeRight) <= 3, `Pulling west edge must keep right edge anchored (${resizeRes.beforeRight} vs ${resizeRes.afterWRight})`);
    assert.ok(resizeRes.afterSWW >= resizeRes.afterWW + 40 && resizeRes.afterSWH >= resizeRes.beforeH + 120, `Pulling SW corner must expand width & height, got ${resizeRes.afterSWW}x${resizeRes.afterSWH}`);
    assert.equal(resizeRes.panelSizeAfterReset, null, 'Double-clicking panel header must reset custom panel size');
    assert.ok(resizeRes.afterResetW <= 380, `Reset panel width must return to compact default, got ${resizeRes.afterResetW}`);
    assert.deepEqual(cdp.errors, [], `Zero uncaught JS errors expected, got ${cdp.errors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await inst.stop();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Round 4 E2E 9 (Headless Chromium): pinned fullscreen annotation toolbar, attached scrub width resize & PR-style timeline zoom/pan', async (t) => {
  const browserExe = findBrowserExe();
  if (!browserExe) {
    t.skip('No local Chromium/Edge executable available');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-e2e9-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  const profDir = path.join(tmpDir, 'prof');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(profDir, { recursive: true });

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    host: '127.0.0.1',
    dataDir,
    defaultWorkspace: wsDir,
    enableCdp: false,
  });
  const baseUrl = `http://127.0.0.1:${inst.port}`;

  let browserProc = null;
  let ws = null;
  try {
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--disable-extensions',
      '--disable-component-extensions-with-background-pages',
      '--disable-sync',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-default-apps',
      '--remote-debugging-port=0',
      '--window-size=1440,940',
      `--user-data-dir=${profDir}`,
      'about:blank',
    ];
    browserProc = spawn(browserExe, args, { stdio: 'ignore' });
    const debugPort = await waitForPortFile(profDir, 10000);
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    const pageTarget = targets.find((x) => x.type === 'page' && x.webSocketDebuggerUrl);
    assert.ok(pageTarget, 'Expected page target');

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 940, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: `${baseUrl}/?conversationId=r4-e2e9` });

    let readyCheck = false;
    for (let i = 0; i < 60; i++) {
      try {
        const ok = await cdp.evalAsync(`Boolean(window.AnchorWheelMediaStudio && window.AnchorWheelMediaStudio.mountMediaStudio)`);
        if (ok) { readyCheck = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(readyCheck, true, 'AnchorWheelMediaStudio must load in headless Chromium');

    const res = await cdp.evalAsync(`(async () => {
      try {
        localStorage.removeItem('aw_video_fs_panel_size_v1');
        localStorage.removeItem('aw_video_fs_panel_pos_v1');
        localStorage.removeItem('aw_video_fs_scrub_width_v1');
        localStorage.removeItem('aw_video_fs_scrub_state_v1');
      } catch {}
      document.documentElement.setAttribute('data-aw-theme', 'obsidian');
      document.documentElement.setAttribute('data-aw-click-motion', '1');
      const host = document.createElement('div');
      host.id = 'aw-r4-e2e9-host';
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0d0e14;';
      document.body.appendChild(host);

      const mockAnnotations = Array.from({ length: 10 }, (_, idx) => ({
        id: 'ann_' + (idx + 1),
        seq: idx + 1,
        color: ['#FF4D3D', '#2AD6C6', '#FFB800', '#52E085'][idx % 4],
        note: '批注 #' + (idx + 1) + '：检查前景人物运动轨迹与台灯遮挡细节，确认镜头衔接自然。',
        status: 'pending',
        anchors: [
          {
            id: 'anc_' + (idx + 1),
            timeSec: idx < 5 ? (0.5 + idx * 0.7) : (40 + idx * 12),
            frameNo: Math.round((idx < 5 ? (0.5 + idx * 0.7) : (40 + idx * 12)) * 30),
            shapes: [],
          },
        ],
      }));

      window.__e2e9Ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(
        host,
        {
          ok: true,
          ready: true,
          format: 'video',
          path: 'C:/mock/long_review_162s.mp4',
          title: 'long_review_162s.mp4',
          streamUrl: '',
          durationSec: 162.58,
          videoMeta: { width: 1920, height: 1080, fps: 30, duration: 162.58, videoCodec: 'h264', audioCodec: 'aac' },
        },
        document,
        {
          videoFullscreenStripSide: 'left',
          videoFullscreenControlMode: 'side_strip',
          videoFullscreenStripPinned: false,
          onLoadAnnotations: async () => ({ ok: true, record: { annotations: mockAnnotations } }),
          onListAnnotations: async () => ({ ok: true, records: [] }),
        }
      );

      let mockCurTime = 0;
      const v = host.querySelector('video.aw-video-el');
      Object.defineProperty(v, 'duration', { configurable: true, get: () => 162.58 });
      Object.defineProperty(v, 'currentTime', {
        configurable: true,
        get: () => mockCurTime,
        set: (val) => { mockCurTime = Number(val) || 0; },
      });
      await new Promise((r) => setTimeout(r, 90));

      window.__e2e9Ctrl.enterFullscreen();
      await new Promise((r) => setTimeout(r, 80));

      // PART 1: Pinned Annotation Toolbar inside Fullscreen Panel
      host.querySelector('[data-aw-fs-act="panel"]').click();
      await new Promise((r) => setTimeout(r, 260));
      const panelEl = host.querySelector('.aw-fs-annot-panel');
      const toolbarEl = panelEl.querySelector('.aw-annot-toolbar');
      const scrollBody = panelEl.querySelector('.aw-annot-scroll-body');
      const cardsBefore = panelEl.querySelectorAll('.aw-annot-card');
      const tbRectBefore = toolbarEl.getBoundingClientRect();
      const firstCardBefore = cardsBefore[0].getBoundingClientRect();
      const canScroll = scrollBody.scrollHeight > scrollBody.clientHeight + 40;
      scrollBody.scrollTop = 260;
      await new Promise((r) => setTimeout(r, 40));
      const tbRectAfter = toolbarEl.getBoundingClientRect();
      const firstCardAfter = cardsBefore[0].getBoundingClientRect();
      const pinnedUnmoved = Math.abs(tbRectAfter.top - tbRectBefore.top) <= 1.5;
      const cardsScrolled = firstCardAfter.top < firstCardBefore.top - 120;

      // PART 2: Attached Scrub Bar Custom Width Resize (left edge -> right resizer)
      host.querySelector('[data-aw-fs-act="vert-scrub"]').click();
      await new Promise((r) => setTimeout(r, 240));
      const pop = host.querySelector('.aw-fs-vert-scrub-pop');
      const attachedBefore = pop.getAttribute('data-detached') === '0' && pop.getAttribute('data-edge') === 'left';
      const eResizer = pop.querySelector('[data-aw-scrub-resize="e"]');
      const wResizer = pop.querySelector('[data-aw-scrub-resize="w"]');
      const ePe = getComputedStyle(eResizer).pointerEvents;
      const wPe = getComputedStyle(wResizer).pointerEvents;
      const popRectBefore = pop.getBoundingClientRect();
      const er = eResizer.getBoundingClientRect();
      eResizer.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 31, button: 0, clientX: er.left + 4, clientY: er.top + 20, bubbles: true }));
      eResizer.dispatchEvent(new PointerEvent('pointermove', { pointerId: 31, button: 0, clientX: er.left + 324, clientY: er.top + 20, bubbles: true }));
      eResizer.dispatchEvent(new PointerEvent('pointerup', { pointerId: 31, button: 0, clientX: er.left + 324, clientY: er.top + 20, bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      const popRectAfter = pop.getBoundingClientRect();
      const stillAttachedAfterResize = pop.getAttribute('data-detached') === '0';
      const leftAnchored = Math.abs(popRectAfter.left - popRectBefore.left) <= 2;
      const persistedWidth = Number(localStorage.getItem('aw_video_fs_scrub_width_v1') || 0);

      // PART 3: PR-Style Timeline Zoom & Pan + Crowded Annotation Dot Separation
      const getDotGap = () => {
        const dots = Array.from(pop.querySelectorAll('.aw-scrub-annot-dot'));
        if (dots.length < 5) return { count: dots.length, gap: 0 };
        const xs = dots.slice(0, 5).map((d) => d.getBoundingClientRect().left).sort((a, b) => a - b);
        return { count: dots.length, gap: xs[xs.length - 1] - xs[0] };
      };
      const dots1x = getDotGap();
      const zoomRailHiddenAt1x = pop.querySelector('.aw-scrub-zoom-rail').hidden;

      const zoomInBtn = pop.querySelector('[data-aw-scrub-zoom="in"]');
      zoomInBtn.click();
      zoomInBtn.click();
      zoomInBtn.click();
      await new Promise((r) => setTimeout(r, 40));
      const scrubEl = pop.querySelector('.aw-fs-scrub');
      const sr = scrubEl.getBoundingClientRect();
      scrubEl.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: sr.left + 20, clientY: sr.top + 8, bubbles: true, cancelable: true }));
      await new Promise((r) => setTimeout(r, 40));

      const dbgZoomed = window.__e2e9Ctrl.getDebugState();
      const dotsZoomed = getDotGap();
      const zoomRailVisible = !pop.querySelector('.aw-scrub-zoom-rail').hidden;
      const miniDotCount = pop.querySelectorAll('.aw-scrub-zoom-mini-dot').length;
      const zoomBadgeTxt = pop.querySelector('[data-aw-scrub-zoom="reset"]').textContent;

      scrubEl.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 33, button: 0, clientX: sr.left + sr.width * 0.5, clientY: sr.top + 9, bubbles: true }));
      scrubEl.dispatchEvent(new PointerEvent('pointerup', { pointerId: 33, button: 0, clientX: sr.left + sr.width * 0.5, clientY: sr.top + 9, bubbles: true }));
      const seekTimeZoomedMid = mockCurTime;

      const thumb = pop.querySelector('.aw-scrub-zoom-thumb');
      const tr = thumb.getBoundingClientRect();
      const trackR = pop.querySelector('.aw-scrub-zoom-track').getBoundingClientRect();
      const startBeforePan = dbgZoomed.scrubViewStart;
      thumb.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 34, button: 0, clientX: tr.left + tr.width / 2, clientY: tr.top + 5, bubbles: true }));
      thumb.dispatchEvent(new PointerEvent('pointermove', { pointerId: 34, button: 0, clientX: tr.left + tr.width / 2 + trackR.width * 0.35, clientY: tr.top + 5, bubbles: true }));
      thumb.dispatchEvent(new PointerEvent('pointerup', { pointerId: 34, button: 0, clientX: tr.left + tr.width / 2 + trackR.width * 0.35, clientY: tr.top + 5, bubbles: true }));
      const startAfterPan = window.__e2e9Ctrl.getDebugState().scrubViewStart;

      pop.querySelector('[data-aw-scrub-zoom="reset"]').click();
      await new Promise((r) => setTimeout(r, 30));
      const zoomAfterReset = window.__e2e9Ctrl.getDebugState().scrubZoom;
      const railHiddenAfterReset = pop.querySelector('.aw-scrub-zoom-rail').hidden;

      eResizer.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 40));
      const widthAfterDblReset = Math.round(pop.getBoundingClientRect().width);

      window.__e2e9Ctrl.destroy();
      host.remove();
      return {
        canScroll,
        pinnedUnmoved,
        cardsScrolled,
        attachedBefore,
        ePe,
        wPe,
        popWBefore: Math.round(popRectBefore.width),
        popWAfter: Math.round(popRectAfter.width),
        stillAttachedAfterResize,
        leftAnchored,
        persistedWidth,
        dots1x,
        dotsZoomed,
        zoomRailHiddenAt1x,
        zoomRailVisible,
        miniDotCount,
        zoomBadgeTxt,
        scrubZoomVal: dbgZoomed.scrubZoom,
        seekTimeZoomedMid,
        startBeforePan,
        startAfterPan,
        zoomAfterReset,
        railHiddenAfterReset,
        widthAfterDblReset,
      };
    })()`);

    assert.equal(res.canScroll, true, 'Annotation scroll body must overflow vertically with 10 annotations');
    assert.equal(res.pinnedUnmoved, true, 'Isolated archive/new-annotation toolbar must NOT scroll out of view');
    assert.equal(res.cardsScrolled, true, 'Annotation cards must scroll independently beneath fixed toolbar');
    assert.equal(res.attachedBefore, true, 'Scrub popover must start attached on left edge');
    assert.equal(res.ePe, 'auto', 'Right resizer must be active when attached to left toolbar');
    assert.equal(res.wPe, 'none', 'Inner left resizer must stay disabled when attached to left toolbar');
    assert.ok(res.popWAfter >= res.popWBefore + 260, `Dragging attached right edge must widen scrub bar, got ${res.popWBefore} -> ${res.popWAfter}`);
    assert.equal(res.stillAttachedAfterResize, true, 'Resizing attached scrub bar must keep it attached');
    assert.equal(res.leftAnchored, true, 'Resizing attached scrub bar on left edge must anchor left side next to toolbar');
    assert.ok(res.persistedWidth >= 560, `Custom attached width must persist in localStorage, got ${res.persistedWidth}`);
    assert.equal(res.zoomRailHiddenAt1x, true, 'PR minimap zoom rail must stay hidden at 1x');
    assert.equal(res.zoomRailVisible, true, 'PR minimap zoom rail must appear when zoomed > 1x');
    assert.ok(res.scrubZoomVal >= 4.0, `Expected timeline zoom >= 4x, got ${res.scrubZoomVal}`);
    assert.equal(res.miniDotCount, 10, `PR minimap must display all 10 global annotation ticks, got ${res.miniDotCount}`);
    assert.ok(res.dotsZoomed.gap >= res.dots1x.gap * 3.0, `Crowded annotation dots must spread apart cleanly when zoomed (${res.dots1x.gap.toFixed(1)}px -> ${res.dotsZoomed.gap.toFixed(1)}px)`);
    assert.ok(res.seekTimeZoomedMid > 0 && res.seekTimeZoomedMid < 35, `Clicking midpoint of zoomed left window must seek inside zoomed window, got ${res.seekTimeZoomedMid}s`);
    assert.ok(res.startAfterPan > res.startBeforePan + 0.15, `Dragging PR minimap thumb must pan viewport forward (${res.startBeforePan} -> ${res.startAfterPan})`);
    assert.equal(res.zoomAfterReset, 1, 'Clicking zoom badge must reset timeline zoom to 1x');
    assert.equal(res.railHiddenAfterReset, true, 'PR minimap zoom rail must hide again after resetting to 1x');
    assert.ok(res.widthAfterDblReset <= 340, `Double-clicking resizer must restore default width, got ${res.widthAfterDblReset}px`);
    assert.deepEqual(cdp.errors, [], `Zero uncaught JS errors expected, got ${cdp.errors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await inst.stop();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('Round 4 Unit 10: Fullscreen DirectComposition CSS hygiene & StateStore fullscreen layout persistence sanitization', () => {
  const css = fs.readFileSync(path.join(ROOT, 'sidecars', 'anchor_wheel', 'shared', 'wheel_styles.css'), 'utf8');

  // 1. Ensure video fullscreen/stage overlays never carry backdrop-filter blur (prevents DirectComposition overlay failure)
  const videoOverlayBlocks = [
    '.aw-fs-toolbar-inner',
    '.aw-video-fs-exit',
    '.aw-fs-wave-float',
    '.aw-fs-draw-palette',
    '.aw-fs-annot-panel-inner',
    '.aw-fs-inline-card',
    '.aw-fs-vert-scrub-pop',
    '.aw-media-seek-hud',
    '.aw-media-buffer-pill',
  ];
  for (const sel of videoOverlayBlocks) {
    const idx = css.indexOf(sel);
    assert.ok(idx >= 0, `Expected CSS selector ${sel}`);
    const blockEnd = css.indexOf('}', idx);
    const blockText = css.slice(idx, blockEnd + 1);
    assert.equal(
      /backdrop-filter\s*:\s*blur/i.test(blockText),
      false,
      `Video overlay ${sel} must not use backdrop-filter: blur(...)`
    );
  }

  // 2. Ensure base .aw-video-el rule does NOT permanently force will-change: transform
  const videoElMatch = css.match(/\.aw-video-el\s*\{[^}]*\}/);
  assert.ok(videoElMatch, 'Expected .aw-video-el CSS rule');
  assert.equal(
    /will-change\s*:\s*transform/i.test(videoElMatch[0]),
    false,
    'Base .aw-video-el must not permanently pin will-change: transform (only when zoomed)'
  );
  assert.ok(
    /\.aw-video-frame\[data-zoomed="1"\]\s+\.aw-video-el\s*\{[^}]*will-change\s*:\s*transform/i.test(css),
    'Zoomed .aw-video-el must promote will-change: transform only while zoomed'
  );

  // 3. StateStore sanitization of videoFullscreenScrubState & videoFullscreenAnnotPanelLayout
  const cleaned = sanitizeSettings({
    videoFullscreenScrubState: { mode: 'detached', rx: 1.4, ry: -0.2, width: 9999 },
    videoFullscreenAnnotPanelLayout: { rx: 0.72, ry: 0.15, w: 460, h: 520 },
  });
  assert.deepEqual(cleaned.videoFullscreenScrubState, {
    mode: 'detached',
    rx: 1,
    ry: 0,
    width: 1360,
  });
  assert.deepEqual(cleaned.videoFullscreenAnnotPanelLayout, {
    rx: 0.72,
    ry: 0.15,
    w: 460,
    h: 520,
  });

  const nullish = sanitizeSettings({
    videoFullscreenScrubState: { mode: 'invalid', rx: { toString: 0 }, ry: [1], width: true },
    videoFullscreenAnnotPanelLayout: { rx: { valueOf: null }, ry: null, w: {}, h: [] },
  });
  assert.equal(nullish.videoFullscreenScrubState, null);
  assert.equal(nullish.videoFullscreenAnnotPanelLayout, null);
});

test('Round 4 E2E 11 (Headless Chromium): Cross-video & cross-viewport fullscreen scrub memory + Unified Annotation Undo/Redo', async (t) => {
  const exe = findBrowserExe();
  if (!exe) {
    t.skip('No headless Chromium binary available');
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-r4-e2e11-'));
  const dataDir = path.join(tmpDir, 'data');
  const wsDir = path.join(tmpDir, 'ws');
  const profileDir = path.join(tmpDir, 'profile');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const inst = await startServer({ standalone: true, noCdp: true, noUpdateCheck: true, dataDir, workspaceRoots: [wsDir] });
  const baseUrl = `http://127.0.0.1:${inst.port}`;

  let browserProc = null;
  let ws = null;
  try {
    browserProc = spawn(
      exe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        `--user-data-dir=${profileDir}`,
        '--remote-debugging-port=0',
        '--window-size=1440,900',
        `${baseUrl}/`,
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    const cdpPort = await waitForPortFile(profileDir);
    const pages = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = pages.find((p) => p.type === 'page') || pages[0];
    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    const cdp = new MiniCdp(ws);
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    let readyCheck = false;
    for (let i = 0; i < 60; i++) {
      try {
        const ok = await cdp.evalAsync(`Boolean(window.AnchorWheelMediaStudio && window.AnchorWheelMediaStudio.mountMediaStudio)`);
        if (ok) { readyCheck = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(readyCheck, true, 'AnchorWheelMediaStudio must load in headless Chromium');

    // Part A: Fullscreen detached scrub bar persistence across videos + screen sizes
    const partA = await cdp.evalAsync(`(async () => {
      try {
        localStorage.removeItem('aw_video_fs_panel_size_v1');
        localStorage.removeItem('aw_video_fs_panel_pos_v1');
        localStorage.removeItem('aw_video_fs_scrub_width_v1');
        localStorage.removeItem('aw_video_fs_scrub_state_v1');
      } catch {}
      document.documentElement.setAttribute('data-aw-theme', 'obsidian');
      document.documentElement.setAttribute('data-aw-click-motion', '0');

      let savedPrefs = {};
      const mountVideo = (pathStr, titleStr, hostW, hostH) => {
        const host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:0;top:0;width:' + hostW + 'px;height:' + hostH + 'px;z-index:99999;background:#000;';
        document.body.appendChild(host);
        const ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(
          host,
          {
            ok: true,
            ready: true,
            format: 'video',
            path: pathStr,
            title: titleStr,
            streamUrl: '',
            durationSec: 120,
            videoMeta: { width: 1920, height: 1080, fps: 30, duration: 120, videoCodec: 'h264', audioCodec: 'aac' },
          },
          document,
          {
            videoFullscreenEdge: 'left',
            videoFullscreenOffset: 0.5,
            videoFullscreenToolbarCollapsed: false,
            videoFullscreenScrubState: savedPrefs.videoFullscreenScrubState ?? null,
            videoFullscreenAnnotPanelLayout: savedPrefs.videoFullscreenAnnotPanelLayout ?? null,
            onUpdateFullscreenPrefs: (patch) => {
              Object.assign(savedPrefs, patch || {});
            },
          }
        );
        return { host, ctrl };
      };

      // Video 1 at 1440x900: open scrub, detach, drag to bottom-right quadrant, resize to ~540px
      const v1 = mountVideo('C:/mock/video_alpha.mp4', 'video_alpha.mp4', 1440, 900);
      v1.ctrl.enterFullscreen();
      await new Promise((r) => setTimeout(r, 40));
      v1.host.querySelector('[data-aw-fs-act="vert-scrub"]').click();
      await new Promise((r) => setTimeout(r, 40));
      let pop = v1.host.querySelector('.aw-fs-vert-scrub-pop');
      pop.querySelector('[data-aw-fs-act="scrub-detach"]').click();
      await new Promise((r) => setTimeout(r, 40));

      // Drag header to custom position
      const dragHead = pop.querySelector('[data-aw-scrub-drag="1"]');
      const hr = dragHead.getBoundingClientRect();
      dragHead.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: hr.left + 30, clientY: hr.top + 10 }));
      dragHead.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 1, clientX: hr.left + 30 + 360, clientY: hr.top + 10 + 180 }));
      dragHead.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1, clientX: hr.left + 30 + 360, clientY: hr.top + 10 + 180 }));
      await new Promise((r) => setTimeout(r, 40));

      // Resize east edge wider by +180px
      const eRes = pop.querySelector('[data-aw-scrub-resize="e"]');
      const er = eRes.getBoundingClientRect();
      eRes.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 2, clientX: er.left + 3, clientY: er.top + 15 }));
      eRes.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, button: 0, pointerId: 2, clientX: er.left + 3 + 180, clientY: er.top + 15 }));
      eRes.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 2, clientX: er.left + 3 + 180, clientY: er.top + 15 }));
      await new Promise((r) => setTimeout(r, 40));

      const v1Rect = pop.getBoundingClientRect();
      const v1Saved = savedPrefs.videoFullscreenScrubState ? { ...savedPrefs.videoFullscreenScrubState } : null;
      v1.ctrl.exitFullscreen();
      v1.ctrl.destroy();
      v1.host.remove();

      // Video 2 at SAME 1440x900: click left scrub button -> must restore detached mode, exact pos & exact width!
      const v2 = mountVideo('C:/mock/video_beta.mp4', 'video_beta.mp4', 1440, 900);
      v2.ctrl.enterFullscreen();
      await new Promise((r) => setTimeout(r, 40));
      v2.host.querySelector('[data-aw-fs-act="vert-scrub"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const pop2 = v2.host.querySelector('.aw-fs-vert-scrub-pop');
      const v2Detached = pop2?.getAttribute('data-detached') === '1';
      const v2Rect = pop2.getBoundingClientRect();
      v2.ctrl.destroy();
      v2.host.remove();

      window.__awE2e11SavedPrefs = savedPrefs;
      return {
        v1Saved,
        v1Rect: { left: Math.round(v1Rect.left), top: Math.round(v1Rect.top), width: Math.round(v1Rect.width) },
        v2Detached,
        v2Rect: { left: Math.round(v2Rect.left), top: Math.round(v2Rect.top), width: Math.round(v2Rect.width) },
      };
    })()`);

    // Resize real Chromium viewport to small 420x520 screen & verify new video adapts cleanly without clipping!
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 420,
      height: 520,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const partASmall = await cdp.evalAsync(`(async () => {
      const savedPrefs = window.__awE2e11SavedPrefs || {};
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#000;';
      document.body.appendChild(host);
      const ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(
        host,
        {
          ok: true,
          ready: true,
          format: 'video',
          path: 'C:/mock/video_gamma.mp4',
          title: 'video_gamma.mp4',
          streamUrl: '',
          durationSec: 120,
          videoMeta: { width: 1920, height: 1080, fps: 30, duration: 120, videoCodec: 'h264', audioCodec: 'aac' },
        },
        document,
        {
          videoFullscreenEdge: 'left',
          videoFullscreenOffset: 0.5,
          videoFullscreenToolbarCollapsed: false,
          videoFullscreenScrubState: savedPrefs.videoFullscreenScrubState ?? null,
          videoFullscreenAnnotPanelLayout: savedPrefs.videoFullscreenAnnotPanelLayout ?? null,
        }
      );
      ctrl.enterFullscreen();
      await new Promise((r) => setTimeout(r, 40));
      host.querySelector('[data-aw-fs-act="vert-scrub"]').click();
      await new Promise((r) => setTimeout(r, 40));
      const pop3 = host.querySelector('.aw-fs-vert-scrub-pop');
      const v3Detached = pop3?.getAttribute('data-detached') === '1';
      const v3Rect = pop3.getBoundingClientRect();
      ctrl.destroy();
      host.remove();
      return {
        v3Detached,
        v3Rect: { left: Math.round(v3Rect.left), top: Math.round(v3Rect.top), right: Math.round(v3Rect.right), bottom: Math.round(v3Rect.bottom), width: Math.round(v3Rect.width) },
      };
    })()`);

    // Restore 1440x900 viewport for Part B
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    assert.equal(partA.v1Saved?.mode, 'detached', 'Detached scrub mode must be persisted');
    assert.ok(partA.v1Rect.width >= 480, `Expected resized scrub width >= 480, got ${partA.v1Rect.width}`);
    assert.equal(partA.v2Detached, true, 'New video must automatically restore detached scrub mode');
    assert.ok(Math.abs(partA.v2Rect.width - partA.v1Rect.width) <= 2, `New video must restore exact width (${partA.v1Rect.width} vs ${partA.v2Rect.width})`);
    assert.ok(Math.abs(partA.v2Rect.left - partA.v1Rect.left) <= 3, `New video must restore exact X (${partA.v1Rect.left} vs ${partA.v2Rect.left})`);
    assert.ok(Math.abs(partA.v2Rect.top - partA.v1Rect.top) <= 3, `New video must restore exact Y (${partA.v1Rect.top} vs ${partA.v2Rect.top})`);
    assert.equal(partASmall.v3Detached, true, 'Narrow screen must still preserve detached mode');
    assert.ok(partASmall.v3Rect.left >= 7 && partASmall.v3Rect.right <= 413 && partASmall.v3Rect.top >= 7 && partASmall.v3Rect.bottom <= 513, `Narrow screen must clamp detached scrub bar strictly inside 420x520 viewport, got ${JSON.stringify(partASmall.v3Rect)}`);

    // Part B: Unified Annotation Session Undo & Redo (normal dock + fullscreen panel/palette + keyboard + audio)
    const partB = await cdp.evalAsync(`(async () => {
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0d0e14;';
      document.body.appendChild(host);
      const ctrl = window.AnchorWheelMediaStudio.mountMediaStudio(
        host,
        {
          ok: true,
          ready: true,
          format: 'video',
          path: 'C:/mock/undo_redo_test.mp4',
          title: 'undo_redo_test.mp4',
          streamUrl: '',
          durationSec: 60,
          videoMeta: { width: 1920, height: 1080, fps: 30, duration: 60, videoCodec: 'h264', audioCodec: 'aac' },
        },
        document,
        { videoFullscreenEdge: 'bottom', videoFullscreenToolbarCollapsed: false }
      );
      await new Promise((r) => setTimeout(r, 30));

      // Open annotation dock
      host.querySelector('[data-aw-vid-act="annotate-toggle"]').click();
      await new Promise((r) => setTimeout(r, 20));
      const undoBtn = () => host.querySelector('.aw-annot-notebook [data-aw-annot-act="undo"]');
      const redoBtn = () => host.querySelector('.aw-annot-notebook [data-aw-annot-act="redo"]');

      const initialUndoDisabled = undoBtn().disabled;
      const initialRedoDisabled = redoBtn().disabled;

      // 1. Switching tools & picking brush color must NOT create undo steps!
      host.querySelector('.aw-annot-notebook [data-aw-annot-tool="ellipse"]').click();
      host.querySelector('.aw-annot-notebook [data-aw-annot-color="#2AD6C6"]').click();
      const undoDisabledAfterToolSwitch = undoBtn().disabled;

      // 2. Create new annotation -> Undo -> Redo
      host.querySelector('.aw-annot-notebook [data-aw-annot-act="new"]').click();
      await new Promise((r) => setTimeout(r, 20));
      const countAfterNew = ctrl.getDebugState().pendingAnnotationsCount;
      const undoEnabledAfterNew = !undoBtn().disabled;

      undoBtn().click();
      const countAfterUndoNew = ctrl.getDebugState().pendingAnnotationsCount;
      const redoEnabledAfterUndoNew = !redoBtn().disabled;

      // Switching tools while redo stack is non-empty must NOT clear redo stack!
      host.querySelector('.aw-annot-notebook [data-aw-annot-tool="arrow"]').click();
      const redoStillEnabledAfterToolSwitch = !redoBtn().disabled;

      redoBtn().click();
      const countAfterRedoNew = ctrl.getDebugState().pendingAnnotationsCount;

      // 3. Edit note text -> immediately undo BEFORE 650ms debounce fires -> redo!
      const ta = host.querySelector('.aw-annot-card-note');
      ta.focus();
      ta.value = '这里画面闪烁偏严重';
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      const undoEnabledDuringTyping = !undoBtn().disabled;

      // Ctrl+Z inside note textarea must undo text cleanly
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
      const noteAfterCtrlZ = ctrl.getAnnotationsSnapshot()[0]?.note || '';

      // Ctrl+Y must redo text cleanly
      const ta2 = host.querySelector('.aw-annot-card-note');
      ta2.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true, cancelable: true }));
      const noteAfterCtrlY = ctrl.getAnnotationsSnapshot()[0]?.note || '';

      // 4. Add a shape, then delete the entire pending annotation card -> Undo restores card + note + shape -> Redo deletes again!
      ctrl.addAnnotShape({ type: 'rect', x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.4 });
      const shapesBeforeDel = ctrl.getDebugState().currentFrameShapesCount;
      host.querySelector('[data-aw-ann-del]').click();
      await new Promise((r) => setTimeout(r, 20));
      const countAfterDeleteCard = ctrl.getDebugState().pendingAnnotationsCount;

      undoBtn().click();
      const snapAfterUndoDel = ctrl.getAnnotationsSnapshot();
      const restoredCount = snapAfterUndoDel.length;
      const restoredNote = snapAfterUndoDel[0]?.note || '';
      const restoredShapes = snapAfterUndoDel[0]?.anchors?.[0]?.shapes?.length || 0;

      redoBtn().click();
      const countAfterRedoDel = ctrl.getDebugState().pendingAnnotationsCount;

      // Undo delete again so card is present, then enter fullscreen & check panel toolbar undo/redo visibility with drawing OFF!
      undoBtn().click();
      ctrl.setAnnotMode(false);
      ctrl.enterFullscreen();
      ctrl.setFsAnnotPanelOpen(true);
      await new Promise((r) => setTimeout(r, 30));
      const fsPanelUndoVisible = getComputedStyle(host.querySelector('.aw-fs-annot-panel-body [data-aw-annot-act="undo"]')).display !== 'none';
      const fsPanelRedoVisible = getComputedStyle(host.querySelector('.aw-fs-annot-panel-body [data-aw-annot-act="redo"]')).display !== 'none';
      const fsPaletteHasRedo = Boolean(host.querySelector('.aw-fs-draw-palette [data-aw-annot-act="redo"]'));

      ctrl.destroy();
      host.remove();

      // 5. Audio annotation notebook also has unified Undo/Redo!
      const audioHost = document.createElement('div');
      audioHost.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#0d0e14;';
      document.body.appendChild(audioHost);
      const audioCtrl = window.AnchorWheelMediaStudio.mountMediaStudio(
        audioHost,
        {
          ok: true,
          ready: true,
          format: 'audio',
          path: 'C:/mock/voice.wav',
          title: 'voice.wav',
          streamUrl: '',
          audioMeta: { duration: 15, sampleRate: 48000, channels: 2 },
        },
        document,
        {}
      );
      audioCtrl.createNewAnnotation({ note: '人声齿音偏重', attachCurrentTime: true });
      const audioCountBeforeUndo = audioCtrl.getDebugState().pendingAnnotationsCount;
      audioHost.querySelector('.aw-annot-notebook [data-aw-annot-act="undo"]').click();
      const audioCountAfterUndo = audioCtrl.getDebugState().pendingAnnotationsCount;
      audioHost.querySelector('.aw-annot-notebook [data-aw-annot-act="redo"]').click();
      const audioCountAfterRedo = audioCtrl.getDebugState().pendingAnnotationsCount;
      audioCtrl.destroy();
      audioHost.remove();

      return {
        initialUndoDisabled,
        initialRedoDisabled,
        undoDisabledAfterToolSwitch,
        countAfterNew,
        undoEnabledAfterNew,
        countAfterUndoNew,
        redoEnabledAfterUndoNew,
        redoStillEnabledAfterToolSwitch,
        countAfterRedoNew,
        undoEnabledDuringTyping,
        noteAfterCtrlZ,
        noteAfterCtrlY,
        shapesBeforeDel,
        countAfterDeleteCard,
        restoredCount,
        restoredNote,
        restoredShapes,
        countAfterRedoDel,
        fsPanelUndoVisible,
        fsPanelRedoVisible,
        fsPaletteHasRedo,
        audioCountBeforeUndo,
        audioCountAfterUndo,
        audioCountAfterRedo,
      };
    })()`);

    assert.equal(partB.initialUndoDisabled, true);
    assert.equal(partB.initialRedoDisabled, true);
    assert.equal(partB.undoDisabledAfterToolSwitch, true, 'Switching drawing tools/colors must NOT create an undo step');
    assert.equal(partB.countAfterNew, 1);
    assert.equal(partB.undoEnabledAfterNew, true);
    assert.equal(partB.countAfterUndoNew, 0, 'Undo must revert newly created annotation');
    assert.equal(partB.redoEnabledAfterUndoNew, true);
    assert.equal(partB.redoStillEnabledAfterToolSwitch, true, 'Switching tools must NOT wipe the Redo stack');
    assert.equal(partB.countAfterRedoNew, 1, 'Redo must restore undone annotation');
    assert.equal(partB.undoEnabledDuringTyping, true, 'Undo button must activate immediately upon text input');
    assert.equal(partB.noteAfterCtrlZ, '', 'Ctrl+Z must revert note text edit');
    assert.equal(partB.noteAfterCtrlY, '这里画面闪烁偏严重', 'Ctrl+Y must redo note text edit');
    assert.equal(partB.shapesBeforeDel, 1);
    assert.equal(partB.countAfterDeleteCard, 0);
    assert.equal(partB.restoredCount, 1, 'Undo must restore deleted pending annotation card');
    assert.equal(partB.restoredNote, '这里画面闪烁偏严重', 'Undo of deleted card must restore its text note');
    assert.equal(partB.restoredShapes, 1, 'Undo of deleted card must restore its drawn shapes');
    assert.equal(partB.countAfterRedoDel, 0, 'Redo must re-apply card deletion');
    assert.equal(partB.fsPanelUndoVisible, true, 'Fullscreen annotation panel must expose Undo button even when drawing mode is OFF');
    assert.equal(partB.fsPanelRedoVisible, true, 'Fullscreen annotation panel must expose Redo button even when drawing mode is OFF');
    assert.equal(partB.fsPaletteHasRedo, true, 'Fullscreen drawing palette must include Redo button');
    assert.equal(partB.audioCountBeforeUndo, 1);
    assert.equal(partB.audioCountAfterUndo, 0, 'Audio notebook Undo must revert annotation creation');
    assert.equal(partB.audioCountAfterRedo, 1, 'Audio notebook Redo must restore annotation creation');
    assert.deepEqual(cdp.errors, [], `Zero uncaught JS errors expected, got ${cdp.errors.join('; ')}`);
  } finally {
    try { ws?.close(); } catch {}
    if (browserProc) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 1500);
        browserProc.once('exit', () => { clearTimeout(timer); resolve(); });
        try { browserProc.kill(); } catch { resolve(); }
      });
    }
    await inst.stop();
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('v0.21.0-beta.2: fullscreen video stage isolates DirectComposition layers & resets fsDrawingAvoid on blur', () => {
  const wheelCss = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/wheel_styles.css'), 'utf8');
  const mediaJs = fs.readFileSync(path.join(ROOT, 'sidecars/anchor_wheel/shared/media_studio.js'), 'utf8');

  const stageBlock = wheelCss.match(/\.aw-video-stage\[data-aw-fullscreen\],\s*\.aw-video-stage:fullscreen\s*\{([^}]+)\}/);
  assert.ok(stageBlock && /isolation:\s*isolate/.test(stageBlock[1]), 'Fullscreen stage must isolate stacking context');

  const frameBlock = wheelCss.match(/\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-video-frame,\s*\.aw-video-stage:fullscreen\s+\.aw-video-frame\s*\{([^}]+)\}/);
  assert.ok(frameBlock, 'Fullscreen .aw-video-frame rule must exist');
  assert.match(frameBlock[1], /position:\s*relative/, '.aw-video-frame must establish positioned stacking context');
  assert.match(frameBlock[1], /z-index:\s*0\b/, '.aw-video-frame must stay confined at z-index: 0');
  assert.match(frameBlock[1], /isolation:\s*isolate/, '.aw-video-frame must isolate video layer');
  assert.match(frameBlock[1], /transform:\s*translate3d\(0,\s*0,\s*0\)/, '.aw-video-frame must create compositing layer barrier');
  assert.match(frameBlock[1], /contain:\s*paint\s+layout\s+style/, '.aw-video-frame must contain paint/layout/style');

  const videoBlock = wheelCss.match(/\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-video-el,\s*\.aw-video-stage:fullscreen\s+\.aw-video-el\s*\{([^}]+)\}/);
  assert.ok(videoBlock, 'Fullscreen .aw-video-el rule must exist');
  assert.match(videoBlock[1], /z-index:\s*0\b/, '.aw-video-el must stay at z-index: 0');
  assert.match(videoBlock[1], /background:\s*transparent/, '.aw-video-el must not paint opaque letterbox quad over fullscreen side controls');

  for (const [label, re] of [
    ['topbar', /\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-video-fs-topbar,\s*\.aw-video-stage:fullscreen\s+\.aw-video-fs-topbar\s*\{([^}]+)\}/],
    ['toolbar', /\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-fs-toolbar,\s*\.aw-video-stage:fullscreen\s+\.aw-fs-toolbar\s*\{([^}]+)\}/],
    ['draw-palette', /\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-fs-draw-palette,\s*\.aw-video-stage:fullscreen\s+\.aw-fs-draw-palette\s*\{([^}]+)\}/],
    ['annot-panel', /\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-fs-annot-panel,\s*\.aw-video-stage:fullscreen\s+\.aw-fs-annot-panel\s*\{([^}]+)\}/],
    ['inline-note', /\.aw-video-stage\[data-aw-fullscreen\]\s+\.aw-fs-inline-note,\s*\.aw-video-stage:fullscreen\s+\.aw-fs-inline-note\s*\{([^}]+)\}/],
    ['vert-scrub-pop', /\.aw-fs-vert-scrub-pop\s*\{([^}]+)\}/],
  ]) {
    const m = wheelCss.match(re);
    assert.ok(m, `Missing fullscreen overlay rule for ${label}`);
    assert.match(m[1], /isolation:\s*isolate/, `${label} must isolate its stacking layer`);
    assert.match(m[1], /backface-visibility:\s*hidden/, `${label} must keep a stable DComp visual layer`);
  }

  assert.match(mediaJs, /const\s+onWindowBlurResetFs\s*=\s*\(\)\s*=>\s*\{[\s\S]*?if\s*\(fsDrawingAvoid\)\s*setFsDrawingAvoid\(false\);/, 'media_studio must clear stuck fsDrawingAvoid on window blur');
  assert.match(mediaJs, /win\?\.addEventListener\?\.\('blur',\s*onWindowBlurResetFs\)/, 'blur listener must be registered');
  assert.match(mediaJs, /win\?\.removeEventListener\?\.\('blur',\s*onWindowBlurResetFs\)/, 'blur listener must be removed on destroy');
});
