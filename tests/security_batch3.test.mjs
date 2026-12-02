import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

import { attachCorsAndMediaMiddleware, startServer } from '../sidecars/anchor_wheel/main.mjs';
import { resolveSafeReadPath } from '../sidecars/anchor_wheel/backend/security.mjs';
import { VideoService } from '../sidecars/anchor_wheel/backend/video_service.mjs';

import { decodeBuffer } from '../sidecars/anchor_wheel/backend/encoding.mjs';
import {
  readOle2Streams,
  parseSqliteDb,
  parseTarBufferEntries,
  buildArchiveTarArgVariants,
  parse3dModel,
} from '../sidecars/anchor_wheel/backend/extra_formats_renderer.mjs';
import {
  readZipArchive,
  parseXml,
  pruneAlternateContent,
  findAll,
  collectText,
} from '../sidecars/anchor_wheel/backend/zip_xml.mjs';
import { parseRtfToTextAndHtml } from '../sidecars/anchor_wheel/backend/document_renderer.mjs';
import { renderVisualPptx } from '../sidecars/anchor_wheel/backend/pptx_visual_renderer.mjs';
import { UpdateService, shouldBypassProxy } from '../sidecars/anchor_wheel/backend/update_service.mjs';
import { buildRevealCommand } from '../sidecars/anchor_wheel/backend/system_explorer.mjs';
import { createRouterHandlers, parseBoolFlag } from '../sidecars/anchor_wheel/backend/http_router.mjs';
import { CdpBridge } from '../sidecars/anchor_wheel/backend/cdp_bridge.mjs';
import { StateStore } from '../sidecars/anchor_wheel/backend/state_store.mjs';
import { BacklinkIndex } from '../sidecars/anchor_wheel/backend/backlink_index.mjs';
import { ConversationFileSearchService } from '../sidecars/anchor_wheel/backend/conversation_file_search.mjs';

const requireBuiltin = createRequire(import.meta.url);

function makeTmpDir(prefix = 'aw-sec-b3-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function buildMinimalZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, 'utf8');
    const rawBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(String(ent.data || ''), 'utf8');
    const method = ent.deflate ? 8 : 0;
    const compBuf = method === 8 ? zlib.deflateRawSync(rawBuf) : rawBuf;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(compBuf.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lh, nameBuf, compBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(compBuf.length, 20);
    cd.writeUInt32LE(rawBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += lh.length + nameBuf.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Batch 3 [Encoding]: utf-8-bom override only strips BOM when EF BB BF bytes actually exist', () => {
  const noBom = Buffer.from('Hello World', 'utf8');
  const decNoBom = decodeBuffer(noBom, 'utf-8-bom');
  assert.equal(decNoBom.text, 'Hello World');

  const withBom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('Hello BOM', 'utf8')]);
  const decWithBom = decodeBuffer(withBom, 'utf-8-bom');
  assert.equal(decWithBom.text, 'Hello BOM');
});

test('Batch 3 [TAR & Archive]: negative octal size terminates cleanly and Unix colon paths never drop --force-local', () => {
  // Construct a TAR header with negative octal size "-1000" (would previously cause infinite loop: pos = pos + 512 - 512)
  const badTar = Buffer.alloc(1024, 0);
  badTar.write('evil.txt', 0, 'utf8');
  badTar.write('-1000\0', 124, 'utf8');
  badTar[156] = '0'.charCodeAt(0);

  const t0 = Date.now();
  const badEntries = parseTarBufferEntries(badTar);
  assert.ok(Date.now() - t0 < 500, 'Negative TAR octal size must terminate immediately');
  assert.deepEqual(badEntries, []);

  // Valid TAR header still parses cleanly
  const okTar = Buffer.alloc(1536, 0);
  okTar.write('docs/hello.txt', 0, 'utf8');
  okTar.write('00000000012\0', 124, 'utf8'); // 10 bytes
  okTar[156] = '0'.charCodeAt(0);
  const okEntries = parseTarBufferEntries(okTar);
  assert.equal(okEntries.length, 1);
  assert.equal(okEntries[0].name, 'docs/hello.txt');
  assert.equal(okEntries[0].size, 10);

  // Unix tar with colon in path must ONLY use --force-local (never fall back to remote-rsh `-tvf`)
  const linuxVariants = buildArchiveTarArgVariants('tar', '/tmp/evil:file.tar', 'linux');
  assert.deepEqual(linuxVariants, [['--force-local', '-tvf', '/tmp/evil:file.tar']]);
  const darwinVariants = buildArchiveTarArgVariants('tar', '/tmp/evil:file.tar', 'darwin');
  assert.deepEqual(darwinVariants, [['--force-local', '-tvf', '/tmp/evil:file.tar']]);
  const winVariants = buildArchiveTarArgVariants('tar', 'C:\\tmp\\file.tar', 'win32');
  assert.deepEqual(winVariants, [['-tvf', 'C:\\tmp\\file.tar']]);
});

