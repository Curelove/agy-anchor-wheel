import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import {
  CUT_SENSITIVITY_THRESHOLDS,
  CutDetectorService,
  parseScdetStderr,
} from '../sidecars/anchor_wheel/backend/cut_detector_service.mjs';
import { CanvasLayoutStore } from '../sidecars/anchor_wheel/backend/canvas_layout_store.mjs';
import {
  BOARD_IMAGE_EXTS,
  ImageBoardService,
  readImageHeaderDimensions,
} from '../sidecars/anchor_wheel/backend/image_board_service.mjs';
import {
  AnnotationStore,
  sanitizeAnnotationsList,
} from '../sidecars/anchor_wheel/backend/annotation_store.mjs';
import { CdpBridge } from '../sidecars/anchor_wheel/backend/cdp_bridge.mjs';
import { canonicalKey } from '../sidecars/anchor_wheel/backend/security.mjs';
import { VideoService, detectMediaBinaries } from '../sidecars/anchor_wheel/backend/video_service.mjs';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeTestPngBuffer(width = 8, height = 6, rgb = [40, 140, 220]) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * rowSize;
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3;
      raw[px] = (rgb[0] + x * 3) & 0xff;
      raw[px + 1] = (rgb[1] + y * 5) & 0xff;
      raw[px + 2] = (rgb[2] + ((x ^ y) * 7)) & 0xff;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function makeSyntheticJpegHeader(width, height, { sofMarker = 0xc0, app1PayloadBytes = 16 } = {}) {
  const soi = Buffer.from([0xff, 0xd8]);
  const app1Len = app1PayloadBytes + 2;
  const app1 = Buffer.alloc(2 + app1Len);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  app1.writeUInt16BE(app1Len, 2);
  const sof = Buffer.alloc(11);
  sof[0] = 0xff;
  sof[1] = sofMarker;
  sof.writeUInt16BE(9, 2); // length
  sof[4] = 8; // precision
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3; // components
  sof[10] = 0;
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, app1, sof, eoi]);
}

function makeSyntheticGifHeader(width, height, version = 'GIF89a') {
  const buf = Buffer.alloc(14);
  buf.write(version, 0, 'ascii');
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeSyntheticBmpHeader(width, height, { dibSize = 40 } = {}) {
  if (dibSize === 12) {
    const buf = Buffer.alloc(26);
    buf.write('BM', 0, 'ascii');
    buf.writeUInt32LE(12, 14);
    buf.writeUInt16LE(width, 18);
    buf.writeUInt16LE(height, 20);
    return buf;
  }
  const buf = Buffer.alloc(54);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(dibSize, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  return buf;
}

function makeSyntheticWebpHeader(variant, width, height) {
  const buf = Buffer.alloc(32);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(24, 4);
  buf.write('WEBP', 8, 'ascii');
  if (variant === 'VP8 ') {
    buf.write('VP8 ', 12, 'ascii');
    buf.writeUInt32LE(12, 16);
    buf[23] = 0x9d;
    buf[24] = 0x01;
    buf[25] = 0x2a;
    buf.writeUInt16LE(width & 0x3fff, 26);
    buf.writeUInt16LE(height & 0x3fff, 28);
  } else if (variant === 'VP8L') {
    buf.write('VP8L', 12, 'ascii');
    buf.writeUInt32LE(8, 16);
    buf[20] = 0x2f;
    const packed = (((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)) >>> 0;
    buf.writeUInt32LE(packed, 21);
  } else if (variant === 'VP8X') {
    buf.write('VP8X', 12, 'ascii');
    buf.writeUInt32LE(10, 16);
    const wm1 = width - 1;
    const hm1 = height - 1;
    buf[24] = wm1 & 0xff;
    buf[25] = (wm1 >>> 8) & 0xff;
    buf[26] = (wm1 >>> 16) & 0xff;
    buf[27] = hm1 & 0xff;
    buf[28] = (hm1 >>> 8) & 0xff;
    buf[29] = (hm1 >>> 16) & 0xff;
  }
  return buf;
}

function readJpegDims(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { width: 0, height: 0 };
  }
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buf.length) break;
    const segLen = buf.readUInt16BE(offset);
    if (segLen < 2 || offset + segLen > buf.length) break;
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      return {
        height: buf.readUInt16BE(offset + 3),
        width: buf.readUInt16BE(offset + 5),
      };
    }
    offset += segLen;
  }
  return { width: 0, height: 0 };
}

test('parseScdetStderr parses scdet output, applies rangeStartSec offset, debounces by highest score, and trims edges', () => {
  assert.deepEqual(CUT_SENSITIVITY_THRESHOLDS, { loose: 18, standard: 12, sensitive: 7 });

  const sampleStderr = [
    '[scdet @ 00000150] lavfi.scd.score: 40.000, lavfi.scd.time: 0.020000', // intro edge -> filtered
    '[scdet @ 00000150] lavfi.scd.score: 18.200, lavfi.scd.time: 1.300000',
    '[scdet @ 00000150] lavfi.scd.score: 35.600, lavfi.scd.time: 1.341667', // within 0.25s, higher score wins
    '[scdet @ 00000150] lavfi.scd.score: 21.100, lavfi.scd.time: 1.420000', // within 0.25s, lower score dropped
    '[scdet @ 00000150] lavfi.scd.score: 26.450, lavfi.scd.time: 2.750000',
    '[scdet @ 00000150] lavfi.scd.score: 50.000, lavfi.scd.time: 3.970000', // outro edge (duration=4.0) -> filtered
  ].join('\n');

  const cuts = parseScdetStderr(sampleStderr, {
    minIntervalSec: 0.25,
    durationSec: 4.0,
    fps: 24,
    rangeStartSec: 0,
  });

  assert.equal(cuts.length, 2);
  assert.equal(cuts[0].index, 0);
  assert.equal(cuts[0].timeSec, 1.342);
  assert.equal(cuts[0].score, 35.6);
  assert.equal(cuts[0].frameNo, Math.round(1.341667 * 24));

  assert.equal(cuts[1].index, 1);
  assert.equal(cuts[1].timeSec, 2.75);
  assert.equal(cuts[1].score, 26.45);
  assert.equal(cuts[1].frameNo, 66);

  const ranged = parseScdetStderr(
    '[scdet @ 00000150] lavfi.scd.score: 30.800, lavfi.scd.time: 0.333333\n',
    { minIntervalSec: 0.25, durationSec: 10, fps: 24, rangeStartSec: 1.0 }
  );
  assert.equal(ranged.length, 1);
  assert.equal(ranged[0].timeSec, 1.333);
  assert.equal(ranged[0].frameNo, 32);
});

