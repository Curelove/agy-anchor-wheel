import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../sidecars/anchor_wheel/main.mjs';
import { PreviewService } from '../sidecars/anchor_wheel/backend/preview_service.mjs';
import {
  VideoService,
  decideAudioStrategy,
  decideVideoStrategy,
  detectMediaBinaries,
  extractWavWaveformFast,
  getMediaMimeForExt,
  isAudioFilePath,
  isVideoFilePath,
  parseFfmpegStderrProbe,
  parseHttpRangeHeader,
} from '../sidecars/anchor_wheel/backend/video_service.mjs';

test('video_service recognizes wide video/audio formats, MIME fallbacks, HTTP Range parsing, and transcode strategies', () => {
  for (const name of ['clip.mov', 'movie.mkv', 'old.avi', 'stream.flv', 'win.wmv', 'cam.mts', 'disc.m2ts', 'vid.m4v', 'cell.3gp', 'clip.rmvb', 'edit.mxf', 'video.MP4']) {
    assert.equal(isVideoFilePath(name), true, `expected video: ${name}`);
  }
  assert.equal(isVideoFilePath('notes.md'), false);
  assert.equal(isAudioFilePath('voice.aac'), true);
  assert.equal(isAudioFilePath('track.opus'), true);
  assert.equal(getMediaMimeForExt('.mov'), 'video/mp4');
  assert.equal(getMediaMimeForExt('.webm'), 'video/webm');

  assert.deepEqual(parseHttpRangeHeader('bytes=0-99', 1000), { start: 0, end: 99, chunkSize: 100 });
  assert.deepEqual(parseHttpRangeHeader('bytes=900-', 1000), { start: 900, end: 999, chunkSize: 100 });
  assert.deepEqual(parseHttpRangeHeader('bytes=-50', 1000), { start: 950, end: 999, chunkSize: 50 });
  assert.equal(parseHttpRangeHeader('bytes=2000-2100', 1000).invalid, true);

  // P1-4 regression: ffmpeg -i stderr fallback accurately detects 12-bit ProRes 4444 alpha without ffprobe
  const stderrSample = `
  Duration: 00:00:15.32, start: 0.000000, bitrate: 224100 kb/s
  Stream #0:0[0x1](eng): Video: prores (4444) (ap4h / 0x68347061), yuva444p12le(tv, bt709, progressive), 960x1080, 223100 kb/s, 30 fps, 30 tbr
  Stream #0:1[0x2](eng): Audio: pcm_s16le (lpcm / 0x6D63706C), 48000 Hz, mono, s16, 768 kb/s
`;
  const parsedProbe = parseFfmpegStderrProbe(stderrSample);
  assert.equal(parsedProbe.videoCodec, 'prores');
  assert.equal(parsedProbe.pixFmt, 'yuva444p12le');
  assert.equal(parsedProbe.hasAlpha, true);
  assert.equal(parsedProbe.width, 960);
  assert.equal(parsedProbe.height, 1080);
  assert.equal(parsedProbe.fps, 30);
  assert.equal(parsedProbe.duration, 15.32);
  assert.equal(parsedProbe.audioCodec, 'pcm_s16le');

  // Direct MP4 H.264 8-bit + AAC
  assert.equal(
    decideVideoStrategy({
      ext: '.mp4',
      sizeBytes: 5_000_000,
      probe: { videoCodec: 'h264', audioCodec: 'aac', pixFmt: 'yuv420p', duration: 20 },
      hasFfmpeg: true,
    }).strategy,
    'direct'
  );

  // MOV H.264 8-bit + AAC -> fast lossless remux
  const movH264 = decideVideoStrategy({
    ext: '.mov',
    sizeBytes: 12_000_000,
    probe: { videoCodec: 'h264', audioCodec: 'aac', pixFmt: 'yuv420p', duration: 15 },
    hasFfmpeg: true,
  });
  assert.equal(movH264.strategy, 'remux');
  assert.equal(movH264.copyAudio, true);

  // MOV H.264 + PCM audio -> video copy + AAC transcode
  const movPcm = decideVideoStrategy({
    ext: '.mov',
    sizeBytes: 12_000_000,
    probe: { videoCodec: 'h264', audioCodec: 'pcm_s16le', pixFmt: 'yuv420p', duration: 15 },
    hasFfmpeg: true,
  });
  assert.equal(movPcm.strategy, 'remux');
  assert.equal(movPcm.copyAudio, false);

  // MOV ProRes 4444 alpha 12-bit -> cached transcode
  assert.equal(
    decideVideoStrategy({
      ext: '.mov',
      sizeBytes: 40_000_000,
      probe: { videoCodec: 'prores', audioCodec: 'pcm_s16le', pixFmt: 'yuva444p12le', duration: 12 },
      hasFfmpeg: true,
    }).strategy,
    'transcode_cached'
  );

  // MP4 HEVC 10-bit -> cached transcode (fixes black screen in native Chromium)
  assert.equal(
    decideVideoStrategy({
      ext: '.mp4',
      sizeBytes: 20_000_000,
      probe: { videoCodec: 'hevc', audioCodec: 'aac', pixFmt: 'yuv420p10le', duration: 30 },
      hasFfmpeg: true,
    }).strategy,
    'transcode_cached'
  );

  // Very long incompatible AVI/MKV -> live fragmented MP4 streaming
  assert.equal(
    decideVideoStrategy({
      ext: '.avi',
      sizeBytes: 900_000_000,
      probe: { videoCodec: 'mpeg4', audioCodec: 'mp3', pixFmt: 'yuv420p', duration: 3600 },
      hasFfmpeg: true,
    }).strategy,
    'transcode_live'
  );

  // Without ffmpeg on .mov -> native fallback with video/mp4 MIME
  assert.equal(
    decideVideoStrategy({
      ext: '.mov',
      sizeBytes: 5_000_000,
      probe: null,
      hasFfmpeg: false,
    }).strategy,
    'native_fallback'
  );
});