test('Batch 3 [OLE2 & 3D Mesh]: cyclic OLE2 DIFAT/FAT and forged GLB accessor counts terminate safely', () => {
  // Craft OLE2 buffer with self-referential DIFAT sector 0 -> 0 and FAT cycle 0 -> 0
  const ole = Buffer.alloc(2048, 0xff);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(ole, 0);
  ole.writeUInt16LE(9, 30); // sectorSize = 512
  ole.writeUInt16LE(6, 32); // miniSectorSize = 64
  ole.writeUInt32LE(0, 48); // firstDirSect = 0
  ole.writeUInt32LE(4096, 56); // miniCutoff
  ole.writeUInt32LE(0, 68); // firstDifatSect = 0
  ole.writeUInt32LE(50000, 72); // huge forged numDifatSects
  ole.writeUInt32LE(1, 76); // first FAT sector = 1
  // Sector 0 (offset 512): DIFAT entries pointing back to sector 0 at the next-pointer slot (512 + 127*4 = 1020)
  ole.writeUInt32LE(1, 512);
  ole.writeUInt32LE(0, 512 + 127 * 4);
  // Sector 1 (offset 1024): FAT sector with cycle fat[0] = 0
  ole.writeUInt32LE(0, 1024);

  const t0 = Date.now();
  const parsedOle = readOle2Streams(ole);
  assert.ok(Date.now() - t0 < 500, 'Cyclic OLE2 DIFAT/FAT must terminate quickly');
  assert.ok(parsedOle && Array.isArray(parsedOle.entries));

  // Craft malicious GLB claiming 999,999,999 vertices & indices over a tiny 36-byte BIN chunk
  const gltfJson = JSON.stringify({
    asset: { version: '2.0' },
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 999999999, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 999999999, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
    ],
  });
  const jsonPadLen = Math.ceil(Buffer.byteLength(gltfJson) / 4) * 4;
  const jsonBuf = Buffer.alloc(jsonPadLen, 0x20);
  jsonBuf.write(gltfJson, 0, 'utf8');

  const binBuf = Buffer.alloc(44, 0);
  // 3 valid vertices + 3 indices (0, 1, 2)
  binBuf.writeFloatLE(0, 0); binBuf.writeFloatLE(0, 4); binBuf.writeFloatLE(0, 8);
  binBuf.writeFloatLE(1, 12); binBuf.writeFloatLE(0, 16); binBuf.writeFloatLE(0, 20);
  binBuf.writeFloatLE(0, 24); binBuf.writeFloatLE(1, 28); binBuf.writeFloatLE(0, 32);
  binBuf.writeUInt16LE(0, 36); binBuf.writeUInt16LE(1, 38); binBuf.writeUInt16LE(2, 40);

  const glbHeader = Buffer.alloc(12);
  glbHeader.writeUInt32LE(0x46546c67, 0);
  glbHeader.writeUInt32LE(2, 4);
  glbHeader.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + binBuf.length, 8);
  const jHdr = Buffer.alloc(8);
  jHdr.writeUInt32LE(jsonBuf.length, 0);
  jHdr.writeUInt32LE(0x4e4f534a, 4);
  const bHdr = Buffer.alloc(8);
  bHdr.writeUInt32LE(binBuf.length, 0);
  bHdr.writeUInt32LE(0x004e4942, 4);
  const glb = Buffer.concat([glbHeader, jHdr, jsonBuf, bHdr, binBuf]);

  const meshRes = parse3dModel(glb, 'malicious.glb', { size: glb.length });
  assert.equal(meshRes.ok, true);
  assert.equal(meshRes.meshData.triangleCount, 1);
});

test('Batch 3 [XML / ZIP / RTF / PPTX]: depth/budget caps block stack overflow and cyclic SmartArt', () => {
  // 1. Deeply nested XML (1,000 levels) must not blow call stack
  const deepXml = '<a>'.repeat(1000) + 'payload' + '</a>'.repeat(1000);
  const xmlTree = parseXml(deepXml);
  pruneAlternateContent(xmlTree);
  const aNodes = findAll(xmlTree, 'a');
  assert.ok(aNodes.length <= 260, `XML depth should be bounded, got ${aNodes.length}`);
  assert.equal(typeof collectText(xmlTree), 'string');

  // 2. ZIP pre-inflate cumulative budget rejects before inflating over-budget entry
  const zipBuf = buildMinimalZip([
    { name: 'a.txt', data: 'A'.repeat(40 * 1024), deflate: true },
    { name: 'b.txt', data: 'B'.repeat(40 * 1024), deflate: true },
  ]);
  const zip = readZipArchive(zipBuf, { maxEntryBytes: 64 * 1024, maxTotalBytes: 64 * 1024 });
  assert.equal(zip.getEntryText('a.txt').length, 40 * 1024);
  assert.throws(() => zip.getEntryBuffer('b.txt'), /cumulative decompression safety limit/i);

  // 3. Deeply nested RTF groups & oversized text respect bounds
  const deepRtf = '{\\rtf1 ' + '{'.repeat(400) + 'hidden' + '}'.repeat(400) + 'visible ' + 'X'.repeat(600000) + '}';
  const rtfRes = parseRtfToTextAndHtml(Buffer.from(deepRtf, 'latin1'));
  assert.equal(rtfRes.truncated, true);
  assert.ok(rtfRes.plainLines.join('').includes('visible'));

  // 4. Cyclic PPTX SmartArt drawing1.xml -> drawing1.xml must terminate cleanly
  const cyclicDrawingXml = `<?xml version="1.0" encoding="UTF-8"?>
<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <dsp:spTree>
    <p:graphicFrame>
      <p:nvGraphicFramePr><p:cNvPr id="2" name="Loop"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
      <p:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></p:xfrm>
      <a:graphic><a:graphicData><dgm:relIds r:dm="rId1"/></a:graphicData></a:graphic>
    </p:graphicFrame>
  </dsp:spTree>
</dsp:drawing>`;
  const cyclicRelsXml = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="drawing1.xml"/>
</Relationships>`;
  const pptxZipBuf = buildMinimalZip([
    {
      name: 'ppt/presentation.xml',
      data: `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/></Relationships>`,
    },
    {
      name: 'ppt/slides/slide1.xml',
      data: `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:cSld><p:spTree><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="1" name="SmartArt"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></p:xfrm><a:graphic><a:graphicData><dgm:relIds r:dm="rId1"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
    },
    {
      name: 'ppt/slides/_rels/slide1.xml.rels',
      data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2007/relationships/diagramDrawing" Target="../diagrams/drawing1.xml"/></Relationships>`,
    },
    { name: 'ppt/diagrams/drawing1.xml', data: cyclicDrawingXml },
    { name: 'ppt/diagrams/_rels/drawing1.xml.rels', data: cyclicRelsXml },
  ]);
  const pptxZip = readZipArchive(pptxZipBuf);
  const pptRes = renderVisualPptx(pptxZip, 'cyclic.pptx', { size: pptxZipBuf.length });
  assert.equal(pptRes.ok, true);
  assert.equal(pptRes.meta.slideCount, 1);
});