test('CutDetectorService real FFmpeg detection, cache hit, range scan, frame strip, composite tile, guards, and security checks', async (t) => {
  const { ffmpegBin, ffprobeBin } = detectMediaBinaries();
  if (!ffmpegBin) {
    t.skip('ffmpeg not available on this host');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-cut-svc-'));
  const dataDir = path.join(tmpRoot, 'data');
  const mediaDir = path.join(tmpRoot, 'media');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });

  const videoService = new VideoService(dataDir, { ffmpegBin, ffprobeBin });
  const detector = new CutDetectorService(dataDir, { videoService, ffmpegBin, ffprobeBin });
  const noFfmpegDetector = new CutDetectorService(dataDir, { ffmpegBin: '', ffprobeBin: '' });

  try {
    const testMp4 = path.join(mediaDir, 'three_shots_24fps.mp4');
    execFileSync(
      ffmpegBin,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=320x180:r=24:d=1.3,drawbox=x=20:y=20:w=100:h=80:color=yellow@1:t=fill',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=320x180:r=24:d=1.4,drawbox=x=180:y=60:w=110:h=90:color=white@1:t=fill',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=320x180:r=24:d=1.3,drawbox=x=60:y=90:w=160:h=60:color=black@1:t=fill',
        '-filter_complex',
        '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
        '-map',
        '[v]',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-y',
        testMp4,
      ],
      { windowsHide: true, timeout: 20000 }
    );

    const first = await detector.detectSceneCuts(testMp4, { sensitivity: 'standard' });
    assert.equal(first.ok, true, first.error);
    assert.equal(first.fromCache, false);
    assert.equal(first.threshold, 12);
    assert.equal(first.fps, 24);
    assert.ok(first.durationSec >= 3.8 && first.durationSec <= 4.2, `unexpected duration ${first.durationSec}`);
    assert.equal(first.cuts.length, 2, `expected 2 cuts, got ${JSON.stringify(first.cuts)}`);
    assert.ok(Math.abs(first.cuts[0].timeSec - 1.333) <= 0.12, `cut 0 near 1.3s: ${first.cuts[0].timeSec}`);
    assert.ok(Math.abs(first.cuts[1].timeSec - 2.75) <= 0.15, `cut 1 near 2.7s: ${first.cuts[1].timeSec}`);
    assert.ok(first.cuts[0].score >= 12);
    assert.ok(first.cuts[1].score >= 12);
    assert.equal(first.cuts[0].frameNo, Math.round(first.cuts[0].timeSec * 24));

    const cached = await detector.detectSceneCuts(testMp4, { sensitivity: 'standard' });
    assert.equal(cached.ok, true);
    assert.equal(cached.fromCache, true);
    assert.deepEqual(cached.cuts, first.cuts);

    const ranged = await detector.detectSceneCuts(testMp4, {
      sensitivity: 'standard',
      rangeStartSec: 1.0,
      rangeEndSec: 3.3,
    });
    assert.equal(ranged.ok, true, ranged.error);
    assert.equal(ranged.rangeStartSec, 1);
    assert.equal(ranged.rangeEndSec, 3.3);
    assert.equal(ranged.cuts.length, 2);
    assert.ok(Math.abs(ranged.cuts[0].timeSec - first.cuts[0].timeSec) <= 0.08);
    assert.ok(Math.abs(ranged.cuts[1].timeSec - first.cuts[1].timeSec) <= 0.08);

    const [concA, concB] = await Promise.all([
      detector.detectSceneCuts(testMp4, { threshold: 10 }),
      detector.detectSceneCuts(testMp4, { threshold: 10 }),
    ]);
    assert.equal(concA.ok, true);
    assert.equal(concB.ok, true);
    assert.deepEqual(concA.cuts, concB.cuts);

    const idleCancel = detector.cancelCutDetection(testMp4);
    assert.deepEqual(idleCancel, { ok: true, cancelled: false });

    let releaseProbe;
    const slowProbeVideoSvc = {
      probeMedia: () =>
        new Promise((resolve) => {
          releaseProbe = () => resolve({ ok: true, probe: { duration: 4.0, fps: 24 } });
        }),
    };
    const cancelDetector = new CutDetectorService(dataDir, {
      videoService: slowProbeVideoSvc,
      ffmpegBin,
      ffprobeBin,
    });
    const pendingCutPromise = cancelDetector.detectSceneCuts(testMp4, { threshold: 11 });
    await new Promise((r) => setImmediate(r));
    const cancelCall = cancelDetector.cancelCutDetection(testMp4);
    assert.deepEqual(cancelCall, { ok: true, cancelled: true });
    releaseProbe();
    const cancelledRes = await pendingCutPromise;
    assert.equal(cancelledRes.ok, false);
    assert.equal(cancelledRes.cancelled, true);
    cancelDetector.dispose();

    const strip1 = await detector.extractCutFrameStrip(testMp4, {
      centerTimeSec: first.cuts[0].timeSec,
      radius: 3,
      thumbWidth: 200,
      saveComposite: false,
    });
    assert.equal(strip1.ok, true, strip1.error);
    assert.equal(strip1.fromCache, false);
    assert.equal(strip1.radius, 3);
    assert.equal(strip1.fps, 24);
    assert.equal(strip1.frames.length, 7);
    assert.deepEqual(
      strip1.frames.map((f) => f.offset),
      [-3, -2, -1, 0, 1, 2, 3]
    );
    assert.equal(strip1.compositePath, '');
    for (const f of strip1.frames) {
      assert.ok(f.dataUrl.startsWith('data:image/jpeg;base64,'));
      assert.ok(f.width > 0 && f.width <= 200);
      assert.ok(f.height > 0);
      const rawBuf = Buffer.from(f.dataUrl.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
      assert.equal(rawBuf[0], 0xff);
      assert.equal(rawBuf[1], 0xd8);
    }

    const introStrip = await detector.extractCutFrameStrip(testMp4, {
      centerTimeSec: 0,
      radius: 3,
      thumbWidth: 180,
      saveComposite: false,
    });
    assert.equal(introStrip.ok, true, introStrip.error);
    assert.equal(introStrip.centerFrameNo, 0);
    assert.deepEqual(
      introStrip.frames.map((f) => f.offset),
      [0, 1, 2, 3]
    );

    const stripCached = await detector.extractCutFrameStrip(testMp4, {
      centerTimeSec: first.cuts[0].timeSec,
      radius: 3,
      thumbWidth: 200,
      saveComposite: false,
    });
    assert.equal(stripCached.ok, true);
    assert.equal(stripCached.fromCache, true);
    assert.equal(stripCached.frames.length, 7);

    const stripComp = await detector.extractCutFrameStrip(testMp4, {
      centerTimeSec: first.cuts[0].timeSec,
      radius: 3,
      thumbWidth: 200,
      saveComposite: true,
    });
    assert.equal(stripComp.ok, true, stripComp.error);
    assert.ok(stripComp.compositePath && fs.existsSync(stripComp.compositePath), 'composite image must exist on disk');
    const compBuf = fs.readFileSync(stripComp.compositePath);
    const compDims = readJpegDims(compBuf);
    assert.equal(compDims.width, stripComp.frames[0].width * stripComp.frames.length);
    assert.equal(compDims.height, stripComp.frames[0].height);

    const cutCacheEntries = fs.readdirSync(path.join(dataDir, 'cut_cache'));
    assert.equal(
      cutCacheEntries.some((n) => n.startsWith('_strip_')),
      false,
      'temporary strip subdir must be cleaned up'
    );

    const longMockVideoSvc = {
      probeMedia: async () => ({ ok: true, probe: { duration: 720, fps: 24 } }),
    };
    const longDetector = new CutDetectorService(dataDir, {
      videoService: longMockVideoSvc,
      ffmpegBin,
      ffprobeBin,
    });
    const longGuardRes = await longDetector.detectSceneCuts(testMp4);
    assert.equal(longGuardRes.ok, false);
    assert.equal(longGuardRes.confirmLongVideo, true);
    assert.equal(longGuardRes.durationSec, 720);
    assert.equal(longGuardRes.fps, 24);
    const longForceRes = await longDetector.detectSceneCuts(testMp4, { force: true, threshold: 13 });
    assert.equal(longForceRes.ok, true, longForceRes.error);
    assert.equal(longForceRes.cuts.length, 2);
    longDetector.dispose();

    const missCut = await noFfmpegDetector.detectSceneCuts(testMp4);
    assert.equal(missCut.ok, false);
    assert.equal(missCut.missingFfmpeg, true);
    const missStrip = await noFfmpegDetector.extractCutFrameStrip(testMp4, { centerTimeSec: 1.0 });
    assert.equal(missStrip.ok, false);
    assert.equal(missStrip.missingFfmpeg, true);

    const uncRes = await detector.detectSceneCuts('\\\\192.168.1.99\\share\\clip.mp4');
    assert.equal(uncRes.ok, false);
    const envFile = path.join(mediaDir, '.env');
    fs.writeFileSync(envFile, 'SECRET=1', 'utf8');
    const sensRes = await detector.detectSceneCuts(envFile);
    assert.equal(sensRes.ok, false);
    const txtFile = path.join(mediaDir, 'readme.txt');
    fs.writeFileSync(txtFile, 'not a video', 'utf8');
    const nonVidRes = await detector.detectSceneCuts(txtFile);
    assert.equal(nonVidRes.ok, false);
  } finally {
    detector.dispose();
    noFfmpegDetector.dispose();
    videoService.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('readImageHeaderDimensions accurately parses PNG, JPEG, GIF, BMP, WebP (VP8/VP8L/VP8X), SVG, and fails safely', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-img-hdr-'));
  try {
    const pPng = path.join(tmpRoot, 'sample.png');
    fs.writeFileSync(pPng, makeTestPngBuffer(1920, 1080));
    assert.deepEqual(readImageHeaderDimensions(pPng), { width: 1920, height: 1080 });

    const pJpgBase = path.join(tmpRoot, 'baseline.jpg');
    fs.writeFileSync(pJpgBase, makeSyntheticJpegHeader(1280, 720, { sofMarker: 0xc0, app1PayloadBytes: 24000 }));
    assert.deepEqual(readImageHeaderDimensions(pJpgBase), { width: 1280, height: 720 });

    const pJpgProg = path.join(tmpRoot, 'progressive.jpg');
    fs.writeFileSync(pJpgProg, makeSyntheticJpegHeader(640, 480, { sofMarker: 0xc2, app1PayloadBytes: 64 }));
    assert.deepEqual(readImageHeaderDimensions(pJpgProg), { width: 640, height: 480 });

    const pGif87 = path.join(tmpRoot, 'old.gif');
    fs.writeFileSync(pGif87, makeSyntheticGifHeader(320, 240, 'GIF87a'));
    assert.deepEqual(readImageHeaderDimensions(pGif87), { width: 320, height: 240 });

    const pGif89 = path.join(tmpRoot, 'anim.gif');
    fs.writeFileSync(pGif89, makeSyntheticGifHeader(512, 384, 'GIF89a'));
    assert.deepEqual(readImageHeaderDimensions(pGif89), { width: 512, height: 384 });

    const pBmpPos = path.join(tmpRoot, 'bottom_up.bmp');
    fs.writeFileSync(pBmpPos, makeSyntheticBmpHeader(800, 600));
    assert.deepEqual(readImageHeaderDimensions(pBmpPos), { width: 800, height: 600 });

    const pBmpNeg = path.join(tmpRoot, 'top_down.bmp');
    fs.writeFileSync(pBmpNeg, makeSyntheticBmpHeader(1024, -768));
    assert.deepEqual(readImageHeaderDimensions(pBmpNeg), { width: 1024, height: 768 });

    const pBmpCore = path.join(tmpRoot, 'core.bmp');
    fs.writeFileSync(pBmpCore, makeSyntheticBmpHeader(256, 128, { dibSize: 12 }));
    assert.deepEqual(readImageHeaderDimensions(pBmpCore), { width: 256, height: 128 });

    const pWebpVp8 = path.join(tmpRoot, 'lossy.webp');
    fs.writeFileSync(pWebpVp8, makeSyntheticWebpHeader('VP8 ', 1440, 900));
    assert.deepEqual(readImageHeaderDimensions(pWebpVp8), { width: 1440, height: 900 });

    const pWebpVp8l = path.join(tmpRoot, 'lossless.webp');
    fs.writeFileSync(pWebpVp8l, makeSyntheticWebpHeader('VP8L', 777, 555));
    assert.deepEqual(readImageHeaderDimensions(pWebpVp8l), { width: 777, height: 555 });

    const pWebpVp8x = path.join(tmpRoot, 'extended.webp');
    fs.writeFileSync(pWebpVp8x, makeSyntheticWebpHeader('VP8X', 4096, 2160));
    assert.deepEqual(readImageHeaderDimensions(pWebpVp8x), { width: 4096, height: 2160 });

    const pSvgAttr = path.join(tmpRoot, 'attrs.svg');
    fs.writeFileSync(
      pSvgAttr,
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" stroke-width="4" width="640px" height="360px"></svg>',
      'utf8'
    );
    assert.deepEqual(readImageHeaderDimensions(pSvgAttr), { width: 640, height: 360 });

    const pSvgVb = path.join(tmpRoot, 'viewbox.svg');
    fs.writeFileSync(
      pSvgVb,
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="-10 -20 1200 800"></svg>',
      'utf8'
    );
    assert.deepEqual(readImageHeaderDimensions(pSvgVb), { width: 1200, height: 800 });

    // Large file > 64KB with PNG header at start still resolves cleanly
    const pBig = path.join(tmpRoot, 'big_padded.png');
    fs.writeFileSync(pBig, Buffer.concat([makeTestPngBuffer(333, 222), Buffer.alloc(120 * 1024, 0xaa)]));
    assert.deepEqual(readImageHeaderDimensions(pBig), { width: 333, height: 222 });

    // Failure cases must return { width: 0, height: 0 } without throwing
    const pCorrupt = path.join(tmpRoot, 'corrupt.png');
    fs.writeFileSync(pCorrupt, Buffer.from('not an image at all', 'utf8'));
    assert.deepEqual(readImageHeaderDimensions(pCorrupt), { width: 0, height: 0 });
    assert.deepEqual(readImageHeaderDimensions(path.join(tmpRoot, 'does_not_exist.png')), { width: 0, height: 0 });
    assert.deepEqual(readImageHeaderDimensions(tmpRoot), { width: 0, height: 0 });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('CanvasLayoutStore handles key isolation, clamping, array/map inputs, 500-item cap, corrupt files, reset, and LRU pruning', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-canvas-store-'));
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  try {
    const store = new CanvasLayoutStore(dataDir);
    const samplePath = path.join(tmpRoot, 'shots');

    // Key isolation across sourceType + fallback for unknown sourceType
    const kDir = store.makeBoardKey(samplePath, 'directory');
    const kImg = store.makeBoardKey(samplePath, 'image');
    const kMd = store.makeBoardKey(samplePath, 'markdown');
    const kFallback = store.makeBoardKey(samplePath, 'unknown_type');
    assert.equal(kDir.fileHash.length, 24);
    assert.notEqual(kDir.fileHash, kImg.fileHash);
    assert.notEqual(kDir.fileHash, kMd.fileHash);
    assert.equal(kDir.fileHash, kFallback.fileHash);
    assert.equal(kDir.filePath, path.join(dataDir, 'canvas_layouts', `${kDir.fileHash}.json`));

    // Missing layout returns found: false, corrupt: false
    const emptyLoad = store.loadLayout(samplePath, 'directory');
    assert.deepEqual(emptyLoad, { ok: true, found: false, layout: null, corrupt: false });

    // Save with array input + extreme values -> verify rounding, clamping, canonicalKey normalization
    const imgA = path.join(samplePath, 'Shot_A.PNG');
    const imgB = path.join(samplePath, 'Shot_B.png');
    const saveArr = store.saveLayout(samplePath, 'directory', {
      viewport: { panX: 12.346, panY: -0.001, zoom: 99 },
      items: [
        { path: imgA, x: 10.126, y: -20.554, w: 5, h: 99999, z: -3.7, locked: 1 },
        { key: imgB, path: imgB, x: 400, y: 120.4, w: 320.555, h: 180.123, z: 4.6, locked: false },
      ],
    });
    assert.equal(saveArr.ok, true);
    assert.equal(saveArr.itemCount, 2);
    assert.ok(saveArr.byteSize > 20);
    assert.ok(saveArr.updatedAt > 0);

    const loaded = store.loadLayout(samplePath, 'directory');
    assert.equal(loaded.ok, true);
    assert.equal(loaded.found, true);
    assert.equal(loaded.corrupt, false);
    assert.equal(loaded.layout.version, 1);
    assert.equal(loaded.layout.sourceType, 'directory');
    assert.deepEqual(loaded.layout.viewport, { panX: 12.35, panY: 0, zoom: 12 });
    assert.deepEqual(loaded.layout.items[canonicalKey(imgA)], {
      path: imgA,
      x: 10.13,
      y: -20.55,
      w: 24,
      h: 8192,
      z: 0,
      locked: true,
    });
    assert.deepEqual(loaded.layout.items[canonicalKey(imgB)], {
      path: imgB,
      x: 400,
      y: 120.4,
      w: 320.56,
      h: 180.12,
      z: 5,
      locked: false,
    });

    // Save with plain object map + >500 entries + low zoom clamp + invalid viewport fallback
    const hugeMap = {};
    for (let i = 0; i < 550; i++) {
      const p = path.join(samplePath, `frame_${i}.png`);
      hugeMap[p] = { path: p, x: i, y: i * 2, w: 200, h: 150, z: i, locked: false };
    }
    const saveCap = store.saveLayout(samplePath, 'image', {
      viewport: { panX: Number.NaN, panY: null, zoom: 0.001 },
      items: hugeMap,
    });
    assert.equal(saveCap.ok, true);
    assert.equal(saveCap.itemCount, 500);
    const loadedCap = store.loadLayout(samplePath, 'image');
    assert.equal(loadedCap.found, true);
    assert.deepEqual(loadedCap.layout.viewport, { panX: 0, panY: 0, zoom: 0.05 });
    assert.equal(Object.keys(loadedCap.layout.items).length, 500);

    // Corrupt JSON and invalid schema never throw and return corrupt: true
    fs.writeFileSync(kDir.filePath, '{corrupt json', 'utf8');
    assert.deepEqual(store.loadLayout(samplePath, 'directory'), {
      ok: true,
      found: false,
      layout: null,
      corrupt: true,
    });

    fs.writeFileSync(kDir.filePath, JSON.stringify({ version: 2, items: {} }), 'utf8');
    assert.deepEqual(store.loadLayout(samplePath, 'directory'), {
      ok: true,
      found: false,
      layout: null,
      corrupt: true,
    });

    fs.writeFileSync(kDir.filePath, JSON.stringify({ version: 1, items: null }), 'utf8');
    assert.deepEqual(store.loadLayout(samplePath, 'directory'), {
      ok: true,
      found: false,
      layout: null,
      corrupt: true,
    });

    // Reset layout removes file and reports existed accurately
    const r1 = store.resetLayout(samplePath, 'directory');
    assert.deepEqual(r1, { ok: true, existed: true });
    const r2 = store.resetLayout(samplePath, 'directory');
    assert.deepEqual(r2, { ok: true, existed: false });
    assert.deepEqual(store.loadLayout(samplePath, 'directory'), {
      ok: true,
      found: false,
      layout: null,
      corrupt: false,
    });

    // LRU pruning enforces <= 200 layout files
    const layoutsDir = path.join(dataDir, 'canvas_layouts');
    for (let i = 0; i < 205; i++) {
      const dummyPath = path.join(layoutsDir, `old_${String(i).padStart(3, '0')}.json`);
      fs.writeFileSync(dummyPath, '{}', 'utf8');
      const t = new Date(Date.now() - (300 - i) * 1000);
      fs.utimesSync(dummyPath, t, t);
    }
    const triggerSave = store.saveLayout(path.join(tmpRoot, 'newest_dir'), 'directory', {
      viewport: { panX: 0, panY: 0, zoom: 1 },
      items: {},
    });
    assert.equal(triggerSave.ok, true);
    const remainingFiles = fs.readdirSync(layoutsDir).filter((n) => !n.endsWith('.tmp'));
    assert.ok(remainingFiles.length <= 200, `expected <=200 files after LRU prune, got ${remainingFiles.length}`);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('ImageBoardService resolves single image, siblings, directory, and Markdown boards, persists layouts, generates thumbs, and saves captures', async () => {
  const { ffmpegBin, ffprobeBin } = detectMediaBinaries();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-board-svc-'));
  const dataDir = path.join(tmpRoot, 'data');
  const shotsDir = path.join(tmpRoot, 'shots');
  const cnSpaceDir = path.join(tmpRoot, '分镜 图');
  const subDir = path.join(shotsDir, 'nested_sub');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(cnSpaceDir, { recursive: true });
  fs.mkdirSync(subDir, { recursive: true });

  const videoService = new VideoService(dataDir, { ffmpegBin, ffprobeBin, mediaToken: 'tok_board_123' });
  const svc = new ImageBoardService(dataDir, { videoService, ffmpegBin });
  const noFfmpegSvc = new ImageBoardService(dataDir, { videoService, ffmpegBin: '' });

  try {
    assert.equal(BOARD_IMAGE_EXTS.has('.png'), true);
    assert.equal(BOARD_IMAGE_EXTS.has('.webp'), true);
    assert.equal(BOARD_IMAGE_EXTS.has('.svg'), true);

    const pngSmall1 = makeTestPngBuffer(64, 36, [20, 80, 200]);
    const pngSmall2 = makeTestPngBuffer(96, 54, [200, 60, 40]);
    const pngSmall10 = makeTestPngBuffer(128, 72, [40, 180, 90]);
    const pngCnSpace = makeTestPngBuffer(80, 45, [150, 100, 220]);

    const pShot1 = path.join(shotsDir, 'shot_1.png');
    const pShot2 = path.join(shotsDir, 'shot_2.png');
    const pShot10 = path.join(shotsDir, 'shot_10.png');
    const pHidden = path.join(shotsDir, '.hidden.png');
    const pTxt = path.join(shotsDir, 'notes.txt');
    const pCnSpace = path.join(cnSpaceDir, '镜头 03.png');
    const pSvg = path.join(shotsDir, 'vector_guide.svg');

    fs.writeFileSync(pShot1, pngSmall1);
    fs.writeFileSync(pShot2, pngSmall2);
    fs.writeFileSync(pShot10, pngSmall10);
    fs.writeFileSync(pHidden, pngSmall1);
    fs.writeFileSync(pTxt, 'plain text');
    fs.writeFileSync(pCnSpace, pngCnSpace);
    fs.writeFileSync(pSvg, '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"></svg>', 'utf8');
    fs.writeFileSync(path.join(subDir, 'ignored_nested.png'), pngSmall1);

    // 1. Directory mode: natural sort, naturalWidth/Height, key, parentDir, focusPath, siblingCount, layout
    const dirBoard = svc.resolveBoard(shotsDir, { mediaBaseUrl: 'http://127.0.0.1:4321' });
    assert.equal(dirBoard.ok, true, dirBoard.error);
    assert.equal(dirBoard.sourceType, 'directory');
    assert.equal(dirBoard.sourcePath, fs.realpathSync(shotsDir));
    assert.equal(dirBoard.parentDir, fs.realpathSync(shotsDir));
    assert.equal(dirBoard.focusPath, '');
    assert.equal(dirBoard.title, 'shots');
    assert.equal(dirBoard.initialIndex, 0);
    assert.equal(dirBoard.siblingCount, 4);
    assert.equal(dirBoard.totalImages, 4);
    assert.equal(dirBoard.layout, null);
    assert.equal(dirBoard.layoutCorrupt, false);
    assert.deepEqual(
      dirBoard.items.map((it) => it.name),
      ['shot_1.png', 'shot_2.png', 'shot_10.png', 'vector_guide.svg']
    );
    assert.deepEqual(
      dirBoard.items.map((it) => [it.naturalWidth, it.naturalHeight]),
      [
        [64, 36],
        [96, 54],
        [128, 72],
        [320, 180],
      ]
    );
    assert.equal(dirBoard.items[0].key, canonicalKey(dirBoard.items[0].path));
    assert.ok(dirBoard.items[0].relRawUrl.startsWith('/api/file/raw?token=tok_board_123&path='));
    assert.ok(dirBoard.items[0].rawUrl.startsWith('http://127.0.0.1:4321/api/file/raw?'));

    const truncatedDirBoard = svc.resolveBoard(shotsDir, { maxImages: 2 });
    assert.equal(truncatedDirBoard.ok, true);
    assert.equal(truncatedDirBoard.truncated, true);
    assert.equal(truncatedDirBoard.totalImages, 4);
    assert.equal(truncatedDirBoard.items.length, 2);
    assert.equal(truncatedDirBoard.siblingCount, 2);

    // 2. Single image mode (includeSiblings: false default): returns ONLY single image + siblingCount
    const singleImgBoard = svc.resolveBoard(pShot2);
    assert.equal(singleImgBoard.ok, true, singleImgBoard.error);
    assert.equal(singleImgBoard.sourceType, 'image');
    assert.equal(singleImgBoard.sourcePath, fs.realpathSync(pShot2));
    assert.equal(singleImgBoard.parentDir, fs.realpathSync(shotsDir));
    assert.equal(singleImgBoard.focusPath, fs.realpathSync(pShot2));
    assert.equal(singleImgBoard.title, 'shot_2.png');
    assert.equal(singleImgBoard.initialIndex, 0);
    assert.equal(singleImgBoard.items.length, 1);
    assert.equal(singleImgBoard.items[0].name, 'shot_2.png');
    assert.equal(singleImgBoard.items[0].naturalWidth, 96);
    assert.equal(singleImgBoard.items[0].naturalHeight, 54);
    assert.equal(singleImgBoard.siblingCount, 4);
    assert.equal(singleImgBoard.totalImages, 1);

    // Save separate layouts for single image vs directory and confirm isolation
    const saveImgLayout = svc.saveLayout(pShot2, {
      sourceType: 'image',
      viewport: { panX: 50, panY: 60, zoom: 1.5 },
      items: { [pShot2]: { path: pShot2, x: 10, y: 20, w: 300, h: 200, z: 1, locked: false } },
    });
    assert.equal(saveImgLayout.ok, true);

    const saveDirLayout = svc.saveLayout(shotsDir, {
      sourceType: 'directory',
      viewport: { panX: -120, panY: 80, zoom: 0.75 },
      items: [
        { path: pShot1, x: 0, y: 0, w: 260, h: 160, z: 1, locked: false },
        { path: pShot2, x: 300, y: 0, w: 260, h: 160, z: 2, locked: true },
      ],
    });
    assert.equal(saveDirLayout.ok, true);

    const singleWithLayout = svc.resolveBoard(pShot2, { includeSiblings: false });
    assert.equal(singleWithLayout.sourceType, 'image');
    assert.deepEqual(singleWithLayout.layout?.viewport, { panX: 50, panY: 60, zoom: 1.5 });

    // 3. Single image mode with includeSiblings: true -> directory board focused on pShot2 + loads directory layout!
    const siblingBoard = svc.resolveBoard(pShot2, { includeSiblings: true });
    assert.equal(siblingBoard.ok, true, siblingBoard.error);
    assert.equal(siblingBoard.sourceType, 'directory');
    assert.equal(siblingBoard.sourcePath, fs.realpathSync(shotsDir));
    assert.equal(siblingBoard.parentDir, fs.realpathSync(shotsDir));
    assert.equal(siblingBoard.focusPath, fs.realpathSync(pShot2));
    assert.equal(siblingBoard.title, 'shots');
    assert.equal(siblingBoard.initialIndex, 1);
    assert.equal(siblingBoard.items[siblingBoard.initialIndex].name, 'shot_2.png');
    assert.equal(siblingBoard.siblingCount, 4);
    assert.deepEqual(siblingBoard.layout?.viewport, { panX: -120, panY: 80, zoom: 0.75 });

    // Reset layout via service
    const resetDir = svc.resetLayout(shotsDir, { sourceType: 'directory' });
    assert.deepEqual(resetDir, { ok: true, existed: true });
    const afterReset = svc.resolveBoard(shotsDir);
    assert.equal(afterReset.layout, null);
    assert.equal(afterReset.layoutCorrupt, false);

    // Corrupt layout surfaces layoutCorrupt: true cleanly
    const dirKey = svc.layoutStore.makeBoardKey(fs.realpathSync(shotsDir), 'directory');
    fs.writeFileSync(dirKey.filePath, '<<<BROKEN>>>', 'utf8');
    const corruptBoard = svc.resolveBoard(shotsDir);
    assert.equal(corruptBoard.ok, true);
    assert.equal(corruptBoard.layout, null);
    assert.equal(corruptBoard.layoutCorrupt, true);

    // 4. Markdown mode: document order, section titles, remote/missing stats, dedup, spaces+Chinese, fenced ignore
    const mdPath = path.join(tmpRoot, 'storyboard.md');
    const mdContent = [
      '# 动画分镜图集',
      '',
      '## 第一幕 教室开场',
      '先看远景：![开场远景](./shots/shot_10.png)',
      '参考网图：![网络参考图](https://cdn.example.com/moodboard.png)',
      '缺失的图：![待补帧](./shots/missing_frame.png)',
      '普通文档链接：[脚本说明](./shots/notes.txt) 与 [官网](https://example.com)',
      '',
      '```markdown',
      '![代码块内假图](./shots/shot_2.png)',
      '![代码块内网图](https://example.com/ignored.png)',
      '```',
      '',
      '## 第二幕 走廊切换',
      '带空格中文路径：![走廊特写](分镜 图/镜头 03.png "走廊镜")',
      '重复引用 shot_10（应去重保留首次出现）：![重复](./shots/shot_10.png)',
      '行内代码引用：`shots/shot_1.png`',
      '另一个本地切入：![中景过渡](./shots/shot_2.png)',
    ].join('\n');
    fs.writeFileSync(mdPath, mdContent, 'utf8');

    const mdBoard = svc.resolveBoard(mdPath);
    assert.equal(mdBoard.ok, true, mdBoard.error);
    assert.equal(mdBoard.sourceType, 'markdown');
    assert.equal(mdBoard.sourcePath, fs.realpathSync(mdPath));
    assert.equal(mdBoard.parentDir, fs.realpathSync(tmpRoot));
    assert.equal(mdBoard.focusPath, '');
    assert.equal(mdBoard.title, 'storyboard.md');
    assert.equal(mdBoard.initialIndex, 0);
    assert.equal(mdBoard.siblingCount, 4);
    assert.equal(mdBoard.skippedRemoteCount, 1);
    assert.equal(mdBoard.skippedMissingCount, 1);
    assert.equal(mdBoard.totalImages, 4);
    assert.deepEqual(
      mdBoard.items.map((it) => it.name),
      ['shot_10.png', '镜头 03.png', 'shot_1.png', 'shot_2.png']
    );
    assert.deepEqual(
      mdBoard.items.map((it) => [it.naturalWidth, it.naturalHeight]),
      [
        [128, 72],
        [80, 45],
        [64, 36],
        [96, 54],
      ]
    );
    assert.equal(mdBoard.items[0].sectionTitle, '第一幕 教室开场');
    assert.equal(mdBoard.items[0].label, '开场远景');
    assert.equal(mdBoard.items[0].lineNo, 4);
    assert.equal(mdBoard.items[1].sectionTitle, '第二幕 走廊切换');
    assert.equal(mdBoard.items[1].label, '走廊特写');

    // Regular text files now open as individual file cards; invalid paths still fail.
    const textBoard = svc.resolveBoard(pTxt);
    assert.equal(textBoard.ok, true);
    assert.equal(textBoard.sourceType, 'file');
    assert.equal(textBoard.items.length, 1);
    assert.equal(textBoard.items[0].path, pTxt);
    assert.equal(svc.resolveBoard(path.join(shotsDir,'not-present.txt')).ok, false);

    // 5. getImageThumb: small PNG -> inline_raw; SVG -> raw_fallback; large PNG -> thumb_cached / raw_fallback
    const smallThumb = await svc.getImageThumb(pShot1);
    assert.equal(smallThumb.ok, true);
    assert.equal(smallThumb.mode, 'inline_raw');
    assert.ok(smallThumb.dataUrl.startsWith('data:image/png;base64,'));

    const svgThumb = await svc.getImageThumb(pSvg);
    assert.equal(svgThumb.ok, true);
    assert.equal(svgThumb.mode, 'raw_fallback');
    assert.equal(svgThumb.dataUrl, '');

    // >160KB noisy PNG
    const largePngPath = path.join(shotsDir, 'large_noise.png');
    const w = 520;
    const h = 340;
    const raw = Buffer.alloc((1 + w * 3) * h);
    let seed = 1337;
    for (let y = 0; y < h; y++) {
      const rowOff = y * (1 + w * 3);
      raw[rowOff] = 0;
      for (let x = 0; x < w * 3; x++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        raw[rowOff + 1 + x] = (seed >>> 24) & 0xff;
      }
    }
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const largePngBuf = Buffer.concat([
      sig,
      makePngChunk('IHDR', ihdr),
      makePngChunk('IDAT', zlib.deflateSync(raw, { level: 1 })),
      makePngChunk('IEND', Buffer.alloc(0)),
    ]);
    assert.ok(largePngBuf.length > 160 * 1024);
    fs.writeFileSync(largePngPath, largePngBuf);

    const noFfThumb = await noFfmpegSvc.getImageThumb(largePngPath, { width: 420 });
    assert.equal(noFfThumb.ok, true);
    assert.equal(noFfThumb.mode, 'raw_fallback');
    assert.equal(noFfThumb.dataUrl, '');

    // Mode 1 high-res capture fallback without FFmpeg still returns inline raw dataUrl (<=4MB)
    const noFfCaptureThumb = await noFfmpegSvc.getImageThumb(largePngPath, { width: 960 });
    assert.equal(noFfCaptureThumb.ok, true);
    assert.equal(noFfCaptureThumb.mode, 'inline_raw_capture');
    assert.ok(noFfCaptureThumb.dataUrl.startsWith('data:image/png;base64,'));

    if (ffmpegBin) {
      const cachedThumb1 = await svc.getImageThumb(largePngPath, { width: 420 });
      assert.equal(cachedThumb1.ok, true);
      assert.equal(cachedThumb1.mode, 'thumb_cached');
      assert.ok(cachedThumb1.dataUrl.startsWith('data:image/jpeg;base64,'));
      const thumbDims = readJpegDims(Buffer.from(cachedThumb1.dataUrl.replace(/^data:image\/jpeg;base64,/, ''), 'base64'));
      assert.ok(thumbDims.width > 360 && thumbDims.width <= 420, `expected thumb width in (360, 420], got ${thumbDims.width}`);

      // High-res Mode 1 capture request preserves full source width (520px <= 1280px cap) without upscaling or clamping to 480
      const hiResThumb = await svc.getImageThumb(largePngPath, { width: 1280 });
      assert.equal(hiResThumb.ok, true);
      assert.equal(hiResThumb.mode, 'thumb_cached');
      const hiResDims = readJpegDims(Buffer.from(hiResThumb.dataUrl.replace(/^data:image\/jpeg;base64,/, ''), 'base64'));
      assert.equal(hiResDims.width, 520, `expected non-upscaled width 520, got ${hiResDims.width}`);

      const cachedThumb2 = await svc.getImageThumb(largePngPath, { width: 420 });
      assert.equal(cachedThumb2.ok, true);
      assert.equal(cachedThumb2.mode, 'thumb_cached');
      assert.equal(cachedThumb2.dataUrl, cachedThumb1.dataUrl);

      const savedJpgCap = await svc.saveCompositeCapture(shotsDir, {
        imageBase64: cachedThumb1.dataUrl,
        tag: 'jpeg_board',
      });
      assert.equal(savedJpgCap.ok, true, savedJpgCap.error);
      assert.ok(savedJpgCap.fileName.endsWith('.jpg'));
      assert.ok(savedJpgCap.width > 0 && savedJpgCap.height > 0);
      assert.ok(fs.existsSync(savedJpgCap.capturePath));
    }

    // 6. saveCompositeCapture + security rejections
    const b64Png = `data:image/png;base64,${pngSmall1.toString('base64')}`;
    const savedDirCap = await svc.saveCompositeCapture(shotsDir, { imageBase64: b64Png });
    assert.equal(savedDirCap.ok, true, savedDirCap.error);
    assert.equal(savedDirCap.width, 64);
    assert.equal(savedDirCap.height, 36);
    assert.equal(savedDirCap.sizeBytes, pngSmall1.length);
    assert.ok(savedDirCap.fileName.includes('_board_'));
    assert.ok(fs.existsSync(savedDirCap.capturePath));

    const badImgCap = await svc.saveCompositeCapture(shotsDir, {
      imageBase64: `data:image/png;base64,${Buffer.from('not-a-real-png').toString('base64')}`,
    });
    assert.equal(badImgCap.ok, false);

    assert.equal(svc.resolveBoard('\\\\fileserver\\share\\shots').ok, false);
    assert.equal(svc.saveLayout('\\\\fileserver\\share\\shots', { items: {} }).ok, false);
    assert.equal(svc.resetLayout('\\\\fileserver\\share\\shots').ok, false);
    assert.equal((await svc.saveCompositeCapture('\\\\fileserver\\share\\shots', { imageBase64: b64Png })).ok, false);
  } finally {
    svc.dispose();
    noFfmpegSvc.dispose();
    videoService.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('AnnotationStore supports image_board, backward-compatible continuity, image, and video/audio mediaKinds', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-ann-ext-'));
  const dataDir = path.join(tmpRoot, 'data');
  const shotsDir = path.join(tmpRoot, 'shots');
  const boardDir = path.join(tmpRoot, 'board_refs');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });
  fs.mkdirSync(boardDir, { recursive: true });

  try {
    const imgFile = path.join(shotsDir, 'frame_01.png');
    const refImgFile = path.join(shotsDir, 'frame_02.png');
    const vidFile = path.join(shotsDir, 'clip_01.mp4');
    fs.writeFileSync(imgFile, makeTestPngBuffer(32, 32));
    fs.writeFileSync(refImgFile, makeTestPngBuffer(32, 32, [200, 30, 30]));
    fs.writeFileSync(vidFile, Buffer.alloc(4096, 0x33));

    const longPath = `C:\\shots\\${'a'.repeat(600)}.png`;
    const sanitized = sanitizeAnnotationsList([
      {
        id: 'ann_board_1',
        seq: 1,
        color: '#4ea1ff',
        note: '左镜人物领带颜色与右镜不一致',
        status: 'pending',
        anchors: [
          {
            id: 'anc_board_1',
            timeSec: 0,
            imagePath: longPath,
            compareRefPath: refImgFile,
            pane: 'left',
            cutScore: 28.4567,
            shapes: [{ id: 'sh1', type: 'rect', color: '#4ea1ff', x1: 0.2, y1: 0.3, x2: 0.5, y2: 0.6 }],
          },
          {
            id: 'anc_board_2',
            timeSec: 1.333,
            imagePath: imgFile,
            pane: 'invalid_pane',
            cutScore: Number.NaN,
          },
        ],
      },
    ]);

    assert.equal(sanitized[0].anchors[0].imagePath.length, 512);
    assert.equal(sanitized[0].anchors[0].compareRefPath, refImgFile);
    assert.equal(sanitized[0].anchors[0].pane, 'left');
    assert.equal(sanitized[0].anchors[0].cutScore, 28.457);
    assert.equal(sanitized[0].anchors[1].pane, undefined);
    assert.equal(sanitized[0].anchors[1].cutScore, undefined);

    const store = new AnnotationStore(dataDir);

    // New image_board directory-backed record
    const saveBoard = store.saveForFile(boardDir, {
      mediaKind: 'image_board',
      annotations: sanitized,
      nextSeq: 2,
    });
    assert.equal(saveBoard.ok, true);
    assert.equal(saveBoard.fileExists, true);

    // Backward-compatible legacy continuity directory-backed record
    const saveCont = store.saveForFile(shotsDir, {
      mediaKind: 'continuity',
      annotations: sanitized,
      nextSeq: 2,
    });
    assert.equal(saveCont.ok, true);
    assert.equal(saveCont.fileExists, true);

    const saveImg = store.saveForFile(imgFile, {
      mediaKind: 'image',
      annotations: [
        {
          id: 'ann_img_1',
          seq: 1,
          note: '高光过曝',
          anchors: [{ id: 'anc_img_1', timeSec: 0, imagePath: imgFile, pane: 'single' }],
        },
      ],
    });
    assert.equal(saveImg.ok, true);

    const saveVid = store.saveForFile(vidFile, {
      mediaKind: 'video',
      annotations: [
        {
          id: 'ann_vid_1',
          seq: 1,
          note: '切点闪帧',
          anchors: [{ id: 'anc_vid_1', timeSec: 1.333, frameNo: 32, cutScore: 31.2 }],
        },
      ],
    });
    assert.equal(saveVid.ok, true);

    const reloaded = new AnnotationStore(dataDir);

    const loadedBoard = reloaded.loadForFile(boardDir, { mediaKind: 'image_board' });
    assert.equal(loadedBoard.ok, true);
    assert.equal(loadedBoard.matchType, 'exact');
    assert.equal(loadedBoard.fileExists, true);
    assert.equal(loadedBoard.record.mediaKind, 'image_board');

    const loadedCont = reloaded.loadForFile(shotsDir, { mediaKind: 'continuity' });
    assert.equal(loadedCont.ok, true);
    assert.equal(loadedCont.matchType, 'exact');
    assert.equal(loadedCont.fileExists, true);
    assert.equal(loadedCont.record.mediaKind, 'continuity');

    const loadedImg = reloaded.loadForFile(imgFile, { mediaKind: 'image' });
    assert.equal(loadedImg.ok, true);
    assert.equal(loadedImg.record.mediaKind, 'image');
    assert.equal(loadedImg.record.annotations[0].anchors[0].pane, 'single');

    const loadedVid = reloaded.loadForFile(vidFile, { mediaKind: 'video' });
    assert.equal(loadedVid.ok, true);
    assert.equal(loadedVid.record.mediaKind, 'video');
    assert.equal(loadedVid.record.annotations[0].anchors[0].cutScore, 31.2);
    assert.equal(Object.prototype.hasOwnProperty.call(loadedVid.record.annotations[0].anchors[0], 'imagePath'), false);

    // Filter by mediaKind & ensure neither image_board nor continuity directory records are pruned as missing
    const boardList = reloaded.listRecords({ mediaKind: 'image_board' });
    assert.equal(boardList.records.length, 1);
    assert.equal(boardList.records[0].fileExists, true);

    const contList = reloaded.listRecords({ mediaKind: 'continuity' });
    assert.equal(contList.records.length, 1);
    assert.equal(contList.records[0].fileExists, true);

    const pruneRes = reloaded.pruneMissingRecords();
    assert.equal(pruneRes.ok, true);
    assert.equal(pruneRes.removedCount, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('HTTP /api/board/* routes and CdpBridge /board RPCs work end-to-end while keeping /api/media/cuts/* intact', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-board-http-'));
  const dataDir = path.join(tmpRoot, 'data');
  const shotsDir = path.join(tmpRoot, 'shots');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });

  const pImg1 = path.join(shotsDir, 'a_01.png');
  const pImg2 = path.join(shotsDir, 'a_02.png');
  const png1 = makeTestPngBuffer(100, 80, [10, 120, 220]);
  const png2 = makeTestPngBuffer(160, 90, [220, 80, 20]);
  fs.writeFileSync(pImg1, png1);
  fs.writeFileSync(pImg2, png2);

  const srv = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
  });

  const baseUrl = `http://127.0.0.1:${srv.port}`;
  const postJson = async (route, body) => {
    const res = await fetch(`${baseUrl}${route}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidecar-Token': srv.authToken,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json, text };
  };

  try {
    // 1. Old continuity HTTP route removed -> 404
    const oldRoute = await postJson('/api/continuity/sequence', { path: shotsDir });
    assert.equal(oldRoute.status, 404);

    // 2. Cut detector HTTP route intact -> 200
    const cutCancel = await postJson('/api/media/cuts/cancel', { path: path.join(shotsDir, 'none.mp4') });
    assert.equal(cutCancel.status, 200);
    assert.equal(cutCancel.json.ok, true);

    // 3. POST /api/board/resolve (single image -> 1 item + siblingCount=2; includeSiblings=true -> directory board)
    const rSingle = await postJson('/api/board/resolve', { path: pImg2, includeSiblings: false });
    assert.equal(rSingle.status, 200);
    assert.equal(rSingle.json.ok, true);
    assert.equal(rSingle.json.sourceType, 'image');
    assert.equal(rSingle.json.items.length, 1);
    assert.equal(rSingle.json.siblingCount, 2);
    assert.equal(rSingle.json.items[0].naturalWidth, 160);
    assert.equal(rSingle.json.items[0].naturalHeight, 90);

    const rSibs = await postJson('/api/board/resolve', { path: pImg2, includeSiblings: true });
    assert.equal(rSibs.status, 200);
    assert.equal(rSibs.json.ok, true);
    assert.equal(rSibs.json.sourceType, 'directory');
    assert.equal(rSibs.json.items.length, 2);
    assert.equal(rSibs.json.initialIndex, 1);

    // 4. POST /api/board/layout/save -> reload via /api/board/resolve -> POST /api/board/layout/reset
    const rSave = await postJson('/api/board/layout/save', {
      sourcePath: shotsDir,
      sourceType: 'directory',
      viewport: { panX: 30, panY: -15, zoom: 1.25 },
      items: [{ path: pImg1, x: 40, y: 50, w: 240, h: 192, z: 2, locked: true }],
    });
    assert.equal(rSave.status, 200);
    assert.equal(rSave.json.ok, true);
    assert.equal(rSave.json.itemCount, 1);

    const rResolved = await postJson('/api/board/resolve', { path: shotsDir });
    assert.equal(rResolved.status, 200);
    assert.deepEqual(rResolved.json.layout?.viewport, { panX: 30, panY: -15, zoom: 1.25 });

    const rReset = await postJson('/api/board/layout/reset', { sourcePath: shotsDir, sourceType: 'directory' });
    assert.equal(rReset.status, 200);
    assert.deepEqual(rReset.json, { ok: true, existed: true });

    // 5. POST /api/board/thumb
    const rThumb = await postJson('/api/board/thumb', { path: pImg1, width: 320 });
    assert.equal(rThumb.status, 200);
    assert.equal(rThumb.json.ok, true);
    assert.equal(rThumb.json.mode, 'inline_raw');

    // 6. POST /api/board/save-capture
    const rCap = await postJson('/api/board/save-capture', {
      sourcePath: shotsDir,
      imageBase64: `data:image/png;base64,${png1.toString('base64')}`,
      tag: 'http_board',
    });
    assert.equal(rCap.status, 200);
    assert.equal(rCap.json.ok, true);
    assert.equal(rCap.json.width, 100);
    assert.equal(rCap.json.height, 80);
    assert.ok(fs.existsSync(rCap.json.capturePath));

    // 7. CdpBridge RPC actions for image board & cuts
    const cdp = new CdpBridge({
      stateStore: srv.stateStore,
      annotationStore: srv.annotationStore,
      backlinkIndex: srv.backlinkIndex,
      videoService: srv.videoService,
      cutDetectorService: srv.cutDetectorService,
      imageBoardService: srv.imageBoardService,
      getMediaBaseUrl: () => baseUrl,
    });

    const rpcOld = await cdp._handleRpc({ action: 'getContinuitySequence', path: shotsDir });
    assert.equal(rpcOld.ok, false);

    const rpcBoard = await cdp._handleRpc({ action: 'getImageBoard', path: pImg1, includeSiblings: true });
    assert.equal(rpcBoard.ok, true);
    assert.equal(rpcBoard.sourceType, 'directory');
    assert.equal(rpcBoard.items.length, 2);
    assert.ok(rpcBoard.items[0].rawUrl.startsWith(`${baseUrl}/api/file/raw?`));

    const rpcSaveLayout = await cdp._handleRpc({
      action: 'saveImageBoardLayout',
      sourcePath: shotsDir,
      sourceType: 'directory',
      viewport: { panX: 11, panY: 22, zoom: 2 },
      items: { [pImg2]: { path: pImg2, x: 5, y: 6, w: 160, h: 90, z: 3, locked: false } },
    });
    assert.equal(rpcSaveLayout.ok, true);
    assert.equal(rpcSaveLayout.itemCount, 1);

    const rpcResetLayout = await cdp._handleRpc({
      action: 'resetImageBoardLayout',
      sourcePath: shotsDir,
      sourceType: 'directory',
    });
    assert.deepEqual(rpcResetLayout, { ok: true, existed: true });

    const rpcThumb = await cdp._handleRpc({ action: 'getImageBoardThumb', path: pImg2, width: 320 });
    assert.equal(rpcThumb.ok, true);
    assert.equal(rpcThumb.mode, 'inline_raw');

    const rpcCap = await cdp._handleRpc({
      action: 'saveImageBoardCapture',
      sourcePath: shotsDir,
      imageBase64: `data:image/png;base64,${png2.toString('base64')}`,
      tag: 'rpc_board',
    });
    assert.equal(rpcCap.ok, true);
    assert.equal(rpcCap.width, 160);
    assert.equal(rpcCap.height, 90);

    const rpcCutCancel = await cdp._handleRpc({ action: 'cancelVideoCuts', path: path.join(shotsDir, 'none.mp4') });
    assert.equal(rpcCutCancel.ok, true);

    // 8. New capabilities: /api/board/resolve-item, /api/board/import-drop, extraItems/removedKeys/prefs persistence, and WebGL2-safe CORS on /api/file/raw
    const extraDir = path.join(tmpRoot, 'external_refs');
    fs.mkdirSync(extraDir, { recursive: true });
    const pExt = path.join(extraDir, 'ext_ref.png');
    fs.writeFileSync(pExt, makeTestPngBuffer(240, 135));

    // Quoted path & file:/// URI resolution
    const rItemQuoted = await postJson('/api/board/resolve-item', { input: `"${pExt}"` });
    assert.equal(rItemQuoted.status, 200);
    assert.equal(rItemQuoted.json.ok, true);
    assert.equal(rItemQuoted.json.kind, 'image');
    assert.equal(rItemQuoted.json.items.length, 1);
    assert.equal(rItemQuoted.json.items[0].naturalWidth, 240);
    assert.equal(rItemQuoted.json.items[0].isExternal, true);

    const rItemFolder = await postJson('/api/board/resolve-item', { input: extraDir });
    assert.equal(rItemFolder.status, 200);
    assert.equal(rItemFolder.json.ok, true);
    assert.equal(rItemFolder.json.kind, 'directory');
    assert.equal(rItemFolder.json.items.length, 1);

    const rItemBad = await postJson('/api/board/resolve-item', { input: '\\\\192.168.1.9\\share\\bad.png' });
    assert.equal(rItemBad.json.ok, false);

    // Import dropped binary image + SHA-1 dedup
    const dropB64 = `data:image/png;base64,${makeTestPngBuffer(180, 120).toString('base64')}`;
    const rDrop1 = await postJson('/api/board/import-drop', { dataBase64: dropB64, fileName: 'clip_shot.png' });
    assert.equal(rDrop1.status, 200);
    assert.equal(rDrop1.json.ok, true);
    assert.equal(rDrop1.json.item.naturalWidth, 180);
    assert.equal(rDrop1.json.item.naturalHeight, 120);
    assert.equal(rDrop1.json.item.isImportedDrop, true);
    const rDrop2 = await postJson('/api/board/import-drop', { dataBase64: dropB64, fileName: 'clip_shot.png' });
    assert.equal(rDrop2.json.ok, true);
    assert.equal(rDrop2.json.item.path, rDrop1.json.item.path);

    const rDropBad = await postJson('/api/board/import-drop', { dataBase64: 'data:image/png;base64,bm90YXBuZw==', fileName: 'fake.png' });
    assert.equal(rDropBad.json.ok, false);

    // Save extraItems + removedKeys + prefs.bgStyle -> reload merges extras & hides removed keys
    const rSaveRich = await postJson('/api/board/layout/save', {
      sourcePath: shotsDir,
      sourceType: 'directory',
      viewport: { panX: 5, panY: 10, zoom: 1.5 },
      items: { [pExt]: { path: pExt, x: 500, y: 200, w: 240, h: 135, z: 9, locked: false } },
      extraItems: [{ path: pExt, label: 'ext_ref.png', addedAt: Date.now() }],
      removedKeys: [pImg2],
      prefs: { bgStyle: 'grid' },
    });
    assert.equal(rSaveRich.json.ok, true);
    const rAfterRich = await postJson('/api/board/resolve', { path: shotsDir });
    assert.equal(rAfterRich.json.ok, true);
    assert.equal(rAfterRich.json.layout?.prefs?.bgStyle, 'grid');
    assert.ok(rAfterRich.json.items.some((it) => it.path === pExt && it.isExternal === true));
    assert.equal(rAfterRich.json.items.some((it) => it.path === pImg2), false);

    // RPC parity for resolveImageBoardItem & importImageBoardDrop
    const rpcResolveItem = await cdp._handleRpc({ action: 'resolveImageBoardItem', input: pExt });
    assert.equal(rpcResolveItem.ok, true);
    assert.ok(rpcResolveItem.items[0].rawUrl.startsWith(`${baseUrl}/api/file/raw?`));
    const rpcDrop = await cdp._handleRpc({ action: 'importImageBoardDrop', dataBase64: dropB64, fileName: 'rpc_drop.png' });
    assert.equal(rpcDrop.ok, true);
    assert.ok(rpcDrop.item.rawUrl.startsWith(`${baseUrl}/api/file/raw?`));

    // Token-authenticated authorized-origin CORS on /api/file/raw for WebGL2 mipmaps (untrusted internet origin still 403)
    const rawImgRes = await fetch(rpcResolveItem.items[0].rawUrl, {
      headers: { Origin: 'vscode-file://vscode-app' },
    });
    assert.equal(rawImgRes.status, 200);
    assert.equal(rawImgRes.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    assert.equal(rawImgRes.headers.get('cross-origin-resource-policy'), 'cross-origin');

    const evilRawRes = await fetch(rpcResolveItem.items[0].rawUrl, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evilRawRes.status, 403);
  } finally {
    await srv.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