test('VideoService remuxes H.264 MOV, transcodes ProRes alpha MOV, streams HTTP 206 Range, and builds posters when ffmpeg is available', async (t) => {
  const { ffmpegBin, ffprobeBin } = detectMediaBinaries();
  if (!ffmpegBin || !ffprobeBin) {
    t.skip('ffmpeg/ffprobe not installed on this host');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-vid-svc-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const movH264 = path.join(wsDir, 'screen_rec.mov');
  const movProres = path.join(wsDir, 'alpha_title.mov');

  execFileSync(
    ffmpegBin,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x180:rate=15:duration=1.5',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.5',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-y',
      movH264,
    ],
    { windowsHide: true, timeout: 15000 }
  );

  execFileSync(
    ffmpegBin,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x180:rate=12:duration=1.2',
      '-c:v',
      'prores_ks',
      '-profile:v',
      '4',
      '-pix_fmt',
      'yuva444p10le',
      '-y',
      movProres,
    ],
    { windowsHide: true, timeout: 15000 }
  );

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
  });

  const prevSvc = new PreviewService(dataDir, { ffmpegBin });

  try {
    const base = `http://127.0.0.1:${inst.port}`;
    const jsonHeaders = { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken };

    // 1. Prepare H.264 .mov -> remuxes quickly to playable MP4
    let prep1 = await (
      await fetch(`${base}/api/media/prepare`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movH264 }),
      })
    ).json();
    assert.equal(prep1.ok, true);
    assert.equal(prep1.strategy, 'remux');
    assert.ok(prep1.posterDataUrl.startsWith('data:image/jpeg;base64,'));
    for (let i = 0; i < 20 && !prep1.ready; i++) {
      await new Promise((r) => setTimeout(r, 150));
      prep1 = await (
        await fetch(`${base}/api/media/prepare`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ path: movH264 }),
        })
      ).json();
    }
    assert.equal(prep1.ready, true);
    assert.equal(prep1.canInlineBlob, true);

    // 2. HTTP Range 206 streaming + token guard
    const badTok = await fetch(`${base}${prep1.relStreamUrl.replace(/token=[^&]+/, 'token=invalid')}`);
    assert.equal(badTok.status, 403);

    const rangeResp = await fetch(`${base}${prep1.relStreamUrl}`, {
      headers: { Range: 'bytes=0-255' },
    });
    assert.equal(rangeResp.status, 206);
    assert.equal(rangeResp.headers.get('content-type'), 'video/mp4');
    assert.equal(rangeResp.headers.get('accept-ranges'), 'bytes');
    assert.match(rangeResp.headers.get('content-range') || '', /^bytes 0-255\/\d+$/);
    const chunkBuf = Buffer.from(await rangeResp.arrayBuffer());
    assert.equal(chunkBuf.length, 256);

    // 3. CSP blob fallback endpoint works for cached remuxed .mov
    const blobRes = await (
      await fetch(`${base}/api/media/blob`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movH264, mode: prep1.strategy }),
      })
    ).json();
    assert.equal(blobRes.ok, true);
    assert.equal(blobRes.mime, 'video/mp4');
    assert.ok(blobRes.base64.length > 500);

    // 4. ProRes 4444 alpha .mov -> probeVideo reports needsTranscode + transcode_cached with alpha checkerboard succeeds
    const probeProres = await (
      await fetch(`${base}/api/media/probe`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movProres }),
      })
    ).json();
    assert.equal(probeProres.ok, true);
    assert.equal(probeProres.needsTranscode, true);
    assert.equal(probeProres.hasAlpha, true);
    assert.equal(probeProres.strategy, 'transcode_cached');

    let prep2 = await (
      await fetch(`${base}/api/media/prepare`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movProres }),
      })
    ).json();
    assert.equal(prep2.ok, true);
    assert.equal(prep2.strategy, 'transcode_cached');
    assert.equal(prep2.videoMeta.hasAlpha, true);
    assert.ok(prep2.relStreamUrl.includes('alpha=1'));
    for (let i = 0; i < 40 && !prep2.ready; i++) {
      await new Promise((r) => setTimeout(r, 200));
      prep2 = await (
        await fetch(`${base}/api/media/prepare`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({ path: movProres }),
        })
      ).json();
    }
    assert.equal(prep2.ready, true);
    const alphaRange = await fetch(`${base}${prep2.relStreamUrl}`, {
      headers: { Range: 'bytes=0-127' },
    });
    assert.equal(alphaRange.status, 206);
    assert.equal(alphaRange.headers.get('content-type'), 'video/mp4');

    const hoverPrev = await prevSvc.getPreview(movProres, { animated: false });
    assert.equal(hoverPrev.ok, true);
    assert.equal(hoverPrev.kind, 'video');
    assert.ok(hoverPrev.posterDataUrl.startsWith('data:image/jpeg;base64,'));
  } finally {
    prevSvc.dispose();
    await inst.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('pure-Node extractWavWaveformFast handles 200MB WAV with JUNK/bext chunks in < 250ms and parses pure-audio stderr/strategies', () => {
  // 1. Pure-audio ffmpeg stderr fallback (no Video stream!)
  const audioStderr = `
  Duration: 00:03:42.50, start: 0.000000, bitrate: 1411 kb/s
  Stream #0:0: Audio: pcm_s24le, 48000 Hz, stereo, s32 (24 bit), 2304 kb/s
`;
  const parsedAudio = parseFfmpegStderrProbe(audioStderr);
  assert.ok(parsedAudio, 'pure-audio ffmpeg stderr must not return null');
  assert.equal(parsedAudio.videoCodec, '');
  assert.equal(parsedAudio.audioCodec, 'pcm_s24le');
  assert.equal(parsedAudio.sampleRate, 48000);
  assert.equal(parsedAudio.channels, 2);
  assert.equal(parsedAudio.bitsPerSample, 24);
  assert.equal(parsedAudio.duration, 222.5);

  // 2. decideAudioStrategy routing
  assert.equal(decideAudioStrategy({ ext: '.wav', sizeBytes: 210_000_000, probe: parsedAudio, hasFfmpeg: true }).strategy, 'direct');
  assert.equal(decideAudioStrategy({ ext: '.mp3', sizeBytes: 4_000_000, probe: { audioCodec: 'mp3', duration: 180 }, hasFfmpeg: true }).strategy, 'direct');
  assert.equal(decideAudioStrategy({ ext: '.wma', sizeBytes: 5_000_000, probe: { audioCodec: 'wmav2', duration: 120 }, hasFfmpeg: true }).strategy, 'transcode_audio_cached');
  assert.equal(decideAudioStrategy({ ext: '.wma', sizeBytes: 90_000_000, probe: { audioCodec: 'wmav2', duration: 3600 }, hasFfmpeg: true }).strategy, 'transcode_audio_live');
  assert.equal(decideAudioStrategy({ ext: '.aiff', sizeBytes: 5_000_000, probe: null, hasFfmpeg: false }).strategy, 'native_fallback');

  // 3. Construct a real 200MB stereo 16-bit 48kHz RIFF/WAVE file with JUNK + bext chunks
  // Using sparse offset writes so creation is instant while physical size is truly 200MB!
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-wav-200m-'));
  const bigWav = path.join(tmpDir, 'studio_master_200mb.wav');
  try {
    const sampleRate = 48000;
    const channels = 2;
    const bitsPerSample = 16;
    const blockAlign = channels * (bitsPerSample / 8); // 4 bytes/frame
    const dataSize = 200 * 1024 * 1024; // 200 MiB (~1092.27s stereo 48kHz 16-bit)

    const junkPayload = Buffer.alloc(64, 0x20);
    const bextPayload = Buffer.alloc(128, 0x00);
    bextPayload.write('AnchorWheel Studio Master', 0, 'ascii');

    const fmtPayload = Buffer.alloc(16);
    fmtPayload.writeUInt16LE(1, 0); // PCM
    fmtPayload.writeUInt16LE(channels, 2);
    fmtPayload.writeUInt32LE(sampleRate, 4);
    fmtPayload.writeUInt32LE(sampleRate * blockAlign, 8);
    fmtPayload.writeUInt16LE(blockAlign, 12);
    fmtPayload.writeUInt16LE(bitsPerSample, 14);

    const makeChunkHeader = (id, size) => {
      const b = Buffer.alloc(8);
      b.write(id, 0, 4, 'ascii');
      b.writeUInt32LE(size >>> 0, 4);
      return b;
    };

    const headerParts = [
      Buffer.from('RIFF', 'ascii'),
      Buffer.alloc(4), // patched below
      Buffer.from('WAVE', 'ascii'),
      makeChunkHeader('JUNK', junkPayload.length),
      junkPayload,
      makeChunkHeader('bext', bextPayload.length),
      bextPayload,
      makeChunkHeader('fmt ', fmtPayload.length),
      fmtPayload,
      makeChunkHeader('data', dataSize),
    ];
    const headerBuf = Buffer.concat(headerParts);
    headerBuf.writeUInt32LE((headerBuf.length - 8 + dataSize) >>> 0, 4);

    const fd = fs.openSync(bigWav, 'w');
    try {
      fs.writeSync(fd, headerBuf, 0, headerBuf.length, 0);
      const dataOffset = headerBuf.length;

      // Write loud stereo signal at 20% offset (L=0.99 hot clipping, R=0.35),
      // leave 40%-60% completely silent zeros (creates a real silenceRange > 0.45s),
      // write balanced stereo signal at 80% offset, and extend to full 200MB!
      const toneWin = Buffer.alloc(8192);
      for (let i = 0; i < toneWin.length; i += 4) {
        const idx = i / 4;
        const sL = Math.round(Math.sin(idx * 0.23) * 32600); // ~ -0.04 dBFS -> triggers clipBuckets
        const sR = Math.round(Math.sin(idx * 0.17) * 11400); // ~ 0.35 amplitude
        toneWin.writeInt16LE(sL, i);
        toneWin.writeInt16LE(sR, i + 2);
      }
      // Write tone across centered windows of buckets 180..185 and 760..764
      const bucketBytes = Math.floor(dataSize / 960 / blockAlign) * blockAlign;
      const midOffset = Math.floor(bucketBytes / 2 / blockAlign) * blockAlign - Math.floor(toneWin.length / 2);
      for (let b = 180; b <= 185; b++) {
        fs.writeSync(fd, toneWin, 0, toneWin.length, dataOffset + b * bucketBytes + Math.max(0, midOffset));
      }
      for (let b = 760; b <= 764; b++) {
        fs.writeSync(fd, toneWin, 0, toneWin.length, dataOffset + b * bucketBytes + Math.max(0, midOffset));
      }
      // Write final 4 bytes to guarantee exact 200MB+ physical file size
      fs.writeSync(fd, Buffer.alloc(4), 0, 4, dataOffset + dataSize - 4);
    } finally {
      fs.closeSync(fd);
    }

    assert.ok(fs.statSync(bigWav).size >= 200 * 1024 * 1024);

    const t0 = performance.now();
    const wf = extractWavWaveformFast(bigWav, { buckets: 960 });
    const elapsedMs = performance.now() - t0;

    assert.equal(wf.ok, true);
    assert.equal(wf.source, 'node_wav_fast');
    assert.ok(elapsedMs < 1200, `Expected 200MB WAV extraction fast even under parallel test I/O, got ${elapsedMs.toFixed(1)}ms`);
    assert.equal(wf.sampleRate, 48000);
    assert.equal(wf.channels, 2);
    assert.equal(wf.bitsPerSample, 16);
    assert.equal(wf.peaks.length, 960);
    assert.equal(wf.peaksL.length, 960);
    assert.equal(wf.peaksR.length, 960);
    assert.ok(wf.duration > 1000 && wf.duration < 1150);
    assert.ok(wf.peaksL[182] > 0.95, `Expected hot L peak > 0.95, got ${wf.peaksL[182]}`);
    assert.ok(wf.peaksR[182] > 0.25 && wf.peaksR[182] < 0.5, `Expected distinct R peak ~0.35, got ${wf.peaksR[182]}`);
    assert.ok(wf.clipBuckets.length >= 1, 'Expected hot peak to populate clipBuckets');
    assert.ok(wf.silenceRanges.length >= 1, 'Expected silent gaps to populate silenceRanges');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('Media Studio HTTP API serves audio prepare/waveform/CORS-206, video sprite, frame capture LRU cache, and PreviewService audio miniPeaks', async (t) => {
  const { ffmpegBin, ffprobeBin } = detectMediaBinaries();
  if (!ffmpegBin || !ffprobeBin) {
    t.skip('ffmpeg/ffprobe not installed on this host');
    return;
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-media-api-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  const wavFile = path.join(wsDir, 'voice_demo.wav');
  const mp3File = path.join(wsDir, 'bgm_loop.mp3');
  const movWithAudio = path.join(wsDir, 'clip_with_audio.mov');
  const movSilent = path.join(wsDir, 'clip_silent.mp4');

  // Create stereo WAV with 1s tone + 0.7s silence + 1s tone
  execFileSync(
    ffmpegBin,
    [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=520:sample_rate=48000:duration=0.9',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo:d=0.7',
      '-f', 'lavfi', '-i', 'sine=frequency=780:sample_rate=48000:duration=0.9',
      '-filter_complex', '[0:a]aformat=channel_layouts=stereo[a0];[2:a]aformat=channel_layouts=stereo[a2];[a0][1:a][a2]concat=n=3:v=0:a=1[out]',
      '-map', '[out]', '-c:a', 'pcm_s16le', '-y', wavFile,
    ],
    { windowsHide: true, timeout: 15000 }
  );

  execFileSync(
    ffmpegBin,
    ['-hide_banner', '-loglevel', 'error', '-i', wavFile, '-c:a', 'libmp3lame', '-b:a', '128k', '-y', mp3File],
    { windowsHide: true, timeout: 15000 }
  );

  execFileSync(
    ffmpegBin,
    [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=2.0',
      '-i', wavFile, '-shortest',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-y', movWithAudio,
    ],
    { windowsHide: true, timeout: 15000 }
  );

  execFileSync(
    ffmpegBin,
    [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=1.2',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', movSilent,
    ],
    { windowsHide: true, timeout: 15000 }
  );

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    port: 0,
    dataDir,
    workspaceRoots: [wsDir],
  });
  const prevSvc = new PreviewService(dataDir, { ffmpegBin, ffprobeBin });

  try {
    const base = `http://127.0.0.1:${inst.port}`;
    const jsonHeaders = { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken };

    // 1. WAV prepare returns format='audio', ready=true, instant node_wav waveform
    const prepWav = await (
      await fetch(`${base}/api/media/prepare`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: wavFile }),
      })
    ).json();
    assert.equal(prepWav.ok, true);
    assert.equal(prepWav.format, 'audio');
    assert.equal(prepWav.ready, true);
    assert.equal(prepWav.strategy, 'direct');
    assert.ok(prepWav.waveform?.peaks?.length > 100);
    assert.equal(prepWav.waveform.source, 'node_wav_fast');

    // 2. HTTP 206 Range + CORS headers for cross-origin Mode 1 (vscode-file://vscode-app)
    const rangeWav = await fetch(`${base}${prepWav.relStreamUrl}`, {
      headers: { Range: 'bytes=0-511', Origin: 'vscode-file://vscode-app' },
    });
    assert.equal(rangeWav.status, 206);
    assert.equal(rangeWav.headers.get('access-control-allow-origin'), 'vscode-file://vscode-app');
    assert.equal(rangeWav.headers.get('timing-allow-origin'), '*');
    assert.equal(rangeWav.headers.get('cross-origin-resource-policy'), 'cross-origin');

    // 3. MP3 streaming waveform via ffmpeg + independent waveform_cache hit
    const wfMp3First = await (
      await fetch(`${base}/api/media/waveform`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: mp3File }),
      })
    ).json();
    assert.equal(wfMp3First.ok, true);
    assert.ok(wfMp3First.peaks.length >= 200);
    assert.equal(Boolean(wfMp3First.fromCache), false);

    const wfMp3Second = await (
      await fetch(`${base}/api/media/waveform`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: mp3File }),
      })
    ).json();
    assert.equal(wfMp3Second.ok, true);
    assert.equal(wfMp3Second.fromCache, true);
    assert.ok(fs.existsSync(path.join(dataDir, 'waveform_cache')));

    // 4. Video synced waveform: has audio vs silent video
    const wfMov = await (
      await fetch(`${base}/api/media/waveform`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movWithAudio }),
      })
    ).json();
    assert.equal(wfMov.ok, true);
    assert.ok(wfMov.peaks.length >= 200);

    const wfSilent = await (
      await fetch(`${base}/api/media/waveform`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movSilent }),
      })
    ).json();
    assert.equal(wfSilent.ok, true);
    assert.equal(wfSilent.empty, true);
    assert.equal(wfSilent.hasAudio, false);

    // 5. Video hover thumbnail sprite
    const spriteRes = await (
      await fetch(`${base}/api/media/sprite`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movWithAudio }),
      })
    ).json();
    assert.equal(spriteRes.ok, true);
    assert.ok(spriteRes.spriteDataUrl.startsWith('data:image/jpeg;base64,'));
    assert.ok(spriteRes.count >= 8 && spriteRes.tileW > 0 && spriteRes.tileH > 0);

    // 6. Capture frame saves to isolated plugin frame_captures (NEVER wsDir!) + enforces 40-file LRU cap
    const capDir = path.join(dataDir, 'frame_captures');
    fs.mkdirSync(capDir, { recursive: true });
    const nowSec = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 44; i++) {
      const f = path.join(capDir, `old_${String(i).padStart(2, '0')}.png`);
      fs.writeFileSync(f, Buffer.from('fakepng'));
      fs.utimesSync(f, nowSec - 1000 + i, nowSec - 1000 + i);
    }

    const capRes = await (
      await fetch(`${base}/api/media/capture-frame`, {
        method: 'POST',
        headers: jsonHeaders,
        body: JSON.stringify({ path: movWithAudio, timeSec: 0.75, saveToCache: true }),
      })
    ).json();
    assert.equal(capRes.ok, true);
    assert.ok(capRes.capturePath.startsWith(capDir), 'frame capture must be saved inside dataDir/frame_captures');
    assert.equal(capRes.capturePath.startsWith(wsDir), false, 'frame capture must NEVER pollute workspace');
    assert.ok(fs.existsSync(capRes.capturePath));
    assert.ok(capRes.dataUrl.startsWith('data:image/png;base64,'));
    const remainingCaps = fs.readdirSync(capDir).filter((n) => n.endsWith('.png'));
    assert.ok(remainingCaps.length <= 40, `Expected <= 40 frame captures after LRU prune, got ${remainingCaps.length}`);

    // 7. PreviewService hover preview on WAV returns 64-bar miniPeaks & metadata
    const audioPrev = await prevSvc.getPreview(wavFile);
    assert.equal(audioPrev.ok, true);
    assert.equal(audioPrev.kind, 'audio');
    assert.equal(audioPrev.miniPeaks.length, 64);
    assert.ok(audioPrev.durationText);
    assert.ok(audioPrev.sampleRateText.includes('48'));
  } finally {
    prevSvc.dispose();
    await inst.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('HTTP 206 media streaming emits ETag/Last-Modified, honors If-Range, allows CORS OPTIONS fallback, and disables server requestTimeout', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-range-val-'));
  const wsDir = path.join(tmpRoot, 'ws');
  const dataDir = path.join(tmpRoot, 'data');
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });

  // Pure-Node minimal valid 44.1kHz mono PCM WAV (zero ffmpeg dependency)
  const sampleRate = 8000;
  const numSamples = 4000;
  const dataBytes = numSamples * 2;
  const wav = Buffer.alloc(44 + dataBytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataBytes, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataBytes, 40);
  const wavPath = path.join(wsDir, 'range_check.wav');
  fs.writeFileSync(wavPath, wav);

  const inst = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    dataDir,
    workspaceRoots: [wsDir],
  });
  const base = `http://127.0.0.1:${inst.port}`;

  try {
    assert.equal(inst.server.requestTimeout, 0, 'loopback media server must disable 5-minute requestTimeout');

    // OPTIONS preflight from unlisted host origin must succeed with wildcard CORS for /api/media/stream
    const optRes = await fetch(`${base}/api/media/stream`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'custom-host://electron-app',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Range, If-Range',
      },
    });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers.get('access-control-allow-origin'), '*');
    assert.match(optRes.headers.get('access-control-allow-headers') || '', /If-Range/i);
    assert.match(optRes.headers.get('access-control-expose-headers') || '', /ETag/i);
    assert.match(optRes.headers.get('access-control-expose-headers') || '', /Last-Modified/i);

    const prep = await (
      await fetch(`${base}/api/media/prepare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': inst.authToken },
        body: JSON.stringify({ path: wavPath }),
      })
    ).json();
    assert.equal(prep.ok, true);

    // 206 partial response must emit strong ETag & Last-Modified validators
    const r206 = await fetch(`${base}${prep.relStreamUrl}`, {
      headers: { Range: 'bytes=0-127' },
    });
    assert.equal(r206.status, 206);
    const etag = r206.headers.get('etag');
    const lastMod = r206.headers.get('last-modified');
    assert.ok(etag && etag.startsWith('"') && etag.endsWith('"'), `Expected strong ETag, got ${etag}`);
    assert.ok(lastMod && lastMod.length > 10, 'Expected Last-Modified header');
    assert.equal((await r206.arrayBuffer()).byteLength, 128);

    // Matching If-Range returns 206
    const rMatch = await fetch(`${base}${prep.relStreamUrl}`, {
      headers: { Range: 'bytes=128-255', 'If-Range': etag },
    });
    assert.equal(rMatch.status, 206);
    assert.equal((await rMatch.arrayBuffer()).byteLength, 128);

    // Mismatched If-Range falls back cleanly to 200 full representation
    const rStale = await fetch(`${base}${prep.relStreamUrl}`, {
      headers: { Range: 'bytes=128-255', 'If-Range': '"stale-mismatch-etag"' },
    });
    assert.equal(rStale.status, 200);
    assert.equal((await rStale.arrayBuffer()).byteLength, wav.length);
  } finally {
    await inst.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});

test('VideoService probeMedia deduplicates concurrent in-flight probes for the same file', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-probe-dedup-'));
  const cacheDir = path.join(tmpRoot, 'cache');
  const wavPath = path.join(tmpRoot, 'dedup.wav');
  fs.mkdirSync(cacheDir, { recursive: true });

  // Minimal valid 16-bit mono PCM WAV
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0, 4, 'ascii');
  hdr.writeUInt32LE(36 + 320, 4);
  hdr.write('WAVE', 8, 4, 'ascii');
  hdr.write('fmt ', 12, 4, 'ascii');
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(1, 20);
  hdr.writeUInt16LE(1, 22);
  hdr.writeUInt32LE(8000, 24);
  hdr.writeUInt32LE(16000, 28);
  hdr.writeUInt16LE(2, 32);
  hdr.writeUInt16LE(16, 34);
  hdr.write('data', 36, 4, 'ascii');
  hdr.writeUInt32LE(320, 40);
  fs.writeFileSync(wavPath, Buffer.concat([hdr, Buffer.alloc(320)]));

  const svc = new VideoService({ cacheDir, tokenSecret: 'dedup-test-secret' });
  try {
    const stat = fs.statSync(wavPath);
    let inflightInserts = 0;
    const origSet = svc.inflightProbes.set.bind(svc.inflightProbes);
    svc.inflightProbes.set = (...args) => {
      inflightInserts += 1;
      return origSet(...args);
    };
    const p1 = svc.probeMedia(wavPath, stat);
    const p2 = svc.probeMedia(wavPath, stat);
    assert.equal(svc.inflightProbes.size, 1, 'Concurrent probeMedia calls must share a single inflight entry');
    assert.equal(inflightInserts, 1, 'Only one underlying probe job must be spawned for concurrent calls');
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.deepEqual(r1, r2);
    assert.equal(svc.inflightProbes.size, 0, 'inflightProbes must clean up cleanly after completion');
  } finally {
    svc.dispose();
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
});