test('Batch 3 [SQLite]: bounded row count avoids full-table COUNT(*) scan and reads 64-bit BigInts safely', async () => {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = requireBuiltin('node:sqlite'));
  } catch {
    return;
  }

  const tmp = makeTmpDir('aw-b3-sqlite-');
  const dbPath = path.join(tmp, 'big.sqlite');
  const convDbPath = path.join(tmp, 'conv.sqlite');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE items (id INTEGER PRIMARY KEY, big_num INTEGER, name TEXT)');
    db.exec('BEGIN');
    const ins = db.prepare('INSERT INTO items (big_num, name) VALUES (?, ?)');
    for (let i = 0; i < 10050; i++) {
      ins.run(i === 0 ? 9007199254740993n : BigInt(i), `row-${i}`);
    }
    db.exec('COMMIT');
    db.close();

    const parsed = parseSqliteDb(null, dbPath, fs.statSync(dbPath));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.sections[0].rowCount, 10000);
    assert.equal(parsed.sections[0].rowCountCapped, true);
    assert.match(parsed.sections[0].title, /10,000\+/);
    assert.ok(parsed.bodyHtml.includes('9007199254740993'), 'BigInt value > MAX_SAFE_INTEGER should render intact');

    // ConversationFileSearchService with 64-bit integer timestamps via setReadBigInts(true)
    const sampleDoc = path.join(tmp, 'sample_note.md');
    fs.writeFileSync(sampleDoc, '# BigInt test\n', 'utf8');
    const cdb = new DatabaseSync(convDbPath);
    cdb.exec(`
      CREATE TABLE conversation_summaries (
        conversation_id TEXT,
        title TEXT,
        preview TEXT,
        last_modified_time INTEGER,
        workspace_uris TEXT
      );
      CREATE TABLE conversations_fts (
        conversation_id TEXT,
        title TEXT,
        workspace TEXT,
        user_body TEXT,
        agent_body TEXT
      );
    `);
    cdb
      .prepare('INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?)')
      .run('conv-big', 'BigInt Time', `See \`${sampleDoc}\``, 9007199254740995n, JSON.stringify([tmp]));
    cdb.close();

    const searchSvc = new ConversationFileSearchService({
      antigravityDir: tmp,
      dbPath: convDbPath,
      brainDir: path.join(tmp, 'brain'),
    });
    const res = await searchSvc.search({ refresh: true });
    assert.equal(res.ok, true);
    assert.ok(res.items.some((it) => path.basename(it.path) === 'sample_note.md'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Batch 3 [UpdateService & SystemExplorer]: repoUrl change invalidates cache, NO_PROXY works, Linux preserves backslashes', async () => {
  const tmp = makeTmpDir('aw-b3-upd-');
  try {
    const pluginRoot = path.join(tmp, 'plugin');
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(pluginRoot, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, 'plugin.json'),
      JSON.stringify({
        name: 'agy-anchor-wheel',
        version: '0.15.0',
        repository: 'https://github.com/NewOwner/new-repo',
      }),
      'utf8'
    );
    // Write a fresh cache belonging to an OLD repository URL
    fs.writeFileSync(
      path.join(dataDir, 'update_cache.json'),
      JSON.stringify({
        ok: true,
        latestVersion: '9.9.9',
        repoUrl: 'https://github.com/OldOwner/old-repo',
        checkedAt: Date.now(),
      }),
      'utf8'
    );

    let fetchCount = 0;
    const svc = new UpdateService({
      dataDir,
      pluginRoot,
      detectProxyImpl: () => '',
      fetchJsonImpl: async () => {
        fetchCount++;
        return {
          tag_name: 'v0.16.0',
          html_url: 'https://github.com/NewOwner/new-repo/releases/tag/v0.16.0',
          body: 'Release notes',
          published_at: new Date().toISOString(),
        };
      },
    });

    // getCachedResult must reject mismatched repoUrl instead of overwriting it
    assert.equal(svc.getCachedResult(), null);

    // checkForUpdates must re-fetch from the new repository
    const checked = await svc.checkForUpdates({ force: false });
    assert.equal(fetchCount, 1);
    assert.equal(checked.latestVersion, '0.16.0');
    assert.equal(checked.repoUrl, 'https://github.com/NewOwner/new-repo');

    // NO_PROXY bypass matching
    assert.equal(shouldBypassProxy('https://api.github.com/repos/a/b', '*'), true);
    assert.equal(shouldBypassProxy('https://api.github.com/repos/a/b', '.github.com,localhost'), true);
    assert.equal(shouldBypassProxy('https://api.github.com/repos/a/b', 'api.github.com:443'), true);
    assert.equal(shouldBypassProxy('https://api.github.com/repos/a/b', 'api.github.com:8443'), false);
    assert.equal(shouldBypassProxy('https://api.github.com/repos/a/b', 'notgithub.com'), false);

    // Linux reveal preserves literal backslashes and leading/trailing spaces
    const linuxBackslash = buildRevealCommand('/tmp/folder/a\\b.txt', { isDirectory: false, platform: 'linux' });
    assert.equal(linuxBackslash.command, 'xdg-open');
    assert.deepEqual(linuxBackslash.args, ['/tmp/folder']);

    const macSpace = buildRevealCommand('/tmp/folder/ trailing.txt ', { isDirectory: false, platform: 'darwin' });
    assert.equal(macSpace.command, 'open');
    assert.deepEqual(macSpace.args, ['-R', '/tmp/folder/ trailing.txt ']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Batch 3 [HTTP / CDP Parity]: parseBoolFlag handles "false", CDP listDir defaults includeStats=true & sessionOp syncs', async () => {
  assert.equal(parseBoolFlag('false', true), false);
  assert.equal(parseBoolFlag('0', true), false);
  assert.equal(parseBoolFlag('true', false), true);
  assert.equal(parseBoolFlag('1', false), true);
  assert.equal(parseBoolFlag('', true), true);
  assert.equal(parseBoolFlag(undefined, false), false);

  const tmp = makeTmpDir('aw-b3-parity-');
  try {
    const dataDir = path.join(tmp, 'data');
    const dirToList = path.join(tmp, 'files');
    fs.mkdirSync(dirToList, { recursive: true });
    fs.writeFileSync(path.join(dirToList, 'note.md'), '# hello', 'utf8');

    const stateStore = new StateStore(dataDir);
    const backlinkIndex = new BacklinkIndex({ workspaceRoots: [tmp] });
    const receivedForce = [];
    const fakeFfmpeg = {
      getStatus: (opts) => {
        receivedForce.push(Boolean(opts?.force));
        return { ok: true, available: false };
      },
    };
    const routes = createRouterHandlers({
      stateStore,
      backlinkIndex,
      ffmpegManager: fakeFfmpeg,
    });

    // GET /api/ffmpeg/status?force=false must pass force=false (previously Boolean('false') === true!)
    routes.get('GET /api/ffmpeg/status')({ force: 'false' });
    routes.get('GET /api/ffmpeg/status')({ force: '0' });
    routes.get('GET /api/ffmpeg/status')({ force: 'true' });
    assert.deepEqual(receivedForce, [false, false, true]);

    // CDP listDir defaults includeStats to true (matching HTTP POST /api/dir/list)
    const bridge = new CdpBridge({ stateStore, backlinkIndex });
    const syncedPayloads = [];
    bridge.pushSync = (payload) => syncedPayloads.push(payload);

    const listRes = await bridge._handleRpc({ action: 'listDir', path: dirToList });
    assert.equal(listRes.ok, true);
    assert.equal(listRes.files.length, 1);
    assert.equal(typeof listRes.files[0].sizeBytes, 'number', 'CDP listDir should include file stats by default');
    assert.equal(typeof listRes.files[0].mtimeMs, 'number');

    // CDP sessionOp broadcasts pushSync just like HTTP POST /api/session
    const sessRes = await bridge._handleRpc({
      action: 'sessionOp',
      conversationId: 'conv-sync-test',
      op: 'pinAnchor',
      path: path.join(dirToList, 'note.md'),
      title: 'note.md',
    });
    assert.equal(sessRes.ok, true);
    assert.equal(syncedPayloads.length, 1);
    assert.equal(syncedPayloads[0].conversationId, 'conv-sync-test');
    assert.ok(syncedPayloads[0].session);

    // StateStore.unpinGroup with stale non-existent groupId must NOT delete unrelated active group
    const beforeCount = stateStore.getSession('conv-sync-test').groups.length;
    assert.equal(beforeCount, 1);
    const afterStale = stateStore.unpinGroup('conv-sync-test', 'grp_stale_does_not_exist');
    assert.equal(afterStale.groups.length, 1, 'Stale groupId must be an idempotent no-op');

    // GET /api/file/raw always enforces effectiveVideoService mediaToken even when videoService is not injected
    const rawResp = routes.get('GET /api/file/raw')({ path: path.join(dirToList, 'note.md'), token: '' });
    assert.equal(rawResp.status, 403);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Batch 3 [Astra Re-Audit Catches]: macOS .app reveal uses -R, linear XML attr scanner, missing repoUrl cache reject, native_fallback stream mode', async () => {
  // 1. macOS .app bundle must use `open -R` even when isDirectory === true (never launch app!)
  const macApp = buildRevealCommand('/Applications/Calculator.app', { isDirectory: true, platform: 'darwin' });
  assert.equal(macApp.command, 'open');
  assert.deepEqual(macApp.args, ['-R', '/Applications/Calculator.app']);

  // 2. Pathological 40KB malformed attribute list parses in linear time (<100ms, zero ReDoS)
  const evilTag = `<div ${'a'.repeat(40000)}>ok</div>`;
  const t0 = Date.now();
  const parsed = parseXml(evilTag);
  assert.ok(Date.now() - t0 < 200, 'Malformed long attribute list must finish in linear time');
  assert.equal(collectText(parsed), 'ok');

  // 3. Cache entry missing repoUrl is rejected cleanly
  const tmp = makeTmpDir('aw-b3-astra-');
  try {
    const pluginRoot = path.join(tmp, 'plugin');
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(pluginRoot, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(pluginRoot, 'plugin.json'),
      JSON.stringify({ name: 'agy-anchor-wheel', version: '0.15.0', repository: 'https://github.com/Curelove/agy-anchor-wheel' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(dataDir, 'update_cache.json'),
      JSON.stringify({ ok: true, latestVersion: '9.9.9', checkedAt: Date.now() }),
      'utf8'
    );
    const svc = new UpdateService({ dataDir, pluginRoot, detectProxyImpl: () => '' });
    assert.equal(svc.getCachedResult(), null, 'Cache without repoUrl must be invalidated');

    // 4. VideoService without FFmpeg maps native_fallback -> direct AND stream route accepts legacy native_fallback alias
    const { VideoService } = await import('../sidecars/anchor_wheel/backend/video_service.mjs');
    const vs = new VideoService(dataDir);
    vs.ffmpegBin = '';
    vs.ffprobeBin = '';
    const sampleMov = path.join(tmp, 'clip.mov');
    fs.writeFileSync(sampleMov, Buffer.from('000000186674797071742020', 'hex'));
    const prep = await vs.prepareMedia(sampleMov, { mediaBaseUrl: 'http://127.0.0.1:9999' });
    assert.equal(prep.ok, true);
    assert.equal(prep.strategy, 'native_fallback');
    assert.match(prep.relStreamUrl, /mode=direct/, 'native_fallback strategy should map to mode=direct in streamUrl');

    // Legacy ?mode=native_fallback alias must return 200 (not 400!)
    let statusCode = 0;
    const chunks = [];
    await new Promise((resolve) => {
      const fakeReq = {
        method: 'GET',
        url: `/api/media/stream?token=${encodeURIComponent(vs.mediaToken)}&path=${encodeURIComponent(sampleMov)}&mode=native_fallback`,
        headers: { host: '127.0.0.1:9999' },
        on() {},
      };
      const fakeRes = {
        writableEnded: false,
        writeHead(code) { statusCode = code; },
        write(c) { chunks.push(Buffer.from(c)); return true; },
        end(c) {
          if (c) chunks.push(Buffer.from(c));
          this.writableEnded = true;
          resolve();
        },
        on() {},
        once() {},
        emit() {},
        removeListener() {},
      };
      const streamUrl = new URL(fakeReq.url, 'http://127.0.0.1:9999');
      vs.handleMediaStreamHttp(fakeReq, fakeRes, streamUrl);
    });
    assert.equal(statusCode, 200, 'Legacy mode=native_fallback alias must stream cleanly instead of 400');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Batch 3 [Mode 1 User-Perspective E2E]: cross-port & file:// Electron workbench decode H.264 MP4 + canvas capture cleanly while blocking untrusted origins, and direct MP4 skips blocking poster wait', async () => {
  const tmp = makeTmpDir('aw-b3-mode1-e2e-');
  const mp4 = path.join(tmp, 'promo_1080p60_sample.mp4');
  let hasFfmpeg = false;
  try {
    execFileSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=1.5:size=320x180:rate=30',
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
        '-movflags',
        '+faststart',
        mp4,
      ],
      { windowsHide: true, timeout: 10000 }
    );
    hasFfmpeg = true;
  } catch {
    hasFfmpeg = false;
  }
  if (!hasFfmpeg) {
    fs.rmSync(tmp, { recursive: true, force: true });
    return;
  }

  const srv = await startServer({
    standalone: true,
    noCdp: true,
    noUpdateCheck: true,
    dataDir: path.join(tmp, 'data'),
  });
  let workbenchServer = null;
  let browserProc = null;
  const profileDir = path.join(tmp, 'chrome-profile');
  try {
    // 1. Direct MP4 cold prepareMedia via HTTP must NOT block 2.2s waiting for FFmpeg poster generation
    const tPrep0 = Date.now();
    const prepResp = await fetch(`http://127.0.0.1:${srv.port}/api/media/prepare`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sidecar-Token': srv.authToken,
      },
      body: JSON.stringify({ path: mp4 }),
    });
    assert.equal(prepResp.status, 200);
    const prepData = await prepResp.json();
    const prepElapsed = Date.now() - tPrep0;
    assert.equal(prepData.ok, true);
    assert.equal(prepData.strategy, 'direct');
    assert.equal(prepData.ready, true);
    // Deterministic invariant: cold direct MP4 must return immediately with empty posterDataUrl
    // instead of blocking up to 2.2s waiting for a synchronous FFmpeg poster frame!
    assert.equal(prepData.posterDataUrl, '');

    const streamUrl = `http://127.0.0.1:${srv.port}${prepData.relStreamUrl}`;
    const badTokenStreamUrl = streamUrl.replace(/token=[^&]+/, 'token=deadbeef');

    // 2. HTTP-level security + Mode 1 Origin/CORS matrix
    // (a) Valid token from file:// workbench (Origin: null) -> 206 with ACAO: *
    const fileOriginRes = await fetch(streamUrl, {
      headers: { Origin: 'null', Range: 'bytes=0-1023' },
    });
    assert.equal(fileOriginRes.status, 206);
    assert.equal(fileOriginRes.headers.get('access-control-allow-origin'), '*');
    await fileOriginRes.arrayBuffer();

    // (b) Valid token from cross-port Antigravity loopback workbench -> 206 with echoed origin
    const crossPortRes = await fetch(streamUrl, {
      headers: { Origin: 'http://127.0.0.1:54321', Range: 'bytes=0-1023' },
    });
    assert.equal(crossPortRes.status, 206);
    assert.equal(crossPortRes.headers.get('access-control-allow-origin'), 'http://127.0.0.1:54321');
    await crossPortRes.arrayBuffer();

    // (c) Valid token OPTIONS preflight from Origin: null -> 204 with ACAO: *
    const preflightNullRes = await fetch(streamUrl, {
      method: 'OPTIONS',
      headers: { Origin: 'null', 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(preflightNullRes.status, 204);
    assert.equal(preflightNullRes.headers.get('access-control-allow-origin'), '*');

    // (d) Attacker external website EVEN WITH VALID TOKEN -> 403 Forbidden Origin
    const evilOriginRes = await fetch(streamUrl, {
      headers: { Origin: 'https://evil.example.com', Range: 'bytes=0-1023' },
    });
    assert.equal(evilOriginRes.status, 403);

    // (e) Untrusted sandboxed iframe (Origin: null) WITHOUT valid token -> 403 on BOTH GET & OPTIONS
    const nullNoTokGet = await fetch(badTokenStreamUrl, { headers: { Origin: 'null' } });
    assert.equal(nullNoTokGet.status, 403);
    const nullNoTokOpt = await fetch(badTokenStreamUrl, { method: 'OPTIONS', headers: { Origin: 'null' } });
    assert.equal(nullNoTokOpt.status, 403);

    // (f) Unrelated localhost port WITHOUT valid token -> 403
    const crossPortNoTok = await fetch(badTokenStreamUrl, { headers: { Origin: 'http://localhost:3000' } });
    assert.equal(crossPortNoTok.status, 403);

    // (g) Non-media API STILL strictly blocks Origin: null and cross-port loopback
    const apiNullRes = await fetch(`http://127.0.0.1:${srv.port}/api/settings`, {
      headers: { Origin: 'null', 'X-Sidecar-Token': srv.authToken },
    });
    assert.equal(apiNullRes.status, 403);
    const apiCrossPortRes = await fetch(`http://127.0.0.1:${srv.port}/api/settings`, {
      headers: { Origin: 'http://localhost:3000', 'X-Sidecar-Token': srv.authToken },
    });
    assert.equal(apiCrossPortRes.status, 403);

    // 3. Real Headless Chromium user-perspective playback + canvas frame-capture verification
    //    from BOTH `file://` (Origin: null) AND cross-port `http://127.0.0.1:<otherPort>`!
    const browserCandidates =
      process.platform === 'win32'
        ? [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          ]
        : process.env.AW_CI_BROWSER === '1'
        ? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']
        : [];
    const browserExe = browserCandidates.find((p) => fs.existsSync(p));
    if (!browserExe) return;

    const makeWorkbenchHtml = (targetStreamUrl) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Mock Antigravity Mode 1 Workbench</title></head>
<body>
  <video id="vid" playsinline muted preload="auto" crossorigin="anonymous"></video>
  <script>
    window.__runVideoCheck = () => new Promise((resolve) => {
      const v = document.getElementById('vid');
      const timer = setTimeout(() => resolve({ ok: false, stage: 'timeout', readyState: v.readyState, err: v.error?.code || 0 }), 8000);
      v.addEventListener('error', () => {
        clearTimeout(timer);
        resolve({ ok: false, stage: 'error', errCode: v.error?.code || 0, origin: location.origin });
      }, { once: true });
      v.addEventListener('loadeddata', () => {
        try {
          const c = document.createElement('canvas');
          c.width = v.videoWidth || 160;
          c.height = v.videoHeight || 90;
          const ctx = c.getContext('2d');
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const png = c.toDataURL('image/png');
          v.addEventListener('seeked', () => {
            clearTimeout(timer);
            resolve({
              ok: true,
              origin: location.origin,
              videoWidth: v.videoWidth,
              videoHeight: v.videoHeight,
              duration: v.duration,
              currentTime: v.currentTime,
              canvasClean: png.startsWith('data:image/png;base64,') && png.length > 100,
            });
          }, { once: true });
          v.currentTime = 0.5;
        } catch (err) {
          clearTimeout(timer);
          resolve({ ok: false, stage: 'canvas', error: String(err?.message || err) });
        }
      }, { once: true });
      v.src = ${JSON.stringify(targetStreamUrl)};
    });
  </script>
</body></html>`;

    const fileHtmlPath = path.join(tmp, 'mock_workbench.html');
    fs.writeFileSync(fileHtmlPath, makeWorkbenchHtml(streamUrl), 'utf8');

    workbenchServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(makeWorkbenchHtml(streamUrl));
    });
    await new Promise((r) => workbenchServer.listen(0, '127.0.0.1', r));
    const wbPort = workbenchServer.address().port;
    assert.notEqual(wbPort, srv.port);

    // Pre-write Preferences to disable Edge/Chrome SSO sync popups (Rule 0.5)
    fs.mkdirSync(path.join(profileDir, 'Default'), { recursive: true });
    fs.writeFileSync(
      path.join(profileDir, 'Default', 'Preferences'),
      JSON.stringify({ signin: { allowed: false }, sync: { suppress_start: true } }),
      'utf8'
    );

    browserProc = spawn(
      browserExe,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-default-apps',
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages',
        '--disable-sync',
        '--disable-features=msImplicitSignIn,msEdgeSignInFromWeb,msEdgeAccountConsistency,msEdgeSync,msEdgeOnRamp',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank',
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    // Wait for DevToolsActivePort
    const portFile = path.join(profileDir, 'DevToolsActivePort');
    let cdpPort = 0;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (fs.existsSync(portFile)) {
        const lines = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/).filter(Boolean);
        const p = Number(lines[0]);
        if (lines.length >= 2 && Number.isInteger(p) && p > 0) {
          try {
            const v = await fetch(`http://127.0.0.1:${p}/json/version`, { signal: AbortSignal.timeout(800) });
            if (v.ok) {
              cdpPort = p;
              break;
            }
          } catch {}
        }
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.ok(cdpPort > 0, 'Headless Chromium CDP must come up');

    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    assert.ok(pageTarget);

    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res, { once: true });
      ws.addEventListener('error', rej, { once: true });
    });
    let msgId = 1;
    const sendCdp = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = msgId++;
        const onMsg = (ev) => {
          const data = JSON.parse(ev.data);
          if (data.id === id) {
            ws.removeEventListener('message', onMsg);
            if (data.error) reject(new Error(data.error.message));
            else resolve(data.result);
          }
        };
        ws.addEventListener('message', onMsg);
        ws.send(JSON.stringify({ id, method, params }));
      });

    await sendCdp('Page.enable');
    await sendCdp('Runtime.enable');

    const runOnUrl = async (targetPageUrl) => {
      const loaded = new Promise((resolve) => {
        const onEv = (ev) => {
          const data = JSON.parse(ev.data);
          if (data.method === 'Page.loadEventFired') {
            ws.removeEventListener('message', onEv);
            resolve();
          }
        };
        ws.addEventListener('message', onEv);
      });
      await sendCdp('Page.navigate', { url: targetPageUrl });
      await loaded;
      const evalRes = await sendCdp('Runtime.evaluate', {
        expression: 'window.__runVideoCheck()',
        awaitPromise: true,
        returnByValue: true,
      });
      return evalRes?.result?.value;
    };

    try {
      // Scenario A: Real Electron file:// workbench (Origin: null)
      const fileResult = await runOnUrl(pathToFileURL(fileHtmlPath).href);
      assert.equal(fileResult?.ok, true, `file:// Mode 1 playback failed: ${JSON.stringify(fileResult)}`);
      assert.equal(fileResult.videoWidth, 320);
      assert.equal(fileResult.videoHeight, 180);
      assert.equal(fileResult.canvasClean, true);
      assert.ok(fileResult.currentTime >= 0.4, `Expected seek to ~0.5s, got ${fileResult.currentTime}`);

      // Scenario B: Real cross-port loopback workbench (http://127.0.0.1:<wbPort>)
      const crossPortResult = await runOnUrl(`http://127.0.0.1:${wbPort}/`);
      assert.equal(crossPortResult?.ok, true, `Cross-port Mode 1 playback failed: ${JSON.stringify(crossPortResult)}`);
      assert.equal(crossPortResult.videoWidth, 320);
      assert.equal(crossPortResult.videoHeight, 180);
      assert.equal(crossPortResult.canvasClean, true);
      assert.ok(crossPortResult.currentTime >= 0.4);
    } finally {
      try { ws.close(); } catch {}
    }
  } finally {
    if (browserProc) {
      try { browserProc.kill(); } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    if (workbenchServer) {
      await new Promise((r) => workbenchServer.close(() => r()));
    }
    await srv.stop();
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
  }
});

test('Regression [Sidecar + active CdpBridge]: HTTP middleware & getAuthorizedOrigins never crash and serve media/API cleanly', async () => {
  const tmp = makeTmpDir('aw-sidecar-cdp-reg-');
  const shadowDir = path.join(tmp, 'renders', 'shadow');
  fs.mkdirSync(shadowDir, { recursive: true });
  const fakeMp4 = path.join(shadowDir, 'clip.mp4');
  // Minimal valid-length bytes for direct range serving
  fs.writeFileSync(fakeMp4, Buffer.alloc(4096, 0x41));

  // 1. Creator folder named "shadow" must NOT be falsely blocked by /etc/shadow rule
  const safeShadow = resolveSafeReadPath(fakeMp4);
  assert.equal(safeShadow.ok, true, `Creator folder renders/shadow/clip.mp4 must be readable: ${safeShadow.error}`);

  // Pick a free ephemeral port for SidecarApp
  const probeSrv = http.createServer();
  await new Promise((r) => probeSrv.listen(0, '127.0.0.1', r));
  const sidecarPort = probeSrv.address().port;
  await new Promise((r) => probeSrv.close(r));

  const uiToken = 'sidecar-test-token-' + 'a'.repeat(32);
  const envBackup = {
    ANTIGRAVITY_SIDECAR_WEB_PORT: process.env.ANTIGRAVITY_SIDECAR_WEB_PORT,
    ANTIGRAVITY_SIDECAR_UI_TOKEN: process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN,
    ANTIGRAVITY_LS_ADDRESS: process.env.ANTIGRAVITY_LS_ADDRESS,
    ANTIGRAVITY_CSRF_TOKEN: process.env.ANTIGRAVITY_CSRF_TOKEN,
  };
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT = String(sidecarPort);
  process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN = uiToken;
  process.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:1';
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-token';

  let srv = null;
  let fallbackServer = null;
  let fallbackVideoService = null;
  let fallbackCdp = null;
  let activePort = 0;
  let activeCdp = null;
  let activeVideoService = null;

  const hasLocalSidecarSdk = fs.existsSync(
    path.join(os.homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'index.mjs')
  );

  try {
    if (hasLocalSidecarSdk) {
      // Launch in REAL Sidecar mode with CdpBridge ACTIVE (isolated dummy DevToolsActivePort file!)
      srv = await startServer({
        standalone: false,
        noCdp: false,
        noUpdateCheck: true,
        dataDir: path.join(tmp, 'data'),
        cdpPortFilePath: path.join(tmp, 'nonexistent_devtools_port'),
      });
      activePort = srv.port;
      activeCdp = srv.cdpBridge;
      activeVideoService = srv.videoService;
    } else {
      // Clean Linux CI fallback when host-provided sidecar_sdk is absent: wire the EXACT same
      // attachCorsAndMediaMiddleware + active CdpBridge + VideoService stack!
      const dataDir = path.join(tmp, 'data');
      fs.mkdirSync(dataDir, { recursive: true });
      const st = new StateStore(dataDir);
      fallbackVideoService = new VideoService(dataDir);
      fallbackCdp = new CdpBridge({
        stateStore: st,
        backlinkIndex: new BacklinkIndex({ workspaceRoots: [] }),
        videoService: fallbackVideoService,
        portFilePath: path.join(tmp, 'nonexistent_devtools_port'),
      });
      fallbackServer = http.createServer((req, res) => {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (u.pathname === '/api/status') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        res.writeHead(404);
        res.end('Not found');
      });
      await new Promise((r) => fallbackServer.listen(sidecarPort, '127.0.0.1', r));
      activePort = fallbackServer.address().port;
      attachCorsAndMediaMiddleware(
        fallbackServer,
        fallbackVideoService,
        () => activePort,
        () => fallbackCdp.getAuthorizedOrigins()
      );
      activeCdp = fallbackCdp;
      activeVideoService = fallbackVideoService;
    }
    assert.ok(activeCdp, 'CdpBridge must be active in Sidecar mode');

    // Populate a realistic authorized CDP workbench session in cdpBridge.sessions
    activeCdp.sessions.set('mock-target-1', {
      id: 'mock-target-1',
      session: { closed: true, close() {} },
      authorized: true,
      authorizedOrigin: 'http://127.0.0.1:43210',
      authorizedContextIds: new Set([1]),
      contextFrames: new Map([[1, { frameId: 'f1', isDefault: true, type: 'default', origin: 'http://127.0.0.1:43210', docGeneration: 1 }]]),
      mainFrameId: 'f1',
      docGeneration: 1,
      authGeneration: 1,
      rpcNonce: 'nonce-1',
    });

    const origins = activeCdp.getAuthorizedOrigins();
    assert.ok(origins instanceof Set && origins.has('http://127.0.0.1:43210'));

    // Also verify file:// origin normalization inside _isTrustedMainFrameCall
    const fileEntry = {
      authorized: true,
      authorizedOrigin: '',
      mainFrameId: 'f2',
      docGeneration: 1,
      rpcNonce: 'nonce-file-1234',
      authorizedContextIds: new Set([2]),
      contextFrames: new Map([[2, { frameId: 'f2', isDefault: true, type: 'default', origin: 'file://', docGeneration: 1 }]]),
    };
    assert.equal(activeCdp._isTrustedMainFrameCall(fileEntry, 2, { nonce: 'nonce-file-1234' }), true);

    // 2. Repeated HTTP requests MUST NOT crash SidecarApp + attachCorsAndMediaMiddleware!
    const mediaTok = activeVideoService.mediaToken;
    const streamUrl = `http://127.0.0.1:${activePort}/api/media/stream?token=${encodeURIComponent(mediaTok)}&path=${encodeURIComponent(fakeMp4)}&mode=direct`;

    for (let i = 0; i < 3; i++) {
      const r = await fetch(streamUrl, {
        headers: { Origin: 'http://127.0.0.1:43210', Range: 'bytes=0-511' },
      });
      assert.equal(r.status, 206, `Stream attempt ${i + 1} must return 206 without crashing sidecar`);
      assert.equal(r.headers.get('access-control-allow-origin'), 'http://127.0.0.1:43210');
      const buf = await r.arrayBuffer();
      assert.equal(buf.byteLength, 512);
    }

    // 3. Origin: null (Electron file:// workbench) with valid mediaToken -> 206
    const nullStream = await fetch(streamUrl, {
      headers: { Origin: 'null', Range: 'bytes=0-255' },
    });
    assert.equal(nullStream.status, 206);
    assert.equal(nullStream.headers.get('access-control-allow-origin'), '*');
    await nullStream.arrayBuffer();

    // 4. Sidecar UI GET /api/status with header token AND with query token (?token=...) -> 200; without token -> 401
    const unauthStatus = await fetch(`http://127.0.0.1:${activePort}/api/status`);
    assert.equal(unauthStatus.status, 401);

    const headerStatus = await fetch(`http://127.0.0.1:${activePort}/api/status`, {
      headers: { 'X-Sidecar-Token': uiToken, Origin: 'http://127.0.0.1:43210' },
    });
    assert.equal(headerStatus.status, 200);

    const queryStatus = await fetch(`http://127.0.0.1:${activePort}/api/status?token=${encodeURIComponent(uiToken)}`, {
      headers: { Origin: 'http://127.0.0.1:59999' },
    });
    assert.equal(queryStatus.status, 200);

    // 5. Cross-port loopback OPTIONS preflight (browsers omit X-Sidecar-Token on OPTIONS) -> 204; external origin -> 403
    const optLoopback = await fetch(`http://127.0.0.1:${activePort}/api/settings`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://127.0.0.1:59999', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(optLoopback.status, 204);

    const optEvil = await fetch(`http://127.0.0.1:${activePort}/api/settings`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(optEvil.status, 403);

    // 6. Loopback gateway Host header (e.g. 127.0.0.1:<gatewayPort>) allowed; external DNS rebinding Host -> 403
    const gwHostRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: activePort,
          path: '/api/status',
          headers: { Host: '127.0.0.1:59999', 'X-Sidecar-Token': uiToken },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(gwHostRes, 200);

    const rebindHostRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: activePort,
          path: '/api/status',
          headers: { Host: `evil.rebind.test:${activePort}`, 'X-Sidecar-Token': uiToken },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(rebindHostRes, 403);
  } finally {
    if (srv) await srv.stop();
    if (fallbackCdp) await fallbackCdp.stop();
    if (fallbackVideoService) fallbackVideoService.dispose();
    if (fallbackServer) await new Promise((r) => fallbackServer.close(() => r()));
    for (const [k, v] of Object.entries(envBackup)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }); } catch {}
  }
});
